import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { instantOfSlot, parsePriceCsv } from '../src/lib/series.js';
import { parseLoadCsv } from '../src/lib/load.js';
import { parseCarbonCsv } from '../src/lib/carbon.js';
import { parseCompassCsv } from '../src/lib/compass.js';
import { localClock, localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

const series = parsePriceCsv(
  await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'),
);

const load = parseLoadCsv(await readFile(new URL('../src/data/load-2025.csv', import.meta.url), 'utf8'));

const carbon = parseCarbonCsv(
  await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'),
);

const compass = parseCompassCsv(
  await readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'),
);

const STEP_MS = series.stepMinutes * 60_000;

test('the bundled year covers 2025 completely', () => {
  assert.equal(series.stepMinutes, 15);
  assert.equal(series.startUtc, utcFromLocal('2025-01-01', '00:00'));
  assert.equal(series.values.length, 35_040);
  assert.equal(instantOfSlot(series, 35_040), utcFromLocal('2026-01-01', '00:00'));
  assert.equal(series.meta.filled, '0', 'the file should need no filling');
});

test('every local day is present once, with the slots that day really has', () => {
  const perDay = new Map();
  for (let i = 0; i < series.values.length; i++) {
    const key = localDateKey(instantOfSlot(series, i));
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }

  assert.equal(perDay.size, 365);
  assert.equal([...perDay.values()].reduce((a, b) => a + b, 0), 35_040);

  // Two days are not 96 quarter-hours long. If a day were missing, doubled or
  // shifted, one of these counts would be wrong.
  assert.equal(perDay.get('2025-03-30'), 92, 'summer time starts');
  assert.equal(perDay.get('2025-10-26'), 100, 'summer time ends');
  assert.equal(perDay.get('2025-01-01'), 96);

  const wrong = [...perDay.entries()].filter(
    ([key, n]) => n !== 96 && key !== '2025-03-30' && key !== '2025-10-26',
  );
  assert.deepEqual(wrong, []);
});

test('the timeline has no gap and no repeated instant', () => {
  let previous = instantOfSlot(series, 0) - STEP_MS;
  for (let i = 0; i < series.values.length; i++) {
    const instant = instantOfSlot(series, i);
    assert.equal(instant - previous, STEP_MS, `slot ${i} is not one step after the previous`);
    previous = instant;
  }
});

test('the file records where it came from and when', () => {
  assert.match(series.meta.sourceUrl, /^https:\/\/api\.raporty\.pse\.pl\/api\/rce-pln$/);
  assert.match(series.meta.fetched, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(series.meta.period, '2025-01-01 00:00 .. 2026-01-01 00:00 local');
});

test('prices are real numbers in the band the market has actually traded in', () => {
  for (let i = 0; i < series.values.length; i++) {
    const price = series.values[i];
    assert.ok(Number.isFinite(price), `slot ${i} is not a number`);
    assert.ok(price > -1000 && price < 3000, `slot ${i} is ${price} PLN/MWh`);
  }
});

test('the year keeps the extremes and the average PSE published', () => {
  let min = Infinity;
  let max = -Infinity;
  let minSlot = -1;
  let maxSlot = -1;
  let sum = 0;

  for (let i = 0; i < series.values.length; i++) {
    const price = series.values[i];
    sum += price;
    if (price < min) {
      min = price;
      minSlot = i;
    }
    if (price > max) {
      max = price;
      maxSlot = i;
    }
  }

  assert.equal(min, -532.33);
  assert.equal(max, 1864.27);
  assert.equal(localDateKey(instantOfSlot(series, minSlot)), '2025-06-19');
  assert.equal(localClock(instantOfSlot(series, minSlot)), '14:00');
  assert.equal(localDateKey(instantOfSlot(series, maxSlot)), '2025-06-02');
  assert.equal(localClock(instantOfSlot(series, maxSlot)), '20:00');

  const mean = sum / series.values.length;
  assert.ok(Math.abs(mean - 441.87) < 0.01, `mean was ${mean}`);
});

test('the first day of 2025 is the negative day the concept quotes', () => {
  const firstDay = series.values.slice(0, 96);
  assert.equal(Math.min(...firstDay), -282.14);
  assert.equal(Math.max(...firstDay), 59.24);
});

test('negative prices are common enough to be the product, not an anecdote', () => {
  const negative = series.values.filter((p) => p < 0).length;
  assert.ok(negative > 1000, `only ${negative} negative slots`);
  assert.ok(negative < series.values.length / 10, `${negative} negative slots is implausible`);
});

test('the derived years sit on the price timeline, slot for slot', () => {
  assert.equal(load.stepMinutes, 15);
  assert.equal(load.startUtc, series.startUtc, 'both series must start at the same instant');
  assert.equal(load.values.length, series.values.length);
  assert.equal(load.meta.filled, '0', 'the file should need no filling');
  assert.match(load.meta.sourceUrl, /^https:\/\/api\.raporty\.pse\.pl\/api\/kse-load$/);
  assert.equal(load.meta.period, '2025-01-01 00:00 .. 2026-01-01 00:00 local');

  // The carbon year is derived from a different source and must still name the
  // same quarter-hour in slot i, or the plan would price one hour and move
  // another.
  assert.equal(carbon.stepMinutes, series.stepMinutes);
  assert.equal(carbon.startUtc, series.startUtc, 'the carbon year must start at the same instant');
  assert.equal(carbon.values.length, series.values.length);

  // The compass is the zone schedule of G14dynamic, so a slot index has to name
  // the same quarter-hour there too: a bill is energy × class.
  assert.equal(compass.stepMinutes, series.stepMinutes);
  assert.equal(compass.startUtc, series.startUtc, 'the compass year must start at the same instant');
  assert.equal(compass.values.length, series.values.length);
  assert.equal(compass.meta.filled, '0', 'the compass file should need no filling');
  assert.match(compass.meta.sourceUrl, /^https:\/\/api\.raporty\.pse\.pl\/api\/pdgsz$/);
});

test('the load year has every local day, including the two the clock changes', () => {
  const perDay = new Map();
  for (let i = 0; i < load.values.length; i++) {
    const key = localDateKey(instantOfSlot(load, i));
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }

  assert.equal(perDay.size, 365);
  assert.equal(perDay.get('2025-03-30'), 92);
  assert.equal(perDay.get('2025-10-26'), 100);

  const wrong = [...perDay.entries()].filter(
    ([key, n]) => n !== 96 && key !== '2025-03-30' && key !== '2025-10-26',
  );
  assert.deepEqual(wrong, []);
});

test('load stays in the band a national system can run in, and cannot jump', () => {
  for (let i = 0; i < load.values.length; i++) {
    const mw = load.values[i];
    assert.ok(mw > 8000 && mw < 30000, `slot ${i} is ${mw} MW`);
    // A quarter-hour is too short for the Polish system to lose or gain 3 GW.
    // A value twice its neighbour would mean the row was placed in the wrong slot.
    if (i > 0) {
      const jump = Math.abs(mw - load.values[i - 1]);
      assert.ok(jump < 3000, `slot ${i} jumps ${jump.toFixed(0)} MW in one quarter-hour`);
    }
  }
});

test('the load year keeps the extremes, the average and the evening peak', () => {
  let min = Infinity;
  let max = -Infinity;
  let minSlot = -1;
  let maxSlot = -1;
  let sum = 0;
  const byHour = Array.from({ length: 24 }, () => ({ sum: 0, n: 0 }));

  for (let i = 0; i < load.values.length; i++) {
    const mw = load.values[i];
    sum += mw;
    if (mw < min) {
      min = mw;
      minSlot = i;
    }
    if (mw > max) {
      max = mw;
      maxSlot = i;
    }
    const hour = Number(localClock(instantOfSlot(load, i)).slice(0, 2));
    byHour[hour].sum += mw;
    byHour[hour].n++;
  }

  assert.equal(min, 10463.96);
  assert.equal(localDateKey(instantOfSlot(load, minSlot)), '2025-04-21');
  assert.equal(localClock(instantOfSlot(load, minSlot)), '05:45');
  assert.equal(max, 26134.96);
  assert.equal(localDateKey(instantOfSlot(load, maxSlot)), '2025-11-24');
  assert.equal(localClock(instantOfSlot(load, maxSlot)), '12:00');

  const mean = sum / load.values.length;
  assert.ok(Math.abs(mean - 18074.65) < 0.01, `mean was ${mean}`);

  // The scale view divides a shift by this curve, so the shape is the point:
  // the evening is several gigawatts above the small hours.
  const hourMean = (hours) => {
    const picked = hours.map((h) => byHour[h]);
    return picked.reduce((a, b) => a + b.sum, 0) / picked.reduce((a, b) => a + b.n, 0);
  };
  const evening = hourMean([18, 19, 20]);
  const night = hourMean([2, 3, 4]);
  assert.ok(evening - night > 4000, `evening ${evening.toFixed(0)} MW vs night ${night.toFixed(0)} MW`);
});
