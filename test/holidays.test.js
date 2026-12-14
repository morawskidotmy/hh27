import test from 'node:test';
import assert from 'node:assert/strict';

import {
  easterSunday,
  isNonWorkingDay,
  isStatutoryHoliday,
  statutoryHolidays,
} from '../src/lib/holidays.js';

test('Easter Sunday matches four published dates', () => {
  // The movable feasts all hang off this date, so it is checked against years
  // whose Easter is well known and far apart.
  assert.equal(easterSunday(2024), '2024-03-31');
  assert.equal(easterSunday(2025), '2025-04-20');
  assert.equal(easterSunday(2026), '2026-04-05');
  assert.equal(easterSunday(2027), '2027-03-28');
});

test('the movable feasts land 49 and 60 days after Easter', () => {
  const days = statutoryHolidays(2025);
  assert.ok(days.has('2025-06-08'), 'Zielone Świątki 2025 is 8 June');
  assert.ok(days.has('2025-06-19'), 'Boże Ciało 2025 is 19 June');
});

test('Christmas Eve is a holiday from 2025 and not before', () => {
  assert.ok(statutoryHolidays(2025).has('2025-12-24'));
  assert.ok(statutoryHolidays(2026).has('2026-12-24'));
  assert.ok(!statutoryHolidays(2024).has('2024-12-24'));
});

test('a year has the right number of statutory holidays', () => {
  // Thirteen fixed or Easter-derived days, plus Wigilia from 2025. Easter
  // Sunday and Pentecost fall on a Sunday and change no billing zone, but they
  // are statutory non-working days all the same.
  assert.equal(statutoryHolidays(2024).size, 13);
  assert.equal(statutoryHolidays(2025).size, 14);
  assert.equal(statutoryHolidays(2026).size, 14);
});

test('a weekend, a holiday and a working day are told apart', () => {
  assert.equal(isNonWorkingDay('2025-07-19'), true, 'Saturday');
  assert.equal(isNonWorkingDay('2025-07-20'), true, 'Sunday');
  assert.equal(isNonWorkingDay('2025-11-11'), true, 'Independence Day, a Tuesday');
  assert.equal(isNonWorkingDay('2025-07-15'), false, 'a plain Tuesday');
  assert.equal(isNonWorkingDay('2025-12-24'), true, 'Christmas Eve 2025, a Wednesday');
  assert.equal(isStatutoryHoliday('2025-07-15'), false);
});

test('the holiday set is cached but still correct across years', () => {
  // Two calls for the same year must not hand back a mutated or stale set.
  const first = statutoryHolidays(2025);
  const second = statutoryHolidays(2025);
  assert.equal(first, second);
  assert.equal(statutoryHolidays(2026).has('2026-05-03'), true);
  assert.equal(statutoryHolidays(2026).has('2025-05-03'), false);
});
