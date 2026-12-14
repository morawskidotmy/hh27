/**
 * Tomorrow's price, before the exchange publishes it.
 *
 * The plan card wants tomorrow's curve. PSE publishes the day-ahead price for a
 * whole local day in the afternoon of the day before, so for the first half of
 * every day there is nothing to fetch, and until now the card answered with a
 * fixed sample day. This module is the third answer: the shape a day like
 * tomorrow usually has, on the level the last fortnight ran at.
 *
 * **The model is additive, and that is not a detail.** The Polish day-ahead
 * price goes negative — 1 414 quarter-hours of 2025 were below zero, the worst
 * at −532,33 zł/MWh — so a shape of *shares of the day's total* would have
 * nothing to multiply. Instead:
 *
 * - **The shape** is the mean deviation from the day's own mean, per quarter-hour
 *   of the clock, over the last `PRICE_SHAPE_DAYS` days of the same type — a
 *   workday, a Saturday, a Sunday or a holiday, the same types the household
 *   forecast uses. It is the morning ramp, the midday dip and the evening peak,
 *   in zł/MWh.
 * - **The level** is the mean of those same days' daily means.
 * - **Yesterday's surprise** — how far yesterday's mean sat above what the model
 *   expected for it, fitted on the days before it — is carried
 *   `PRICE_RECENT_WEIGHT` of the way forward, because a windy day and a still one
 *   arrive in pairs.
 *
 * The two constants were chosen by `npm run price-forecast`, which searches the
 * grid on the bundled 2025 year and prints every combination's error.
 *
 * **What it scores, and what a wrong forecast costs.** On 335 held-out days of
 * 2025 the model's mean absolute error is **86,6 zł/MWh**, 19,5% of the day's
 * mean absolute price, against **119,0** for the seasonal-naive baseline (the
 * same weekday a week earlier) and **101,4** for yesterday. That error is mostly
 * the *level*: with the true level the same shape is off by 72,8. The plan needs
 * the order of the quarter-hours, not their level, so a forecast with a 19,5%
 * error still places the wash and the dishwasher within **0,03 zł a day** of the
 * plan the published curve would have produced — which is why this card is worth
 * showing at all, and why it must still say that its curve is a forecast.
 *
 * The household's side of the card is forecast by `forecast.js`; this module
 * forecasts the market side, and the two never share a number.
 */

import { num, zlPerMwhValue } from './format.js';
import { DAY_TYPES, dailyLoads } from './forecast.js';

/** Days of the same type the shape and the level average over. Chosen offline. */
export const PRICE_SHAPE_DAYS = 14;

/** Share of yesterday's surprise carried into tomorrow's level. Chosen offline. */
export const PRICE_RECENT_WEIGHT = 0.3;

/** Days of history the seasonal-naive baseline needs. */
export const PRICE_BASELINE_DAYS = 7;

/**
 * A price forecast: a shape per day type, a level per day type, and the
 * correction the last day earned.
 *
 * @typedef {object} PriceModel
 * @property {number} shapeDays   days of history the fit used, at most `PRICE_SHAPE_DAYS`
 * @property {number} weight      share of `surprise` the forecast carries
 * @property {number} stepMinutes
 * @property {number} clockSlots  quarter-hours in a uniform local day: 96
 * @property {number[][]} shape   per day type, deviation from the day's mean, per clock slot
 * @property {number[]} level     per day type, the mean day's mean, PLN/MWh
 * @property {number} surprise    yesterday's mean minus what the model expected, PLN/MWh
 * @property {number} end         the day index the model was fitted to predict
 */

/** @param {number[]} values @returns {number} */
function meanOf(values) {
  let total = 0;
  for (const value of values) total += value;
  return values.length === 0 ? 0 : total / values.length;
}

/**
 * The mean day's mean of one day type over a run of days, or null if the run has
 * no day of that type.
 *
 * @param {import('./forecast.js').LoadDay[]} days
 * @param {number} from
 * @param {number} to
 * @param {number} type
 * @returns {number|null}
 */
function typeLevel(days, from, to, type) {
  let total = 0;
  let count = 0;
  for (let d = Math.max(0, from); d < to; d++) {
    if (days[d].type !== type) continue;
    total += meanOf(days[d].kwh);
    count += 1;
  }
  return count === 0 ? null : total / count;
}

/**
 * Fit the model on the days before `end`.
 *
 * A short history is used rather than refused — the live card may have ten days
 * of published prices instead of fourteen — and the window it actually used is
 * reported as `shapeDays`, because the card prints it and the backtest has to
 * score the model that is on screen.
 *
 * @param {import('./forecast.js').LoadDay[]} days
 * @param {number} end        the first day the model does not see; it predicts this one
 * @param {{shapeDays?: number, weight?: number}} [options]
 * @returns {PriceModel}
 */
export function fitPriceModel(days, end, options = {}) {
  if (!Number.isInteger(end) || end < 1 || end > days.length) throw new Error(`cannot fit a model ending at day ${end}`);
  const shapeDays = Math.min(Math.max(1, Math.floor(options.shapeDays ?? PRICE_SHAPE_DAYS)), end);
  const weight = options.weight ?? PRICE_RECENT_WEIGHT;

  // A step that does not divide a day, or a series that is not quarter-hourly,
  // has no clock grid to fit a shape to.
  const first = days[Math.max(0, end - shapeDays)];
  const stepMinutes = first.slots > 1 ? first.minutes[1] - first.minutes[0] : 15;
  const clockSlots = (24 * 60) / stepMinutes;
  if (!Number.isInteger(clockSlots)) throw new Error(`${stepMinutes} minutes do not divide a day`);

  const deviation = DAY_TYPES.map(() => new Float64Array(clockSlots));
  const samples = DAY_TYPES.map(() => new Uint16Array(clockSlots));
  const allDeviation = new Float64Array(clockSlots);
  const allSamples = new Uint16Array(clockSlots);
  const levelSum = DAY_TYPES.map(() => 0);
  const levelCount = DAY_TYPES.map(() => 0);
  let windowSum = 0;
  let windowCount = 0;

  for (let d = end - shapeDays; d < end; d++) {
    const day = days[d];
    const mean = meanOf(day.kwh);
    levelSum[day.type] += mean;
    levelCount[day.type] += 1;
    windowSum += mean;
    windowCount += 1;

    for (let k = 0; k < day.slots; k++) {
      const at = day.minutes[k] / stepMinutes;
      // A day whose slots do not land on the clock grid — a 30- or 60-minute
      // export — contributes the slots it has and nothing invented.
      if (!Number.isInteger(at) || at < 0 || at >= clockSlots) continue;
      const value = day.kwh[k] - mean;
      deviation[day.type][at] += value;
      samples[day.type][at] += 1;
      allDeviation[at] += value;
      allSamples[at] += 1;
    }
  }

  const windowMean = windowCount === 0 ? 0 : windowSum / windowCount;
  const shape = DAY_TYPES.map((_, type) => {
    const row = new Array(clockSlots);
    for (let s = 0; s < clockSlots; s++) {
      // A day type the window did not contain borrows the window's own shape,
      // and a quarter-hour no day had — the hour a spring-forward day skips —
      // borrows the same, so no slot is invented as zero.
      if (samples[type][s] > 0) row[s] = deviation[type][s] / samples[type][s];
      else if (allSamples[s] > 0) row[s] = allDeviation[s] / allSamples[s];
      else row[s] = 0;
    }
    return row;
  });

  const level = DAY_TYPES.map((_, type) => (levelCount[type] > 0 ? levelSum[type] / levelCount[type] : windowMean));

  // Yesterday's surprise is measured against what the model would have said
  // about yesterday from the days before it, not against a level that already
  // contains yesterday — otherwise the correction is damped by its own subject.
  const last = days[end - 1];
  const lastMean = meanOf(last.kwh);
  const expected =
    typeLevel(days, end - 1 - shapeDays, end - 1, last.type) ??
    typeLevel(days, end - 1 - shapeDays, end - 1, (last.type + 1) % DAY_TYPES.length) ??
    lastMean;

  return { shapeDays, weight, stepMinutes, clockSlots, shape, level, surprise: lastMean - expected, end };
}

/**
 * The forecast for one day, one value per quarter-hour of the clock.
 *
 * The result is a uniform 96-slot day whatever length the target day has: the
 * card samples it onto the day's own quarter-hours with `dayClock().sample`, so
 * the hour a clock-change day skips is skipped and the repeated one is counted
 * twice.
 *
 * @param {PriceModel} model
 * @param {number} type index into `DAY_TYPES`
 * @returns {number[]}
 */
export function forecastPriceDay(model, type) {
  if (!Number.isInteger(type) || type < 0 || type >= DAY_TYPES.length) throw new Error(`${type} is not a day type`);
  const level = model.level[type] + model.weight * model.surprise;
  return model.shape[type].map((value) => level + value);
}

/**
 * The forecast for the day after a run of published prices.
 *
 * @param {number[]} values   one price per slot, PLN/MWh
 * @param {import('./calendar.js').Calendar} calendar
 * @param {number} type       the target day's type, from `dayTypeOf`
 * @param {{shapeDays?: number, weight?: number}} [options]
 * @returns {{prices: number[], model: PriceModel, days: number}}
 */
export function forecastPriceFromHistory(values, calendar, type, options = {}) {
  const days = dailyLoads(values, calendar);
  if (days.length < 1) throw new Error('a price forecast needs at least one day of history');
  const model = fitPriceModel(days, days.length, options);
  return { prices: forecastPriceDay(model, type), model, days: days.length };
}

/**
 * One day's values on the clock grid, with NaN where the day has no such
 * quarter-hour. The baselines are compared slot by slot, so a 92-slot day has to
 * line up with a 96-slot forecast instead of shifting the afternoon by an hour.
 *
 * @param {import('./forecast.js').LoadDay} day
 * @param {number} stepMinutes
 * @param {number} clockSlots
 * @returns {Float64Array}
 */
function clockGrid(day, stepMinutes, clockSlots) {
  const grid = new Float64Array(clockSlots).fill(NaN);
  for (let k = 0; k < day.slots; k++) {
    const at = day.minutes[k] / stepMinutes;
    if (Number.isInteger(at) && at >= 0 && at < clockSlots) grid[at] = day.kwh[k];
  }
  return grid;
}

/**
 * @typedef {object} PriceScore
 * @property {number} mae    PLN/MWh per quarter-hour, mean absolute error
 * @property {number} share  the same, as a share of the day's mean absolute price
 * @property {number} bias   mean signed error, PLN/MWh
 */

/**
 * @typedef {object} PriceBacktest
 * @property {number} firstIndex the first day that was forecast
 * @property {number} days       days forecast
 * @property {PriceScore} model
 * @property {PriceScore} week      the same weekday a week earlier
 * @property {PriceScore} yesterday the day before
 * @property {number} shape      the model's error with the true level: how much of it is the shape
 * @property {number} wins       days whose total absolute error beats the week baseline
 */

/**
 * Forecast every day of a year from the days before it, and score the model
 * against the two baselines a household could compute without any model at all.
 *
 * `shape` is the same forecast with the day's true mean added back, which splits
 * the error into the part the plan does not care about — the level — and the part
 * it does, the shape.
 *
 * @param {import('./forecast.js').LoadDay[]} days
 * @param {{shapeDays?: number, weight?: number}} [options]
 * @returns {PriceBacktest}
 */
export function backtest(days, options = {}) {
  const shapeDays = options.shapeDays ?? PRICE_SHAPE_DAYS;
  const firstIndex = Math.max(shapeDays, PRICE_BASELINE_DAYS);
  if (firstIndex >= days.length) throw new Error(`${days.length} days are not enough to forecast and score a day`);

  const totals = {
    model: { abs: 0, signed: 0, slots: 0 },
    week: { abs: 0, signed: 0, slots: 0 },
    yesterday: { abs: 0, signed: 0, slots: 0 },
    magnitude: 0,
  };
  let shapeAbs = 0;
  let shapeSlots = 0;
  let wins = 0;
  let scored = 0;

  for (let d = firstIndex; d < days.length; d++) {
    const day = days[d];
    const model = fitPriceModel(days, d, options);
    const forecast = forecastPriceDay(model, day.type);
    const forecastMean = meanOf(forecast);
    const dayMean = meanOf(day.kwh);
    const stepMinutes = model.stepMinutes;
    const week = clockGrid(days[d - PRICE_BASELINE_DAYS], stepMinutes, model.clockSlots);
    const yesterday = clockGrid(days[d - 1], stepMinutes, model.clockSlots);

    let modelError = 0;
    let weekError = 0;
    let weekSlots = 0;

    for (let k = 0; k < day.slots; k++) {
      const at = day.minutes[k] / stepMinutes;
      if (!Number.isInteger(at)) continue;
      const actual = day.kwh[k];
      const predicted = forecast[at];
      const error = Math.abs(predicted - actual);
      modelError += error;
      totals.model.abs += error;
      totals.model.signed += predicted - actual;
      totals.model.slots += 1;
      shapeAbs += Math.abs(predicted - forecastMean + dayMean - actual);
      shapeSlots += 1;
      totals.magnitude += Math.abs(actual);

      const weekValue = week[at];
      if (Number.isFinite(weekValue)) {
        const weekHere = Math.abs(weekValue - actual);
        weekError += weekHere;
        totals.week.abs += weekHere;
        totals.week.signed += weekValue - actual;
        totals.week.slots += 1;
        weekSlots += 1;
      }

      const yesterdayValue = yesterday[at];
      if (Number.isFinite(yesterdayValue)) {
        totals.yesterday.abs += Math.abs(yesterdayValue - actual);
        totals.yesterday.signed += yesterdayValue - actual;
        totals.yesterday.slots += 1;
      }
    }

    if (weekSlots > 0 && modelError < weekError) wins += 1;
    scored += 1;
  }

  const magnitude = totals.magnitude / totals.model.slots;
  /** @param {'model'|'week'|'yesterday'} arm @returns {PriceScore} */
  const score = (arm) => {
    const t = totals[arm];
    return { mae: t.abs / t.slots, share: t.abs / t.slots / magnitude, bias: t.signed / t.slots };
  };

  return {
    firstIndex,
    days: scored,
    model: score('model'),
    week: score('week'),
    yesterday: score('yesterday'),
    shape: shapeAbs / shapeSlots,
    wins,
  };
}

/** A share as a Polish percentage with one decimal: 0.1953 -> "19,5%". */
export function percent(share) {
  return `${(share * 100).toFixed(1).replace('.', ',')}%`;
}

/**
 * The backtest as one Polish sentence, for the terminal and the details panel.
 *
 * @param {PriceBacktest} result
 * @returns {string}
 */
export function describePriceBacktest(result) {
  return (
    `Na ${result.days} odłożonych dniach prognoza ceny myli się średnio o ${zlPerMwhValue(result.model.mae)} zł/MWh, ` +
    `czyli ${percent(result.model.share)} ceny dnia; „tak jak tydzień temu” o ${zlPerMwhValue(result.week.mae)} zł/MWh ` +
    `(${percent(result.week.share)}), a „tak jak wczoraj” o ${zlPerMwhValue(result.yesterday.mae)} zł/MWh. ` +
    `Sam kształt dnia, bez błędu poziomu, myli się o ${zlPerMwhValue(result.shape)} zł/MWh.`
  );
}
