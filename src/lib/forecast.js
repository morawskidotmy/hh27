/**
 * Tomorrow's consumption, from the household's own history.
 *
 * The report prices a year that has already happened, and the plan places loads
 * on a day whose prices are published. Neither needs a forecast. The fuse does:
 * the scheduler has to know how much the rest of the house will draw in each
 * quarter-hour of the day it is planning, and the honest answer is "what this
 * house usually draws on a day like this one", not the year's mean day.
 *
 * The model is small enough to read out loud:
 *
 * - **A shape per day type.** The mean share of the day's energy that falls in
 *   each quarter-hour, over the last `SHAPE_DAYS` days of that type — a workday,
 *   a Saturday, a Sunday or a statutory holiday. Averaging a fortnight instead
 *   of copying one day removes the noise of one wash and one cold night.
 * - **A level with a trend.** The last `LEVEL_DAYS` days' totals, divided by
 *   their day type's own factor, fitted with a straight line by least squares,
 *   then multiplied back for the day being forecast. A heat pump's March is not
 *   its February, and a week-old level is a week stale.
 *
 * The forecast is the product of the two: `level × shape`, one value per
 * quarter-hour that sums to the level. The two windows were chosen offline by
 * `scripts/fit-forecast.mjs`, which prints the grid it searched; the script
 * refuses to run if the constants here have drifted from its answer.
 *
 * **How it is checked, and against what.** `backtest()` forecasts every day of a
 * year from the days before it and compares the result with the actual
 * quarter-hours and with a seasonal-naive baseline — the same weekday one week
 * earlier — which is a strong forecast for a household whose week repeats. Both
 * errors are reported, and the interface prints the baseline next to the model,
 * because a forecast that picks its own baseline proves nothing.
 *
 * The method is validated on the bundled **national load year** (PSE's actual
 * demand, `load-2025.csv`), which has the same structure as a household — a
 * weekly cycle, a season, holidays — and real weather noise. A Polish household
 * at 15 minutes is not bundled (`docs/DECISIONS.md` says why), so the generated
 * household's own error is measured against a year that is weekly-periodic by
 * construction and is labelled as such wherever it is shown. A household that
 * uploads its meter gets the same code fitted on real numbers, and the error the
 * page prints is then its own.
 */

import { kwh, num } from './format.js';

/** The day types the shape is fitted per, in the order `dayTypeOf` returns. */
export const DAY_TYPES = ['workday', 'saturday', 'sunday'];

/** Days of history the shape averages over. Chosen offline; see the module note. */
export const SHAPE_DAYS = 14;

/** Days of history the level's trend is fitted on. Chosen offline with the shape. */
export const LEVEL_DAYS = 7;

/** The baseline needs a week of history before it has a day to copy. */
export const BASELINE_DAYS = 7;

/**
 * Which shape a day belongs to. A holiday is a Sunday whatever the calendar
 * says: nobody runs the washing machine before work on 15 August, and a tariff
 * treats it as a non-working day too (`holidays.js`).
 *
 * @param {number} weekday 0 = Sunday
 * @param {boolean} free    Saturday, Sunday or a statutory holiday
 * @returns {number} index into `DAY_TYPES`
 */
export function dayTypeOf(weekday, free) {
  if (!free) return 0;
  return weekday === 6 ? 1 : 2;
}

/**
 * One local day of a quarter-hour series.
 *
 * @typedef {object} LoadDay
 * @property {number} index     position in the series, 0-based
 * @property {number} start     first slot in the series
 * @property {number} slots     quarter-hours in the day: 92, 96 or 100
 * @property {number} month     1-12
 * @property {number} day       1-31
 * @property {number} weekday   0 = Sunday
 * @property {boolean} free     Saturday, Sunday or a statutory holiday
 * @property {number} type      index into `DAY_TYPES`
 * @property {number} total     the day's energy, in the series' unit
 * @property {number[]} kwh     the unit per quarter-hour
 * @property {number[]} minutes minutes since local midnight, per quarter-hour
 */

/**
 * Cut a quarter-hour series into local days. A day boundary is local midnight,
 * so the two days the clock changes have 92 and 100 quarter-hours rather than a
 * special case in every later loop.
 *
 * @param {number[]} values  one value per slot, in kWh for a household
 * @param {import('./calendar.js').Calendar} calendar
 * @returns {LoadDay[]}
 */
export function dailyLoads(values, calendar) {
  if (values.length !== calendar.slots) {
    throw new Error(`${values.length} values for ${calendar.slots} calendar slots`);
  }

  /** @type {number[]} */
  const boundaries = [0];
  for (let i = 1; i < values.length; i++) {
    if (calendar.minutes[i] === 0) boundaries.push(i);
  }
  boundaries.push(values.length);

  return boundaries.slice(0, -1).map((start, index) => {
    const end = boundaries[index + 1];
    const kwhOf = [];
    const minutes = [];
    let total = 0;
    for (let i = start; i < end; i++) {
      kwhOf.push(values[i]);
      minutes.push(calendar.minutes[i]);
      total += values[i];
    }
    const weekday = calendar.weekday[start];
    const free = calendar.free[start] === 1;
    return {
      index,
      start,
      slots: end - start,
      month: calendar.month[start],
      day: calendar.day[start],
      weekday,
      free,
      type: dayTypeOf(weekday, free),
      total,
      kwh: kwhOf,
      minutes,
    };
  });
}

/**
 * A fitted forecast: a shape per day type, a weekday factor, and the level's
 * trend.
 *
 * @typedef {object} LoadModel
 * @property {number} shapeDays
 * @property {number} levelDays
 * @property {number} stepMinutes
 * @property {number} slotsPerDay
 * @property {number[][]} shape      per day type, shares that sum to 1
 * @property {number[]} factor       per day type, its mean day against the window's
 * @property {number} intercept      deseasonalised kWh at day index 0 of the level window
 * @property {number} slope          deseasonalised kWh per day
 * @property {number} meanKwh        the level window's mean day, the fallback
 * @property {number} end            the day index the model was fitted to predict
 */

/**
 * Fit the model on the days before `end`.
 *
 * The shape and the level use different windows on purpose: a fortnight of days
 * gives each day type two samples and a stable shape, while the level has to
 * follow a season that moves within those two weeks.
 *
 * @param {LoadDay[]} days
 * @param {number} end        the first day the model does not see; it predicts this one
 * @param {{shapeDays?: number, levelDays?: number, stepMinutes?: number}} [options]
 * @returns {LoadModel}
 */
export function fitModel(days, end, options = {}) {
  const { shapeDays = SHAPE_DAYS, levelDays = LEVEL_DAYS, stepMinutes = 15 } = options;
  if (!Number.isInteger(end) || end < 1 || end > days.length) throw new Error(`cannot fit a model ending at day ${end}`);
  if (end - shapeDays < 0) throw new Error(`${shapeDays} days of shape history before day ${end} do not exist`);
  if (end - levelDays < 0) throw new Error(`${levelDays} days of level history before day ${end} do not exist`);

  const slotsPerDay = (24 * 60) / stepMinutes;
  const shape = DAY_TYPES.map(() => new Array(slotsPerDay).fill(0));
  const samples = DAY_TYPES.map(() => 0);
  const allShape = new Array(slotsPerDay).fill(0);

  for (let d = end - shapeDays; d < end; d++) {
    const day = days[d];
    if (!(day.total > 0)) continue;
    samples[day.type] += 1;
    for (let k = 0; k < day.slots; k++) {
      const share = day.kwh[k] / day.total;
      const at = day.minutes[k] / stepMinutes;
      shape[day.type][at] += share;
      allShape[at] += share;
    }
  }

  for (let type = 0; type < DAY_TYPES.length; type++) {
    // A type the window did not contain borrows the window's own shape: a
    // Saturday's 14 days always contain two, but a fortnight of a metre export
    // that starts on a Monday contains no Saturday at all.
    const row = samples[type] > 0 ? shape[type] : allShape;
    const sum = row.reduce((total, value) => total + value, 0);
    shape[type] = row.map((value) => (sum > 0 ? value / sum : 1 / slotsPerDay));
  }

  const count = DAY_TYPES.map(() => 0);
  const typeTotal = DAY_TYPES.map(() => 0);
  let meanKwh = 0;
  for (let d = end - levelDays; d < end; d++) {
    const day = days[d];
    count[day.type] += 1;
    typeTotal[day.type] += day.total;
    meanKwh += day.total;
  }
  meanKwh /= levelDays;
  const factor = DAY_TYPES.map((_, type) => (count[type] > 0 && meanKwh > 0 ? typeTotal[type] / count[type] / meanKwh : 1));

  // Least squares on the deseasonalised totals: the type factor already carries
  // the weekday, so what is left is the season.
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let d = end - levelDays; d < end; d++) {
    const day = days[d];
    const r = day.total / factor[day.type];
    sx += d;
    sy += r;
    sxx += d * d;
    sxy += d * r;
  }
  const denominator = levelDays * sxx - sx * sx;
  const slope = denominator === 0 ? 0 : (levelDays * sxy - sx * sy) / denominator;
  const intercept = (sy - slope * sx) / levelDays;

  return { shapeDays, levelDays, stepMinutes, slotsPerDay, shape, factor, intercept, slope, meanKwh, end };
}

/**
 * The day's expected energy, in kWh, from the fitted trend and the day type.
 *
 * The trend is clamped to half and twice the window's own mean for that type. A
 * straight line fitted on a week of a heat pump's November can point anywhere
 * when the weather turns, and a fuse checked against a negative level would be
 * checked against nothing.
 *
 * @param {LoadModel} model
 * @param {number} type
 * @param {number} index the day index being forecast
 * @returns {number}
 */
export function levelAt(model, type, index) {
  const mean = model.meanKwh * model.factor[type];
  const raw = (model.intercept + model.slope * index) * model.factor[type];
  if (!(raw > 0)) return mean;
  return Math.min(Math.max(raw, 0.5 * mean), 2 * mean);
}

/**
 * The forecast for one day, one value per quarter-hour, summing to `levelAt`.
 *
 * @param {LoadModel} model
 * @param {number} type
 * @param {number} index
 * @returns {number[]}
 */
export function forecastDay(model, type, index) {
  const level = levelAt(model, type, index);
  return model.shape[type].map((share) => share * level);
}

/**
 * @typedef {object} ForecastScore
 * @property {number} mae   kWh per quarter-hour, mean absolute error
 * @property {number} rmse  kWh per quarter-hour, root mean square error
 * @property {number} mape  share of the day's total, mean absolute percentage error
 * @property {number} bias  mean signed percentage error of the day's total
 * @property {number} wins  days whose total absolute slot error is lower
 */

/**
 * @typedef {object} Backtest
 * @property {number} firstIndex  the first day that was forecast
 * @property {number} days        days forecast
 * @property {ForecastScore} model
 * @property {ForecastScore} naive
 */

/**
 * Forecast every day of a year from the days before it, and score both the
 * model and the seasonal-naive baseline.
 *
 * The baseline is the same weekday one week earlier, slot for slot. It is the
 * forecast to beat: it needs no model, it carries the household's own weekly
 * habits, and on a year that repeats weekly — the generated profile does — it is
 * exact inside a month.
 *
 * @param {LoadDay[]} days
 * @param {{shapeDays?: number, levelDays?: number, stepMinutes?: number}} [options]
 * @returns {Backtest}
 */
export function backtest(days, options = {}) {
  const { shapeDays = SHAPE_DAYS, levelDays = LEVEL_DAYS, stepMinutes = 15 } = options;
  const firstIndex = Math.max(shapeDays, levelDays, BASELINE_DAYS);
  if (firstIndex >= days.length) throw new Error(`${days.length} days are not enough to forecast and score a day`);

  const totals = { model: { abs: 0, square: 0, slots: 0, mape: 0, bias: 0 }, naive: { abs: 0, square: 0, slots: 0, mape: 0, bias: 0 } };
  let scored = 0;
  let wins = 0;

  for (let d = firstIndex; d < days.length; d++) {
    const day = days[d];
    const model = fitModel(days, d, { shapeDays, levelDays, stepMinutes });
    const forecast = forecastDay(model, day.type, d);
    const week = days[d - BASELINE_DAYS];

    let modelError = 0;
    let naiveError = 0;
    let forecastTotal = 0;
    let naiveTotal = 0;
    let slots = 0;

    for (let k = 0; k < day.slots; k++) {
      const at = day.minutes[k] / stepMinutes;
      const actual = day.kwh[k];
      const error = Math.abs(forecast[at] - actual);
      forecastTotal += forecast[at];
      modelError += error;
      totals.model.square += error * error;
      totals.model.abs += error;
      totals.model.slots += 1;

      const weekAt = week.minutes.indexOf(day.minutes[k]);
      if (weekAt >= 0) {
        const naiveErrorHere = Math.abs(week.kwh[weekAt] - actual);
        naiveTotal += week.kwh[weekAt];
        naiveError += naiveErrorHere;
        totals.naive.square += naiveErrorHere * naiveErrorHere;
        totals.naive.abs += naiveErrorHere;
        totals.naive.slots += 1;
        slots += 1;
      }
    }

    if (day.total > 0) {
      totals.model.mape += Math.abs(forecastTotal - day.total) / day.total;
      totals.model.bias += (forecastTotal - day.total) / day.total;
      totals.naive.mape += Math.abs(naiveTotal - day.total) / day.total;
      totals.naive.bias += (naiveTotal - day.total) / day.total;
    }
    if (slots > 0 && modelError < naiveError) wins += 1;
    scored += 1;
  }

  /** @param {'model'|'naive'} arm @returns {ForecastScore} */
  const score = (arm) => {
    const t = totals[arm];
    return {
      mae: t.abs / t.slots,
      rmse: Math.sqrt(t.square / t.slots),
      mape: t.mape / scored,
      bias: t.bias / scored,
      wins: arm === 'model' ? wins : scored - wins,
    };
  };

  return { firstIndex, days: scored, model: score('model'), naive: score('naive') };
}

/**
 * The day of `days` whose month and day are nearest a target date: the same
 * season one year earlier, which is the only history a forecast for a date
 * outside the bundled year can use.
 *
 * @param {LoadDay[]} days
 * @param {{month: number, day: number}} target
 * @returns {number} index into `days`
 */
export function seasonAnchor(days, target) {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < days.length; i++) {
    const monthGap = Math.abs(days[i].month - target.month);
    const distance = monthGap * 31 + Math.abs(days[i].day - target.day);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

/**
 * @typedef {object} DayForecast
 * @property {number} anchor      the day of the history the model was fitted to end on
 * @property {{month: number, day: number}} anchorDate that day's calendar date
 * @property {number} levelKwh    the day's expected energy
 * @property {number[]} kwhPerSlot one value per quarter-hour
 * @property {number} totalKwh    the same, summed: the forecast the interface prints
 * @property {number} peakSlot    the quarter-hour the house is expected to draw most
 * @property {number} peakKwh     that quarter-hour's energy
 * @property {LoadModel} model
 */

/**
 * Forecast one date from a year of the household's own history.
 *
 * The model is fitted on the fortnight of that history which ends nearest the
 * target's calendar date, so a forecast for a December Sunday is fitted on a
 * December rather than on the year's mean. That is what makes it usable for a
 * day outside the bundled year: the day type and the season come from the
 * history, the date itself does not.
 *
 * @param {LoadDay[]} days
 * @param {{month: number, day: number, type: number}} target
 * @param {{shapeDays?: number, levelDays?: number, stepMinutes?: number}} [options]
 * @returns {DayForecast}
 */
export function forecastForDate(days, target, options = {}) {
  const { shapeDays = SHAPE_DAYS, levelDays = LEVEL_DAYS, stepMinutes = 15 } = options;
  if (days.length === 0) throw new Error('a forecast needs at least one day of history');
  const anchor = seasonAnchor(days, target);
  const end = anchor + 1;
  if (end - shapeDays < 0) {
    throw new Error(`${days.length} days are fewer than the ${shapeDays} the shape needs`);
  }

  const model = fitModel(days, end, { shapeDays, levelDays, stepMinutes });
  const kwhPerSlot = forecastDay(model, target.type, end);
  let peakSlot = 0;
  let totalKwh = 0;
  for (let i = 0; i < kwhPerSlot.length; i++) {
    totalKwh += kwhPerSlot[i];
    if (kwhPerSlot[i] > kwhPerSlot[peakSlot]) peakSlot = i;
  }

  return {
    anchor,
    anchorDate: { month: days[anchor].month, day: days[anchor].day },
    levelKwh: levelAt(model, target.type, end),
    kwhPerSlot,
    totalKwh,
    peakSlot,
    peakKwh: kwhPerSlot[peakSlot],
    model,
  };
}

/**
 * A quarter-hour index as a wall-clock time, "19:00".
 *
 * @param {number} slot
 * @param {number} [stepMinutes]
 * @returns {string}
 */
export function clockOfSlot(slot, stepMinutes = 15) {
  const minutes = slot * stepMinutes;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * The forecast as one Polish sentence, for the page and the terminal.
 *
 * `hourOf` is the day's own clock when the day is not a uniform 24 hours: the
 * peak of a 92-quarter-hour day stands an hour later on the wall clock than its
 * slot index suggests.
 *
 * @param {DayForecast} forecast
 * @param {string} label what the day is called, e.g. "niedzielę 13 grudnia"
 * @param {number} [stepMinutes]
 * @param {((slot: number) => string)|null} [hourOf]
 * @returns {string}
 */
export function describeForecast(forecast, label, stepMinutes = 15, hourOf = null) {
  const peakKw = forecast.peakKwh / (stepMinutes / 60);
  const at = hourOf === null ? clockOfSlot(forecast.peakSlot, stepMinutes) : hourOf(forecast.peakSlot);
  return `Tło domu na ${label}: ${kwh(forecast.totalKwh)}, szczyt ${num(peakKw)} kW o ${at}.`;
}

/**
 * The backtest as one Polish sentence: the model's error against the baseline's.
 *
 * @param {Backtest} result
 * @param {string} [subject] what was forecast, e.g. "tła domu"
 * @returns {string}
 */
export function describeBacktest(result, subject = 'zużycia') {
  const percent = (share) => (share * 100).toFixed(1).replace('.', ',');
  return (
    `Na ${result.days} odłożonych dniach model myli się o ${percent(result.model.mape)}% dziennego ${subject}, ` +
    `a naiwna prognoza „tak jak tydzień temu” o ${percent(result.naive.mape)}%.`
  );
}
