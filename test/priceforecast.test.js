import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { calendarFor } from '../src/lib/calendar.js';
import { dailyLoads } from '../src/lib/forecast.js';
import {
  PRICE_RECENT_WEIGHT,
  PRICE_SHAPE_DAYS,
  backtest,
  describePriceBacktest,
  fitPriceModel,
  forecastPriceDay,
  forecastPriceFromHistory,
  percent,
} from '../src/lib/priceforecast.js';
import { parsePriceCsv } from '../src/lib/series.js';
import {
  DayError,
  HISTORY_DAYS,
  MIN_HISTORY_DAYS,
  describeDay,
  historyUrl,
  readPriceHistory,
  slotsInDay,
} from '../src/lib/tomorrow.js';
import { addDays, utcFromLocal } from '../src/lib/warsaw.js';

/**
 * The price forecast is what the plan card draws before PSE publishes tomorrow,
 * so the tests are about the two things that could quietly make it a lie:
 *
 * - **The arithmetic**, on days whose answer is known by hand — a constant
 *   fortnight forecasts itself, a level that jumped yesterday is carried a third
 *   of the way, and a day type the window never saw borrows the window's shape.
 * - **No lookahead.** Changing every day after the fit point must leave the fit
 *   and the forecast identical. That is the mistake that would make the backtest
 *   look good and the card wrong.
 *
 * The bundled numbers are pinned too, because the card prints the error this
 * model scores on the real 2025 day-ahead year and a silent model change would
 * make the sentence false.
 */

const SLOT_MS = 15 * 60_000;
const MINUTES = Array.from({ length: 96 }, (_, i) => i * 15);

/** A day as `dailyLoads` would cut it, built by hand so the arithmetic is visible. */
function makeDay(index, prices, { type = 0, weekday = 1, minutes = MINUTES } = {}) {
  return {
    index,
    start: index * prices.length,
    slots: prices.length,
    month: 12,
    day: (index % 28) + 1,
    weekday,
    free: type !== 0,
    type,
    total: prices.reduce((total, value) => total + value, 0),
    kwh: prices,
    minutes,
  };
}

/**
 * A day whose mean is exactly `level`: a +200 peak at 18:00 and a −200 dip at
 * 03:00, so the shape is non-trivial and the level stays the number the test
 * computes by hand.
 */
function shapedDay(index, level, options = {}) {
  const prices = MINUTES.map((minutes) => {
    if (minutes === 18 * 60) return level + 200;
    if (minutes === 3 * 60) return level - 200;
    return level;
  });
  return makeDay(index, prices, options);
}

/** A mean-neutral pair of slots: +`bump` at 02:00 and −`bump` at 02:15. */
function bumped(level, bump, minutes = MINUTES) {
  return minutes.map((at) => (at === 120 ? level + bump : at === 135 ? level - bump : level));
}

const series = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const yearDays = dailyLoads(
  series.values,
  calendarFor({ startUtc: series.startUtc, stepMinutes: series.stepMinutes, slots: series.values.length }),
);

test('a constant fortnight forecasts itself', () => {
  const days = Array.from({ length: PRICE_SHAPE_DAYS }, (_, index) => shapedDay(index, 400));
  const model = fitPriceModel(days, PRICE_SHAPE_DAYS);
  const forecast = forecastPriceDay(model, 0);

  assert.equal(forecast.length, 96);
  assert.equal(model.level[0], 400);
  assert.equal(model.surprise, 0, 'a window with no jump has nothing to carry forward');
  // The shape is the deviation from the day's own mean, so the 18:00 peak comes
  // back exactly and the rest of the day is the level.
  assert.equal(forecast[18 * 4], 600);
  assert.equal(forecast[3 * 4], 200);
  assert.equal(forecast[12 * 4], 400);
});

test("yesterday's surprise is carried a third of the way forward", () => {
  const days = Array.from({ length: 13 }, (_, index) => shapedDay(index, 400));
  days.push(shapedDay(13, 500));
  const model = fitPriceModel(days, 14);

  // The level is the mean of the fortnight, the expectation for yesterday is the
  // mean of the days before it, and the gap between them is the surprise.
  const level = (13 * 400 + 500) / 14;
  assert.ok(Math.abs(model.level[0] - level) < 1e-9, `level ${model.level[0]} against ${level}`);
  assert.ok(Math.abs(model.surprise - 100) < 1e-9, `surprise ${model.surprise} against 100`);

  const forecast = forecastPriceDay(model, 0);
  const expected = level + PRICE_RECENT_WEIGHT * 100;
  assert.ok(Math.abs(forecast[12 * 4] - expected) < 1e-9, `${forecast[12 * 4]} against ${expected}`);
  // One day cannot move the whole fortnight, so the correction is a third of the
  // jump rather than all of it.
  assert.ok(forecast[12 * 4] < 500 && forecast[12 * 4] > 400);
});

test('a day type the window never saw borrows the window’s own shape and level', () => {
  const days = Array.from({ length: PRICE_SHAPE_DAYS }, (_, index) => shapedDay(index, 400, { type: 0 }));
  const model = fitPriceModel(days, PRICE_SHAPE_DAYS);

  assert.equal(model.level[1], 400, 'a Saturday with no sample takes the window’s mean day');
  assert.deepEqual(forecastPriceDay(model, 1), forecastPriceDay(model, 0));
});

test('a 92-slot day contributes only the quarter-hours it has', () => {
  // The spring-forward day has no 02:00–03:00, so its four slots are missing from
  // the shape: the workday that does have them is what the fit uses, not an
  // average that treats the missing hour as a price of zero.
  const springMinutes = MINUTES.filter((minutes) => minutes < 120 || minutes >= 180);
  const ordinary = makeDay(0, bumped(400, 500));
  const spring = makeDay(1, bumped(700, 0, springMinutes), { minutes: springMinutes });
  const saturday = makeDay(2, bumped(300, 100), { type: 1, weekday: 6 });
  const model = fitPriceModel([ordinary, spring, saturday], 3);

  assert.equal(model.clockSlots, 96);
  // Only the workday has 02:00, so the workday's own +500 is the shape there; the
  // fallback across all days would have been +300.
  assert.equal(model.shape[0][8], 500);
  assert.equal(model.shape[1][8], 100);
  // The spring day's own slots are in the fit.
  assert.equal(model.shape[0][48], (0 + 0) / 2);
  assert.equal(forecastPriceDay(model, 0).length, 96);
});

test('the model never reads the day it forecasts', () => {
  const end = 200;
  const before = forecastPriceDay(fitPriceModel(yearDays, end), yearDays[end].type);

  const scrambled = yearDays.map((day, index) =>
    index < end ? day : { ...day, kwh: day.kwh.map((value) => value * 3 + 1000) },
  );
  const after = forecastPriceDay(fitPriceModel(scrambled, end), scrambled[end].type);

  assert.deepEqual(after, before, 'a later day changed the forecast of an earlier one');
});

test('on the bundled 2025 year the model beats both baselines', () => {
  const result = backtest(yearDays);

  assert.equal(result.days, 351);
  assert.ok(result.model.mae < result.week.mae, `${result.model.mae} is not below ${result.week.mae}`);
  assert.ok(result.model.mae < result.yesterday.mae, `${result.model.mae} is not below ${result.yesterday.mae}`);
  assert.ok(result.wins > result.days / 2, `the model won only ${result.wins} of ${result.days} days`);

  // Pinned: the card prints this error, so a model change has to be a deliberate one.
  const near = (value, expected, what) =>
    assert.ok(Math.abs(value - expected) < 1, `${what} is ${value}, expected about ${expected}`);
  near(result.model.mae, 87.0, 'model MAE');
  near(result.week.mae, 121.1, 'week baseline MAE');
  near(result.yesterday.mae, 101.4, 'yesterday baseline MAE');
  near(result.shape, 72.8, 'shape-only MAE');
  near(result.model.share, 0.195, 'model share');

  // Most of the error is the level, which the plan does not need: the same shape
  // with the true level is a third better.
  assert.ok(result.shape < result.model.mae * 0.9, 'the shape is not better than the whole forecast');
  assert.ok(result.model.bias > -10 && result.model.bias < 10, `bias ${result.model.bias} is not small`);
});

test('the error the card prints reads as one Polish sentence', () => {
  const sentence = describePriceBacktest(backtest(yearDays));
  assert.match(sentence, /^Na 351 odłożonych dniach prognoza ceny myli się średnio o \d+ zł\/MWh, czyli 19,5% ceny dnia; /);
  assert.match(sentence, /„tak jak tydzień temu” o \d+ zł\/MWh \(26,9%\)/);
  assert.match(sentence, /„tak jak wczoraj” o \d+ zł\/MWh/);
  assert.match(sentence, /Sam kształt dnia, bez błędu poziomu, myli się o \d+ zł\/MWh\.$/);
  assert.equal(percent(0.1953), '19,5%');
  assert.equal(percent(0.2), '20,0%');
});

test('a year of published prices forecasts the day after it', () => {
  const calendar = calendarFor({ startUtc: series.startUtc, stepMinutes: series.stepMinutes, slots: series.values.length });
  const { prices, model, days } = forecastPriceFromHistory(series.values, calendar, 0);

  assert.equal(days, 365);
  assert.equal(model.shapeDays, PRICE_SHAPE_DAYS);
  assert.equal(prices.length, 96);
  assert.ok(prices.every(Number.isFinite));
  const mean = prices.reduce((total, value) => total + value, 0) / prices.length;
  const yearMean = series.values.reduce((total, value) => total + value, 0) / series.values.length;
  assert.ok(Math.abs(mean - yearMean) < 200, `forecast mean ${mean} is not near the year's ${yearMean}`);
});

/* ------------------------------------------------------------------ history */

/**
 * PSE's answer for a run of days, in the shape the API sends it: one row per
 * quarter-hour, `dtime_utc` marking the END of the slot.
 */
function pseHistory(firstDay, count, priceAt = (index) => 400 + index) {
  const value = [];
  for (let back = 0; back < count; back++) {
    const dateKey = addDays(firstDay, back);
    const slots = slotsInDay(dateKey);
    for (let i = 0; i < slots; i++) {
      const endUtc = utcFromLocal(dateKey) + (i + 1) * SLOT_MS;
      const stamp = new Date(endUtc).toISOString().replace('T', ' ').slice(0, 19);
      value.push({ business_date: dateKey, dtime_utc: stamp, rce_pln: priceAt(i) });
    }
  }
  return { value };
}

test('the history request names the fortnight before the day being forecast', () => {
  const url = historyUrl('2026-12-15');
  assert.ok(url.startsWith('https://api.raporty.pse.pl/api/rce-pln?'), url);
  assert.match(url, /business_date%20ge%20'2026-12-01'/);
  assert.match(url, /business_date%20le%20'2026-12-14'/);
  assert.match(url, /\$first=1540$/);
  assert.match(url, /\$select=business_date%2Cdtime_utc%2Crce_pln/);
});

test('a whole fortnight of history becomes a dense timeline', () => {
  const history = readPriceHistory(pseHistory('2026-12-01', HISTORY_DAYS), { end: '2026-12-15' });

  assert.equal(history.days, HISTORY_DAYS);
  assert.equal(history.first, '2026-12-01');
  assert.equal(history.startUtc, utcFromLocal('2026-12-01'));
  assert.equal(history.slots, 14 * 96);
  assert.equal(history.values.length, history.slots);
  assert.equal(history.values[0], 400);
  assert.equal(history.values[95], 495);
  assert.equal(history.values[96], 400, 'the second day starts its own prices');
});

test('a hole in the history costs the oldest day, not the forecast', () => {
  const body = pseHistory('2026-12-01', HISTORY_DAYS);
  // Drop four quarter-hours of 3 December: that day is no longer whole.
  const holed = body.value.filter((row) => !(row.business_date === '2026-12-03' && row.dtime_utc.startsWith('2026-12-03 0')));

  const history = readPriceHistory({ value: holed }, { end: '2026-12-15' });
  assert.equal(history.days, HISTORY_DAYS - 3, 'the days before the hole are kept, the hole stops the walk');
  assert.equal(history.first, '2026-12-04');
  assert.equal(history.startUtc, utcFromLocal('2026-12-04'));
});

test('a history shorter than the model can use is refused by name', () => {
  const short = pseHistory(addDays('2026-12-15', -(MIN_HISTORY_DAYS - 1)), MIN_HISTORY_DAYS - 1);
  assert.throws(
    () => readPriceHistory(short, { end: '2026-12-15' }),
    (error) => error instanceof DayError && error.reason === 'unpublished' && /9 whole days/.test(error.message),
  );
  assert.throws(() => readPriceHistory({ value: [] }, { end: '2026-12-15' }), DayError);
});

test('a clock-change day in the history is 92 quarter-hours, not a hole', () => {
  // 2026-03-29 is the spring-forward day in Poland: 92 slots, and the API
  // reports them like any other day.
  const body = pseHistory('2026-03-16', HISTORY_DAYS);
  const history = readPriceHistory(body, { end: '2026-03-30' });
  assert.equal(history.days, HISTORY_DAYS);
  assert.equal(history.slots, 13 * 96 + 92);
});

/* --------------------------------------------------------------------- copy */

test('a forecast day says so, and carries the error it was measured with', () => {
  const now = Date.UTC(2026, 11, 14, 7, 41);
  const copy = describeDay({
    kind: 'forecast',
    date: '2026-12-15',
    now,
    error: { days: 14, share: 0.1953 },
  });

  assert.equal(copy.heading, 'Plan na jutro');
  assert.equal(copy.flag.tone, 'warn');
  assert.equal(
    copy.flag.text,
    'PSE nie opublikowało jeszcze ceny na jutro. Plan liczy się na prognozie z 14 dób, ' +
      'która na roku 2025 myliła się o 19,5% ceny dnia.',
  );
  assert.equal(copy.provenance, 'prognoza ceny z 14 dób, pobranych dziś o 08:41');
  assert.match(copy.method, /średnia cena z 14 dób o tej samej porze dnia plus wczorajsze odchylenie/);
  assert.match(copy.method, /19,5% ceny dnia/);
  assert.match(copy.carbonNote, /Suwak złoty\/CO₂ potrzebuje emisji/);

  // A date that is not tomorrow is named, in the heading and in the flag, the
  // way the live day names it.
  const later = describeDay({ kind: 'forecast', date: '2026-12-20', now, error: { days: 14, share: 0.2 } });
  assert.equal(later.heading, 'Plan na niedzielę 20 grudnia 2026');
  assert.match(later.flag.text, /^PSE nie opublikowało jeszcze ceny na 20 grudnia\. /);
});

test('a forecast day without its error, or with a window the copy cannot name, is refused', () => {
  const now = Date.UTC(2026, 11, 14, 7, 41);
  assert.throws(() => describeDay({ kind: 'forecast', date: '2026-12-15', now }), /needs the error/);
  assert.throws(
    () => describeDay({ kind: 'forecast', date: '2026-12-15', now, error: { days: 9, share: 0.2 } }),
    /not a forecast window/,
  );
});
