import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { calendarFor } from '../src/lib/calendar.js';
import {
  DAY_TYPES,
  LEVEL_DAYS,
  SHAPE_DAYS,
  backtest,
  clockOfSlot,
  dailyLoads,
  dayTypeOf,
  describeBacktest,
  describeForecast,
  fitModel,
  forecastDay,
  forecastForDate,
  levelAt,
  seasonAnchor,
} from '../src/lib/forecast.js';
import { parseLoadCsv } from '../src/lib/load.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from '../src/lib/profile.js';

/**
 * The forecast is a model, and a model is only worth its measured error. So the
 * tests come in three layers:
 *
 * - **Arithmetic on days whose answer is known.** A constant week forecasts its
 *   own level, a rising level is extrapolated by the fitted line, and a level
 *   that doubles is the case the seasonal-naive baseline cannot follow while the
 *   trend can — with the naive's error worked out on paper.
 * - **No lookahead.** The model must not read the day it forecasts: changing
 *   every later day of the bundled year leaves the fit and the forecast
 *   identical. This is the mistake that would make the backtest look good.
 * - **The bundled numbers.** The method is validated on the real national load
 *   year (3,1% against the baseline's 4,6%) and applied to the two households
 *   the plan quotes (0,4% and 2,3%), and the forecast for the plan card's
 *   December Sunday is pinned to the tenth of a kilowatt-hour.
 */

const timeline = profileYear();
const calendar = calendarFor(timeline);

const flat = profileFor({ ...DEFAULT_ANSWERS, appliances: [], car: 'none' }, timeline);
const house = profileFor({ ...DEFAULT_ANSWERS, building: 'house', heating: 'heatPump', hotWater: 'heatPump', car: 'none', appliances: [] }, timeline);
const load = parseLoadCsv(await readFile(new URL('../src/data/load-2025.csv', import.meta.url), 'utf8'));

const flatDays = dailyLoads(flat.kwhPerSlot, calendar);
const houseDays = dailyLoads(house.kwhPerSlot, calendar);
const loadDays = dailyLoads(load.values, calendar);

/** A day with a constant shape: `perSlot` kWh in every quarter-hour. */
function constantDay(index, perSlot, type = 0) {
  const kwh = new Array(96).fill(perSlot);
  return {
    index,
    start: index * 96,
    slots: 96,
    month: 3,
    day: index + 1,
    weekday: 1,
    free: false,
    type,
    total: perSlot * 96,
    kwh,
    minutes: Array.from({ length: 96 }, (_, slot) => slot * 15),
  };
}

test('a holiday is a Sunday whatever weekday it falls on', () => {
  assert.equal(dayTypeOf(3, false), 0, 'a Wednesday is a workday');
  assert.equal(dayTypeOf(6, true), 1, 'a Saturday is a Saturday');
  assert.equal(dayTypeOf(0, true), 2, 'a Sunday is a Sunday');
  assert.equal(dayTypeOf(3, true), 2, 'a Wednesday holiday is a Sunday');
  assert.equal(dayTypeOf(6, true), 1, 'a holiday on a Saturday keeps the Saturday shape');
  assert.equal(DAY_TYPES.length, 3);
});

test('the year splits into 365 local days of 92, 96 or 100 quarter-hours', () => {
  assert.equal(flatDays.length, 365);
  assert.equal(flatDays.reduce((sum, day) => sum + day.slots, 0), 35_040);
  assert.deepEqual(
    flatDays.filter((day) => day.slots !== 96).map((day) => `${day.month}-${day.day}:${day.slots}`),
    ['3-30:92', '10-26:100'],
  );

  const total = flatDays.reduce((sum, day) => sum + day.total, 0);
  assert.ok(Math.abs(total - flat.annualKwh) < 1e-6, `${total} against the profile's ${flat.annualKwh}`);

  for (const day of flatDays) {
    const sum = day.kwh.reduce((value, kwh) => value + kwh, 0);
    assert.ok(Math.abs(sum - day.total) < 1e-9, `day ${day.month}-${day.day} does not add up`);
  }
});

test('a constant fortnight forecasts its own level, one 1/96 of it per quarter-hour', () => {
  // A day of 24 kWh is 0.25 kWh in every quarter-hour, and the forecast for the
  // next day must be the same 0.25, 96 times.
  const days = Array.from({ length: 14 }, (_, index) => constantDay(index, 0.25));
  const model = fitModel(days, 14);

  for (const row of model.shape) {
    assert.ok(Math.abs(row.reduce((sum, share) => sum + share, 0) - 1) < 1e-12);
  }
  assert.ok(Math.abs(model.shape[0][0] - 1 / 96) < 1e-12);
  assert.equal(model.factor[0], 1);
  assert.equal(model.slope, 0);
  assert.equal(levelAt(model, 0, 14), 24);

  const forecast = forecastDay(model, 0, 14);
  assert.equal(forecast.length, 96);
  assert.ok(Math.abs(forecast[0] - 0.25) < 1e-12);
  assert.ok(Math.abs(forecast.reduce((sum, value) => sum + value, 0) - 24) < 1e-12);
});

test('a rising level is extrapolated by the fitted line', () => {
  // Day i uses 1 + i/96 kWh per quarter-hour, so its total is exactly 96 + i.
  // A straight line through days 7..13 predicts 110 for day 14.
  const days = Array.from({ length: 14 }, (_, index) => constantDay(index, 1 + index / 96));
  const model = fitModel(days, 14, { shapeDays: 14, levelDays: 7 });
  const forecast = forecastDay(model, 0, 14);

  assert.ok(Math.abs(levelAt(model, 0, 14) - 110) < 1e-9, `${levelAt(model, 0, 14)} against 110`);
  assert.ok(Math.abs(forecast.reduce((sum, value) => sum + value, 0) - 110) < 1e-9);
});

test('a level that doubles is what the baseline cannot follow and the trend can', () => {
  // Two weeks at 24 kWh a day, then a week at 48. The first forecast day is
  // 2025-01-15 (fourteen days of shape history), so days 14..20 are scored.
  // The naive copies the same weekday a week earlier — still 24 kWh, an error
  // of 24 kWh, or 0.25 kWh per quarter-hour and 50% of the day — for all seven.
  const days = [
    ...Array.from({ length: 14 }, (_, index) => constantDay(index, 0.25)),
    ...Array.from({ length: 7 }, (_, index) => constantDay(14 + index, 0.5)),
  ];

  const result = backtest(days, { shapeDays: 14, levelDays: 7 });
  assert.equal(result.days, 7);
  assert.equal(result.firstIndex, 14);
  assert.equal(result.naive.mae, 0.25);
  assert.equal(result.naive.mape, 0.5);

  // The model is wrong on the day of the jump and catches up: its level window
  // holds six 24s and one 48 on day 15, which is 264/7 kWh by the line below.
  assert.ok(Math.abs(levelAt(fitModel(days, 15, { shapeDays: 14, levelDays: 7 }), 0, 15) - 264 / 7) < 1e-9);
  assert.ok(result.model.mae < result.naive.mae / 2, `${result.model.mae} against ${result.naive.mae}`);
  // Day 14 ties at 24 kWh of error, so the model wins the six days after it.
  assert.equal(result.model.wins, 6);
  assert.equal(result.naive.wins, 1);
});

test('the model never reads the day it forecasts', () => {
  const before = fitModel(flatDays, 200);
  const future = flatDays.map((day, index) =>
    index < 200 ? day : { ...day, kwh: day.kwh.map((value) => value * 3), total: day.total * 3 },
  );
  const after = fitModel(future, 200);

  assert.deepEqual(after.shape, before.shape);
  assert.deepEqual(after.factor, before.factor);
  assert.equal(after.slope, before.slope);
  assert.equal(after.intercept, before.intercept);
  assert.deepEqual(forecastDay(after, 0, 200), forecastDay(before, 0, 200));
});

test('a forecast for a date is fitted on the same season of the bundled year', () => {
  assert.deepEqual(
    [seasonAnchor(flatDays, { month: 7, day: 15 }), seasonAnchor(flatDays, { month: 12, day: 13 })].map((index) => {
      const day = flatDays[index];
      return `${day.month}-${day.day}`;
    }),
    ['7-15', '12-13'],
  );

  const forecast = forecastForDate(flatDays, { month: 12, day: 13, type: 2 });
  assert.equal(`${flatDays[forecast.anchor].month}-${flatDays[forecast.anchor].day}`, '12-13');
  assert.equal(forecast.peakSlot, 76, 'the evening peak of a Sunday');
  assert.ok(Math.abs(forecast.totalKwh - 8.3059) < 0.0005, `${forecast.totalKwh} kWh`);
  assert.ok(Math.abs(forecast.totalKwh - forecast.kwhPerSlot.reduce((sum, value) => sum + value, 0)) < 1e-9);
  assert.ok(Math.abs(forecast.levelKwh - forecast.totalKwh) < 1e-9);
});

test('the method beats the seasonal-naive baseline on the real national load year', () => {
  const result = backtest(loadDays);
  assert.equal(result.days, 351);
  assert.equal(result.firstIndex, 14);
  assert.ok(Math.abs(result.model.mape - 0.030978) < 0.0005, `model ${result.model.mape}`);
  assert.ok(Math.abs(result.naive.mape - 0.045774) < 0.0005, `naive ${result.naive.mape}`);
  assert.equal(result.model.wins, 213);
  assert.equal(result.naive.wins, result.days - result.model.wins);
  assert.ok(Math.abs(result.model.mae - 676.4229) < 0.01);
  assert.ok(Math.abs(result.model.bias) < 0.01, 'a forecast that is right on average');
});

test('both households the plan quotes are pinned, and their year is labelled a model', () => {
  const flatScore = backtest(flatDays);
  assert.ok(Math.abs(flatScore.model.mape - 0.003992) < 0.0002, `flat ${flatScore.model.mape}`);
  assert.ok(Math.abs(flatScore.naive.mape - 0.01478) < 0.0002);

  const houseScore = backtest(houseDays);
  assert.ok(Math.abs(houseScore.model.mape - 0.022798) < 0.0002, `house ${houseScore.model.mape}`);
  assert.ok(Math.abs(houseScore.naive.mape - 0.05036) < 0.0002);

  // The generated year repeats weekly, so the baseline is exact inside a month
  // and wins most days while losing the monthly boundary by more. That is why
  // the interface prints the baseline beside the model instead of the model's
  // own error alone.
  assert.ok(flatScore.naive.wins > flatScore.model.wins);
  assert.ok(flatScore.model.mape < flatScore.naive.mape / 3);
});

test('the shape sums to one and the forecast to its level, on a real household', () => {
  const model = fitModel(flatDays, 200);
  assert.equal(model.shapeDays, SHAPE_DAYS);
  assert.equal(model.levelDays, LEVEL_DAYS);
  for (const row of model.shape) {
    assert.ok(Math.abs(row.reduce((sum, share) => sum + share, 0) - 1) < 1e-9);
    assert.ok(row.every((share) => share >= 0));
  }

  const forecast = forecastDay(model, 2, 200);
  assert.ok(Math.abs(forecast.reduce((sum, value) => sum + value, 0) - levelAt(model, 2, 200)) < 1e-9);
});

test('the forecast reads as one Polish sentence, next to the baseline it beat', () => {
  const forecast = forecastForDate(flatDays, { month: 12, day: 13, type: 2 });
  assert.equal(describeForecast(forecast, 'niedzielę 13 grudnia'), 'Tło domu na niedzielę 13 grudnia: 8,31 kWh, szczyt 0,57 kW o 19:00.');
  assert.equal(clockOfSlot(76), '19:00');
  assert.equal(clockOfSlot(0), '00:00');

  assert.equal(
    describeBacktest(backtest(flatDays), 'tła domu'),
    'Na 351 odłożonych dniach model myli się o 0,4% dziennego tła domu, a naiwna prognoza „tak jak tydzień temu” o 1,5%.',
  );
});

test('a forecast refuses history it cannot use', () => {
  assert.throws(() => dailyLoads([1, 2, 3], calendar), /3 values for 35040 calendar slots/);
  assert.throws(() => fitModel(flatDays.slice(0, 10), 10), /14 days of shape history before day 10 do not exist/);
  assert.throws(() => fitModel(flatDays, 0), /cannot fit a model ending at day 0/);
  assert.throws(() => forecastForDate(flatDays.slice(0, 5), { month: 1, day: 2, type: 0 }), /5 days are fewer than the 14/);
  assert.throws(() => backtest(flatDays.slice(0, 10)), /10 days are not enough/);
});
