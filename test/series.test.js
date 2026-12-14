import test from 'node:test';
import assert from 'node:assert/strict';

import {
  describePeriod,
  instantOfSlot,
  parsePriceCsv,
  serializePriceCsv,
  slotOfInstant,
} from '../src/lib/series.js';
import { parseLoadCsv, serializeLoadCsv } from '../src/lib/load.js';

const START = Date.parse('2024-12-31T23:00:00Z');
const STEP_MS = 15 * 60_000;

const sample = () => ({
  startUtc: START,
  stepMinutes: 15,
  values: [16.26, -64.55, 500.5, 0],
  meta: { slots: '4', 'start-utc': '2024-12-31T23:00:00Z', 'step-minutes': '15' },
});

test('a series survives a round trip through the bundled format', () => {
  const series = sample();
  const parsed = parsePriceCsv(serializePriceCsv(series));

  assert.deepEqual(parsed.values, series.values);
  assert.equal(parsed.startUtc, START);
  assert.equal(parsed.stepMinutes, 15);
  assert.equal(parsed.meta.slots, '4');
});

test('slots and instants convert both ways', () => {
  const series = sample();
  assert.equal(instantOfSlot(series, 0), START);
  assert.equal(instantOfSlot(series, 3), START + 3 * STEP_MS);
  assert.equal(slotOfInstant(series, START), 0);
  assert.equal(slotOfInstant(series, START + STEP_MS), 1);
  // An instant inside a slot belongs to that slot.
  assert.equal(slotOfInstant(series, START + STEP_MS - 1), 0);
  assert.equal(slotOfInstant(series, START + 3 * STEP_MS), 3);
});

test('instants outside the series are refused rather than clamped', () => {
  const series = sample();
  assert.equal(slotOfInstant(series, START - 1), -1);
  assert.equal(slotOfInstant(series, START + 4 * STEP_MS), -1);
});

test('the period is described in local time', () => {
  assert.equal(describePeriod(sample()), '2025-01-01 00:00 .. 2025-01-01 01:00 local');
});

test('a file that cannot be trusted is rejected', () => {
  const good = serializePriceCsv(sample());

  assert.throws(() => parsePriceCsv(good.replace('price_pln_per_mwh', 'price')), /column header/);
  assert.throws(() => parsePriceCsv(good.replace('16.26', 'szesnaście')), /not a price/);
  assert.throws(() => parsePriceCsv(good.replace('# start-utc: 2024-12-31T23:00:00Z', '')), /start-utc/);
  assert.throws(() => parsePriceCsv(good.replace('# step-minutes: 15', '')), /step-minutes/);
  assert.throws(() => parsePriceCsv(good.replace('# slots: 4', '# slots: 5')), /header says 5 slots/);
});

test('blank lines and trailing newlines do not disturb the values', () => {
  const text = `\n\n${serializePriceCsv(sample())}\n\n`;
  assert.deepEqual(parsePriceCsv(text).values, sample().values);
});

test('the load file is the same codec under its own column, and the two cannot be swapped', () => {
  const series = { ...sample(), values: [14212.66, 14397.89, 14352.36, 14500] };

  const parsed = parseLoadCsv(serializeLoadCsv(series));
  assert.deepEqual(parsed.values, series.values);
  assert.equal(parsed.startUtc, START);
  assert.match(serializeLoadCsv(series), /^# Przesuń Prąd: zapotrzebowanie KSE/);

  // A price file read as load, or the reverse, must fail loudly rather than
  // put PLN/MWh where the scale view expects MW.
  assert.throws(() => parseLoadCsv(serializePriceCsv(series)), /column header/);
  assert.throws(() => parsePriceCsv(serializeLoadCsv(series)), /column header/);
});
