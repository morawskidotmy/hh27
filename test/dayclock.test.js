import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { dayClock } from '../src/lib/dayclock.js';
import { APPLIANCES, NAIVE_TIMES, checkPlan, planDay, planFixed } from '../src/lib/schedule.js';
import { SLOT_MINUTES, slotLabel } from '../src/lib/prices.js';
import { slotsInDay } from '../src/lib/tomorrow.js';
import { localClock, utcFromLocal } from '../src/lib/warsaw.js';

const SLOT_MS = SLOT_MINUTES * 60_000;

/**
 * The clock of a bundled date, built the way the page builds it: from the day's
 * own start instant and its own number of quarter-hours.
 *
 * @param {string} dateKey
 */
function clockOf(dateKey) {
  return dayClock(utcFromLocal(dateKey), slotsInDay(dateKey));
}

/**
 * Prices that are a function of the wall clock, not of the slot index: a cheap
 * window from 12:00 to 14:00 and 900 zł/MWh everywhere else. Two days with
 * different lengths have the same price at the same clock time, so a plan that
 * is a time places the cycles at the same hour on both.
 *
 * @param {{minutes: Uint16Array}} clock
 * @returns {number[]}
 */
function pricesByClock(clock) {
  return Array.from(clock.minutes, (minute) => (minute >= 720 && minute < 840 ? 100 : 900));
}

test('an ordinary day keeps every label the slot arithmetic gives', () => {
  const clock = clockOf('2026-12-13');
  assert.equal(clock.slots, 96);

  for (let slot = 0; slot < clock.slots; slot++) {
    assert.equal(clock.label(slot), slotLabel(slot), `slot ${slot}`);
    assert.equal(clock.minutes[slot], slot * SLOT_MINUTES);
  }

  // The end of the cycle wraps to midnight, which is what the day table prints
  // for a car that finishes charging at 04:30 the next morning.
  assert.equal(clock.label(96), '00:00');
  assert.equal(clock.label(-1), '23:45');
});

test('the spring-forward day is 92 quarter-hours and skips 02:00', () => {
  const clock = clockOf('2026-03-29');
  assert.equal(clock.slots, 92);

  // 00:00-01:45, then the clock jumps to 03:00.
  assert.equal(clock.label(0), '00:00');
  assert.equal(clock.label(7), '01:45');
  assert.equal(clock.label(8), '03:00');
  assert.equal(clock.label(91), '23:45');

  const labels = Array.from({ length: clock.slots }, (_, slot) => clock.label(slot));
  assert.equal(labels.filter((label) => label === '02:00').length, 0, 'the day has no 02:00');
  assert.equal(labels.filter((label) => label === '03:00').length, 1);

  // A time inside the hour the day does not have lands on the next hour that
  // exists, which is the convention `utcFromLocal` already uses.
  assert.equal(clock.slotAt('02:30'), 8);
  assert.equal(clock.label(clock.slotAt('02:30')), '03:00');

  // A window is a time: 06:00 is slot 20 on this day and slot 24 on a normal one.
  assert.equal(clock.slotAt('06:00'), 20);
  assert.equal(clock.slotAt('23:00'), 88);
  assert.equal(clockOf('2026-12-13').slotAt('06:00'), 24);
});

test('the autumn day is 100 quarter-hours and 02:00 happens twice', () => {
  const clock = clockOf('2026-10-25');
  assert.equal(clock.slots, 100);

  assert.equal(clock.label(11), '02:45');
  assert.equal(clock.label(12), '02:00');
  assert.equal(clock.label(15), '02:45');
  assert.equal(clock.label(16), '03:00');
  assert.equal(clock.label(99), '23:45');

  const labels = Array.from({ length: clock.slots }, (_, slot) => clock.label(slot));
  assert.equal(labels.filter((label) => label === '02:00').length, 2);
  // A window that asks for 02:00 gets the first time the clock read it; the
  // second 02:00 is an hour later and only a slot index distinguishes them.
  assert.equal(clock.slotAt('02:00'), 8);
  assert.equal(clock.slotAt('03:00'), 16);
  assert.equal(clock.slotAt('06:00'), 28);
});

test('a mean local day is sampled onto the quarter-hours the day has', () => {
  const meanDay = Array.from({ length: 96 }, (_, i) => i);

  // The ordinary day is the mean day, unchanged.
  assert.deepEqual(clockOf('2026-12-13').sample(meanDay), meanDay);

  // Spring forward: the four values of 02:00-02:45 do not exist and are skipped.
  const spring = clockOf('2026-03-29').sample(meanDay);
  assert.equal(spring.length, 92);
  assert.deepEqual(spring.slice(0, 8), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(spring[8], 12, 'the slot at 03:00 carries 03:00s value');
  assert.equal(spring[91], 95);
  assert.equal(spring.reduce((sum, value) => sum + value, 0), 96 * 95 / 2 - (8 + 9 + 10 + 11));

  // Autumn: 02:00-02:45 is counted twice, once in each offset.
  const autumn = clockOf('2026-10-25').sample(meanDay);
  assert.equal(autumn.length, 100);
  assert.deepEqual(autumn.slice(8, 16), [8, 9, 10, 11, 8, 9, 10, 11]);
  assert.equal(autumn[16], 12);
  assert.equal(autumn.reduce((sum, value) => sum + value, 0), 96 * 95 / 2 + (8 + 9 + 10 + 11));

  assert.throws(() => clockOf('2026-12-13').sample([1, 2, 3]), /not a 96-slot mean day/);
});

test('the plan is a wall-clock time, not a slot index', () => {
  const appliances = APPLIANCES.filter((appliance) => appliance.id !== 'ev');

  for (const date of ['2026-12-13', '2026-03-29', '2026-10-25']) {
    const clock = clockOf(date);
    const prices = pricesByClock(clock);
    const plan = planDay(prices, appliances, { clock });

    // The cheap window is 12:00-14:00 on every one of these days, and the wash
    // and the dishwasher both fit inside it.
    for (const placement of plan.placements) {
      assert.equal(clock.label(placement.startSlot), '12:00', `${date}: ${placement.name}`);
      assert.equal(clock.label(placement.startSlot + placement.slots), placement.id === 'washing' ? '14:00' : '13:30');
    }

    // The household's usual times are clock times too: on the spring-forward day
    // 19:00 is slot 76, not slot 76 labelled 22:00.
    const naive = planFixed(prices, NAIVE_TIMES, appliances, { clock });
    const labels = naive.placements.map((placement) => clock.label(placement.startSlot));
    assert.deepEqual(labels, ['19:00', '20:00'], date);

    // And the checker, which recomputes the window from the appliance, agrees
    // that nothing overran it. Both cycles stand at 12:00, so the peak is the
    // wash's 2 kW heater plus the dishwasher's 1,8 kW.
    const check = checkPlan(plan.placements, appliances, { clock, slots: clock.slots });
    assert.equal(check.deadline, 0, date);
    assert.equal(check.capacity, 0, date);
    assert.ok(Math.abs(check.peakKw - 3.8) < 1e-9, `${date}: peak ${check.peakKw} kW`);
  }
});

test('the bundled day is planned the same with and without its clock', async () => {
  const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));
  const clock = dayClock(day.meta.startUtc, day.prices.length);
  const baseline = Array.from({ length: day.prices.length }, (_, i) => 0.3 + (i % 4) * 0.05);

  // The clock is what makes a published day plannable; on a day of exactly 24
  // hours it must be inert, or the parameter changed the answer it describes.
  for (const appliances of [APPLIANCES, APPLIANCES.filter((appliance) => appliance.id !== 'ev')]) {
    const plain = planDay(day.prices, appliances, { baseline, fuseKw: 11 });
    const timed = planDay(day.prices, appliances, { baseline, fuseKw: 11, clock });
    assert.deepEqual(timed, plain);
  }

  assert.deepEqual(
    planFixed(day.prices, NAIVE_TIMES, APPLIANCES, { baseline, clock }),
    planFixed(day.prices, NAIVE_TIMES, APPLIANCES, { baseline }),
  );
});

test('a clock-change day is a real day of prices, and its slots are its own instants', () => {
  for (const date of ['2026-03-29', '2026-10-25']) {
    const startUtc = utcFromLocal(date);
    const clock = dayClock(startUtc, slotsInDay(date));

    // Every label is the local clock of the instant the slot begins, computed by
    // the readable function instead of by the day's arithmetic.
    for (let slot = 0; slot < clock.slots; slot++) {
      assert.equal(clock.label(slot), localClock(startUtc + slot * SLOT_MS), `${date} slot ${slot}`);
    }

    // The slots tile the day without a gap: the next day starts where this ends.
    const next = utcFromLocal(date, '24:00');
    assert.equal(startUtc + clock.slots * SLOT_MS, next, `${date} ends on the next midnight`);
  }
});
