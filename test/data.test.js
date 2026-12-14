import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { instantOfSlot, parsePriceCsv } from '../src/lib/series.js';
import { localClock, localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

const series = parsePriceCsv(
  await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'),
);

const STEP_MS = series.stepMinutes * 60_000;

test('the bundled year covers 2025 completely', () => {
  assert.equal(series.stepMinutes, 15);
  assert.equal(series.startUtc, utcFromLocal('2025-01-01', '00:00'));
  assert.equal(series.prices.length, 35_040);
  assert.equal(instantOfSlot(series, 35_040), utcFromLocal('2026-01-01', '00:00'));
  assert.equal(series.meta.filled, '0', 'the file should need no filling');
});

test('every local day is present once, with the slots that day really has', () => {
  const perDay = new Map();
  for (let i = 0; i < series.prices.length; i++) {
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
  for (let i = 0; i < series.prices.length; i++) {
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
  for (let i = 0; i < series.prices.length; i++) {
    const price = series.prices[i];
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

  for (let i = 0; i < series.prices.length; i++) {
    const price = series.prices[i];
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

  const mean = sum / series.prices.length;
  assert.ok(Math.abs(mean - 441.87) < 0.01, `mean was ${mean}`);
});

test('the first day of 2025 is the negative day the concept quotes', () => {
  const firstDay = series.prices.slice(0, 96);
  assert.equal(Math.min(...firstDay), -282.14);
  assert.equal(Math.max(...firstDay), 59.24);
});

test('negative prices are common enough to be the product, not an anecdote', () => {
  const negative = series.prices.filter((p) => p < 0).length;
  assert.ok(negative > 1000, `only ${negative} negative slots`);
  assert.ok(negative < series.prices.length / 10, `${negative} negative slots is implausible`);
});
