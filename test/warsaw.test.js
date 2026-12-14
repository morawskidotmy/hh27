import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays,
  localClock,
  localDateKey,
  utcFromLocal,
  warsawOffsetMinutes,
} from '../src/lib/warsaw.js';

const at = (iso) => Date.parse(iso);

test('the offset is +1h in winter and +2h in summer', () => {
  assert.equal(warsawOffsetMinutes(at('2025-01-15T12:00:00Z')), 60);
  assert.equal(warsawOffsetMinutes(at('2025-07-15T12:00:00Z')), 120);
});

test('the transitions sit at 01:00 UTC on the last Sunday', () => {
  // 2025: the last Sunday of March is the 30th, of October the 26th.
  assert.equal(warsawOffsetMinutes(at('2025-03-30T00:59:59Z')), 60);
  assert.equal(warsawOffsetMinutes(at('2025-03-30T01:00:00Z')), 120);
  assert.equal(warsawOffsetMinutes(at('2025-10-26T00:59:59Z')), 120);
  assert.equal(warsawOffsetMinutes(at('2025-10-26T01:00:00Z')), 60);

  // 2024 is the case that catches an off-by-one: 31 March is itself a Sunday,
  // so the last Sunday is the last day of the month.
  assert.equal(warsawOffsetMinutes(at('2024-03-31T00:59:59Z')), 60);
  assert.equal(warsawOffsetMinutes(at('2024-03-31T01:00:00Z')), 120);
  assert.equal(warsawOffsetMinutes(at('2024-10-27T00:59:59Z')), 120);
  assert.equal(warsawOffsetMinutes(at('2024-10-27T01:00:00Z')), 60);

  // 2026, so the rule is not accidentally right for one year only.
  assert.equal(warsawOffsetMinutes(at('2026-03-29T00:59:59Z')), 60);
  assert.equal(warsawOffsetMinutes(at('2026-03-29T01:00:00Z')), 120);
});

test('the wall clock repeats the 02:00 hour when summer time ends', () => {
  assert.equal(localClock(at('2025-10-26T00:45:00Z')), '02:45');
  assert.equal(localClock(at('2025-10-26T01:00:00Z')), '02:00');
  assert.equal(localClock(at('2025-10-26T01:15:00Z')), '02:15');
});

test('the wall clock jumps from 02:00 to 03:00 when summer time starts', () => {
  assert.equal(localClock(at('2025-03-30T00:45:00Z')), '01:45');
  assert.equal(localClock(at('2025-03-30T01:00:00Z')), '03:00');
});

test('a local date is the date the household sees, not the UTC one', () => {
  // 23:30 UTC on 31 December is already New Year in Warsaw.
  assert.equal(localDateKey(at('2024-12-31T23:30:00Z')), '2025-01-01');
  assert.equal(localDateKey(at('2025-07-01T21:59:00Z')), '2025-07-01');
  assert.equal(localDateKey(at('2025-07-01T22:00:00Z')), '2025-07-02');
});

test('local midnight maps to the right instant in both seasons', () => {
  assert.equal(utcFromLocal('2025-01-01', '00:00'), at('2024-12-31T23:00:00Z'));
  assert.equal(utcFromLocal('2025-07-01', '00:00'), at('2025-06-30T22:00:00Z'));
  assert.equal(utcFromLocal('2025-10-26', '00:00'), at('2025-10-25T22:00:00Z'));
  assert.equal(utcFromLocal('2025-10-27', '00:00'), at('2025-10-26T23:00:00Z'));
});

test('a clock time that summer time skips resolves forward, not backwards', () => {
  // 02:30 does not exist on 2025-03-30; it must not land on 01:30.
  const instant = utcFromLocal('2025-03-30', '02:30');
  assert.equal(localClock(instant), '03:30');
});

test('a local year is 35 040 quarter-hours whatever the clock does', () => {
  const slots = (utcFromLocal('2026-01-01', '00:00') - utcFromLocal('2025-01-01', '00:00')) / 900_000;
  assert.equal(slots, 35_040);

  // A leap year has one day more, so four more quarter-hours.
  const leap = (utcFromLocal('2025-01-01', '00:00') - utcFromLocal('2024-01-01', '00:00')) / 900_000;
  assert.equal(leap, 35_136);
});

test('addDays walks the calendar, including the days the clock changes', () => {
  assert.equal(addDays('2025-03-29', 1), '2025-03-30');
  assert.equal(addDays('2025-10-25', 1), '2025-10-26');
  assert.equal(addDays('2025-12-31', 1), '2026-01-01');
  assert.equal(addDays('2025-01-01', -1), '2024-12-31');
});
