import test from 'node:test';
import assert from 'node:assert/strict';

import { calendarAt, calendarFor } from '../src/lib/calendar.js';
import { isNonWorkingDay } from '../src/lib/holidays.js';
import { profileYear } from '../src/lib/profile.js';
import { localClock, localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

/**
 * The calendar is the floor every bill stands on: a wrong month puts a slot in
 * the wrong seasonal zone, a wrong `free` moves a Sunday into a weekday price.
 * These tests compare it to the slow, readable functions it replaces, slot by
 * slot, so the optimisation cannot quietly change a bill.
 */

const YEAR = profileYear();

/** The same facts, computed the long way, from `warsaw.js` and `holidays.js`. */
function slowMoment(utcMs) {
  const dateKey = localDateKey(utcMs);
  const clock = localClock(utcMs);
  return {
    year: Number(dateKey.slice(0, 4)),
    month: Number(dateKey.slice(5, 7)),
    day: Number(dateKey.slice(8, 10)),
    minutes: Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5)),
    free: isNonWorkingDay(dateKey),
  };
}

test('the calendar agrees with the readable date functions on every slot of the year', () => {
  const calendar = calendarFor(YEAR);
  assert.equal(calendar.slots, 365 * 96);

  for (let i = 0; i < calendar.slots; i++) {
    const utcMs = YEAR.startUtc + i * YEAR.stepMinutes * 60_000;
    const slow = slowMoment(utcMs);
    if (
      calendar.month[i] !== slow.month ||
      calendar.day[i] !== slow.day ||
      calendar.minutes[i] !== slow.minutes ||
      calendar.free[i] !== (slow.free ? 1 : 0)
    ) {
      assert.fail(
        `slot ${i} (${localDateKey(utcMs)} ${localClock(utcMs)}): ` +
          `calendar ${calendar.month[i]}/${calendar.day[i]}/${calendar.minutes[i]}/${calendar.free[i]} ` +
          `against ${slow.month}/${slow.day}/${slow.minutes}/${slow.free}`,
      );
    }
  }
});

test('the calendar marks Saturdays, Sundays and holidays, and nothing else', () => {
  const calendar = calendarFor(YEAR);
  const freeDays = new Set();
  const workingDays = new Set();

  for (let i = 0; i < calendar.slots; i++) {
    const dateKey = localDateKey(YEAR.startUtc + i * YEAR.stepMinutes * 60_000);
    if (calendar.free[i] === 1) freeDays.add(dateKey);
    else workingDays.add(dateKey);
  }

  // 52 Saturdays and 52 Sundays, plus the ten statutory days that fall on a
  // weekday in 2025: 1 Jan (Wed), 6 Jan (Mon), 21 Apr (Mon), 1 May (Thu),
  // 19 Jun (Thu), 15 Aug (Fri), 11 Nov (Tue), 24 Dec (Wed), 25 Dec (Thu) and
  // 26 Dec (Fri). 3 May, 1 Nov, Easter Sunday and Whitsun are already weekends.
  assert.equal(freeDays.size, 52 + 52 + 10, `free days: ${[...freeDays].sort().join(' ')}`);
  for (const holiday of ['2025-01-01', '2025-04-21', '2025-06-19', '2025-11-11', '2025-12-24']) {
    assert.ok(freeDays.has(holiday), `${holiday} is a statutory holiday`);
  }
  for (const working of ['2025-01-02', '2025-04-22', '2025-06-20', '2025-12-23', '2025-12-31']) {
    assert.ok(workingDays.has(working), `${working} is a working day`);
  }
});

test('the weekday is the one the calendar prints, including at the clock changes', () => {
  // 0 = Sunday. 2025-03-30 was the Sunday the clock jumped, 2025-10-26 the one
  // it fell back; both are 92- and 100-slot days on the UTC timeline.
  const cases = [
    ['2025-01-01', 3],
    ['2025-03-30', 0],
    ['2025-10-26', 0],
    ['2025-12-25', 4],
  ];

  for (const [dateKey, weekday] of cases) {
    assert.equal(calendarAt(utcFromLocal(dateKey, '12:00')).weekday, weekday, dateKey);
  }

  const calendar = calendarFor(YEAR);
  const first = calendarAt(YEAR.startUtc);
  assert.equal(calendar.weekday[0], first.weekday);
  assert.equal(calendar.month[0], 1);
  assert.equal(calendar.minutes[0], 0, 'the year starts at local midnight');
});

test('the calendar of a shorter timeline is a prefix of the year', () => {
  const day = { startUtc: utcFromLocal('2025-06-30'), stepMinutes: 15, slots: 96 };
  const year = calendarFor(YEAR);
  const short = calendarFor(day);

  assert.equal(short.slots, 96);
  const offset = Math.round((day.startUtc - YEAR.startUtc) / (15 * 60_000));
  for (let i = 0; i < 96; i++) {
    assert.equal(short.month[i], year.month[offset + i], `month of slot ${i}`);
    assert.equal(short.minutes[i], year.minutes[offset + i], `minutes of slot ${i}`);
    assert.equal(short.free[i], year.free[offset + i], `free flag of slot ${i}`);
  }
});
