import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { calendarFor } from '../src/lib/calendar.js';
import { dayClock } from '../src/lib/dayclock.js';
import { DEFAULT_ANSWERS, profileFor, profileYear, pvProductionFor } from '../src/lib/profile.js';
import { SLOT_HOURS } from '../src/lib/prices.js';
import {
  ROOF_FREE_KWH,
  billRoofed,
  dayRoofFor,
  describeRoofDay,
  modelSurplusDay,
  roofedPrices,
  withRoofBill,
} from '../src/lib/roofday.js';
import { APPLIANCES, loadShape } from '../src/lib/schedule.js';
import { utcFromLocal } from '../src/lib/warsaw.js';

/**
 * The roof on the day card.
 *
 * The year plan spends a prosumer's surplus; the day card used to plan on the
 * tariff alone. These tests check the three pieces that let it: the model's
 * production for one day (which has to add up to the same annual yield the year
 * model assumes), the price a flexible kilowatt-hour has once the roof covers
 * part of it, and the bill of an arm — where the surplus is shared between the
 * cycles drawing in a quarter-hour instead of being spent twice, which is the
 * one mistake a plausible implementation makes.
 */

const timeline = profileYear();
const WASH = APPLIANCES.find((appliance) => appliance.id === 'washing');
const DISHWASHER = APPLIANCES.find((appliance) => appliance.id === 'dishwasher');
const EV = APPLIANCES.find((appliance) => appliance.id === 'ev');
if (WASH === undefined || DISHWASHER === undefined || EV === undefined) throw new Error('the bundled appliances changed');

const total = (values) => values.reduce((sum, value) => sum + value, 0);
const clockOf = (date) => dayClock(utcFromLocal(date), slotsOn(date));

/** The quarter-hours of a local day, from its own start instant. */
function slotsOn(date) {
  const start = utcFromLocal(date);
  const end = utcFromLocal(new Date(Date.parse(`${date}T00:00:00Z`) + 36 * 3_600_000).toISOString().slice(0, 10));
  return Math.round((end - start) / (15 * 60_000));
}

test('a roof makes the annual yield the year model assumes, and a day of it', () => {
  for (const pvKwp of [1, 6, 10]) {
    let annual = 0;
    for (let month = 1; month <= 12; month++) {
      const date = `2026-${String(month).padStart(2, '0')}-15`;
      const day = total(pvProductionFor({ date, clock: clockOf(date), pvKwp }));
      const days = new Date(Date.UTC(2026, month, 0)).getUTCDate();
      annual += day * days;
    }
    // 1 000 kWh a year from one kWp is `profile.js`'s own assumption; the day
    // card must not invent a second one.
    assert.ok(Math.abs(annual - pvKwp * 1000) < 0.01, `${pvKwp} kWp makes ${annual.toFixed(2)} kWh a year`);
  }

  // No panels, no production — and no exception on a household that has none.
  assert.ok(pvProductionFor({ date: '2026-12-13', clock: clockOf('2026-12-13'), pvKwp: 0 }).every((kwh) => kwh === 0));
});

test('the day is a bell over daylight, and June is not December', () => {
  const june = pvProductionFor({ date: '2026-06-14', clock: clockOf('2026-06-14'), pvKwp: 6 });
  const december = pvProductionFor({ date: '2026-12-13', clock: clockOf('2026-12-13'), pvKwp: 6 });
  const juneClock = clockOf('2026-06-14');
  const decemberClock = clockOf('2026-12-13');

  assert.equal(june.length, 96);
  // 6 kWp in Poland: about five full sun hours in June, half of one in December.
  assert.ok(total(june) > 25 && total(june) < 40, `June makes ${total(june).toFixed(1)} kWh`);
  assert.ok(total(december) > 1.5 && total(december) < 5, `December makes ${total(december).toFixed(1)} kWh`);
  assert.ok(total(june) > 5 * total(december));

  for (const [clock, production] of [
    [juneClock, june],
    [decemberClock, december],
  ]) {
    // Nothing at midnight, and the peak within an hour of noon.
    assert.equal(production[clock.slotAt('00:00')], 0);
    assert.equal(production[clock.slotAt('02:00')], 0);
    const peak = production.indexOf(Math.max(...production));
    const hour = Number(clock.label(peak).slice(0, 2));
    assert.ok(hour >= 11 && hour <= 13, `the peak is at ${clock.label(peak)}`);
  }
});

test('a clock-change day makes the same energy as an ordinary one', () => {
  // The two days a year have 92 and 100 quarter-hours; the missing and repeated
  // hours are dark, so the day's production is the month's ordinary day.
  const ordinary = total(pvProductionFor({ date: '2026-03-15', clock: clockOf('2026-03-15'), pvKwp: 6 }));
  const short = total(pvProductionFor({ date: '2026-03-29', clock: clockOf('2026-03-29'), pvKwp: 6 }));
  const ordinaryOctober = total(pvProductionFor({ date: '2026-10-18', clock: clockOf('2026-10-18'), pvKwp: 6 }));
  const long = total(pvProductionFor({ date: '2026-10-25', clock: clockOf('2026-10-25'), pvKwp: 6 }));

  assert.equal(clockOf('2026-03-29').slots, 92);
  assert.equal(clockOf('2026-10-25').slots, 100);
  assert.ok(Math.abs(short - ordinary) < 1e-9, `${short} against ${ordinary}`);
  assert.ok(Math.abs(long - ordinaryOctober) < 1e-9, `${long} against ${ordinaryOctober}`);
});

test('the model is read at its own resolution: a month and a day type', () => {
  // Three days of one December week, Monday to Wednesday, with a value that rises
  // by one every quarter-hour: the mean of the three at a clock slot is the
  // first day's value plus 96, which no other reading of the series gives.
  const calendar = calendarFor({ startUtc: utcFromLocal('2025-12-01'), stepMinutes: 15, slots: 288 });
  const surplus = Array.from({ length: 288 }, (_, i) => i);

  const shape = modelSurplusDay({ surplus, calendar, month: 12, free: false });
  assert.equal(shape.length, 96);
  for (const slot of [0, 47, 95]) assert.equal(shape[slot], slot + 96);

  // A month and a day type the year does not have are zero, not a guess.
  assert.ok(modelSurplusDay({ surplus, calendar, month: 11, free: false }).every((value) => value === 0));
  assert.ok(modelSurplusDay({ surplus, calendar, month: 12, free: true }).every((value) => value === 0));
});

test('the day roof is the surplus summed, with the window it falls in', () => {
  const productionKwh = new Array(96).fill(0.1);
  const surplusKwh = new Array(96).fill(0);
  surplusKwh[40] = 0.2;
  surplusKwh[41] = 0.3;
  surplusKwh[44] = -0.5; // the model never exports a negative amount; the module must not count one

  const roof = dayRoofFor({ productionKwh, surplusKwh });
  assert.ok(Math.abs(roof.spareKwh - 0.5) < 1e-12);
  assert.ok(Math.abs(roof.producedKwh - 9.6) < 1e-9);
  assert.equal(roof.first, 40);
  assert.equal(roof.last, 41);
  assert.equal(roof.surplusKwh[44], 0);

  const empty = dayRoofFor({ productionKwh: new Array(96).fill(0), surplusKwh: new Array(96).fill(0) });
  assert.equal(empty.first, null);
  assert.equal(empty.spareKwh, 0);

  assert.throws(() => dayRoofFor({ productionKwh: [0, 0], surplusKwh: [0] }), /1 surplus values for 2 production values/);
});

test('the roof prices a flexible kilowatt-hour, and leaves the series alone without one', () => {
  const prices = [1000, 1000, 1000];
  assert.deepEqual(roofedPrices(prices, [ROOF_FREE_KWH, ROOF_FREE_KWH / 2, 0]), [0, 500, 1000]);
  // More than the free allowance is free, not negative.
  assert.deepEqual(roofedPrices(prices, [2, 0, 0]), [0, 1000, 1000]);

  // Nothing to spend: the same array, because `plan-year.js` compares by identity
  // to decide whether the search needs an objective at all.
  assert.equal(roofedPrices(prices, [0, 0, 0]), prices);
});

test('two cycles in one sunny quarter-hour share the surplus instead of spending it twice', () => {
  const prices = new Array(96).fill(1000); // 1 zł/kWh, so the cost is the kilowatt-hours bought
  const surplusKwh = new Array(96).fill(0);
  surplusKwh[0] = 0.5;

  const placements = [
    { id: 'washing', name: 'Pralka', startSlot: 0, slots: 8, kwh: WASH.kwh, peakKw: WASH.peakKw, cost: 0, carbonKg: null },
    { id: 'dishwasher', name: 'Zmywarka', startSlot: 0, slots: 6, kwh: DISHWASHER.kwh, peakKw: DISHWASHER.peakKw, cost: 0, carbonKg: null },
  ];
  const bill = billRoofed({ placements, appliances: APPLIANCES, prices, surplusKwh });

  // Slot 0 draws 0.5 kWh of wash and 0.45 of dishwasher, so the roof's 0.5 kWh
  // covers half of what the two want, and the household buys the rest of the
  // whole arm: 1.9 kWh of cycles less the 0.5 the roof gave.
  const washSlot = loadShape(WASH)[0] * SLOT_HOURS;
  const dishwasherSlot = loadShape(DISHWASHER)[0] * SLOT_HOURS;
  assert.ok(Math.abs(washSlot - 0.5) < 1e-12);
  assert.ok(Math.abs(dishwasherSlot - 0.45) < 1e-12);

  assert.ok(Math.abs(bill.cost - (WASH.kwh + DISHWASHER.kwh - 0.5)) < 1e-9, `the arm costs ${bill.cost}`);
  assert.ok(Math.abs(bill.roofKwh - 0.5) < 1e-12);
  assert.ok(Math.abs(bill.boughtKwh - (WASH.kwh + DISHWASHER.kwh - 0.5)) < 1e-9);

  // The shares are the cycles' own: each pays for what it draws less its part of
  // the roof, and the two add up to the arm.
  const wash = bill.byId.get('washing');
  const dishwasher = bill.byId.get('dishwasher');
  assert.ok(wash !== undefined && dishwasher !== undefined);
  assert.ok(Math.abs(wash.cost + dishwasher.cost - bill.cost) < 1e-12);
  assert.ok(Math.abs(wash.roofKwh + dishwasher.roofKwh - bill.roofKwh) < 1e-12);
  // Proportional to what they draw in the sunny quarter-hour.
  assert.ok(Math.abs(wash.roofKwh / dishwasher.roofKwh - washSlot / dishwasherSlot) < 1e-12);

  // The mistake this test exists for: crediting each cycle with the whole
  // surplus would make the arm cost 0.9 zł instead of 1.4.
  assert.ok(bill.cost > 1.3);
});

test('the roof covers no more than the cycles draw, and nothing outside its window', () => {
  const prices = new Array(96).fill(1000);
  const surplusKwh = new Array(96).fill(0);
  for (let i = 0; i < 8; i++) surplusKwh[i] = 5; // a summer noon against one wash

  const placements = [
    { id: 'washing', name: 'Pralka', startSlot: 0, slots: 8, kwh: WASH.kwh, peakKw: WASH.peakKw, cost: 0, carbonKg: null },
  ];
  const bill = billRoofed({ placements, appliances: APPLIANCES, prices, surplusKwh });
  assert.ok(Math.abs(bill.roofKwh - WASH.kwh) < 1e-12);
  assert.equal(bill.cost, 0);

  // A cycle outside the surplus pays the tariff's price, and a surplus no cycle
  // draws in pays for nothing.
  const evening = billRoofed({
    placements: [{ ...placements[0], startSlot: 60 }],
    appliances: APPLIANCES,
    prices,
    surplusKwh,
  });
  assert.equal(evening.roofKwh, 0);
  assert.ok(Math.abs(evening.cost - WASH.kwh) < 1e-12);
});

test('an arm is billed on what it buys, and a plan that cannot run is left alone', () => {
  const prices = new Array(96).fill(2000);
  const surplusKwh = new Array(96).fill(0);
  for (let i = 40; i < 48; i++) surplusKwh[i] = 0.05;

  const arm = {
    placements: [
      { id: 'washing', name: 'Pralka', startSlot: 40, slots: 8, kwh: WASH.kwh, peakKw: WASH.peakKw, cost: 0.9 * 2, carbonKg: null },
    ],
    cost: 0.9 * 2,
    kwh: WASH.kwh,
    peakKw: WASH.peakKw,
    carbonKg: null,
    feasible: true,
  };
  const billed = withRoofBill(arm, { appliances: APPLIANCES, prices, surplusKwh });
  const bought = WASH.kwh - 8 * 0.05;
  assert.ok(Math.abs(billed.cost - bought * 2) < 1e-9, `the arm pays ${billed.cost}`);
  assert.ok(Math.abs(billed.placements[0].cost - billed.cost) < 1e-12);
  assert.ok(Math.abs(billed.roofKwh - 8 * 0.05) < 1e-12);

  const failed = { placements: [], cost: Infinity, kwh: 0, peakKw: 0, carbonKg: null, feasible: false };
  assert.equal(withRoofBill(failed, { appliances: APPLIANCES, prices, surplusKwh }), failed);
});

test('the card says what the roof gives, or why it gives nothing', () => {
  const clock = clockOf('2026-06-14');
  const productionKwh = pvProductionFor({ date: '2026-06-14', clock, pvKwp: 6 });

  const spare = dayRoofFor({ productionKwh, surplusKwh: productionKwh.map((kwh) => kwh * 0.8) });
  const spareLine = describeRoofDay(spare, clock);
  assert.equal(spareLine.tone, 'calm');
  assert.match(spareLine.text, /^Dach daje \d+,\d\d kWh nadwyżki między \d\d:\d\d a \d\d:\d\d — w tych kwadransach cykl płaci tylko za to, czego dach nie pokryje\.$/);

  const none = dayRoofFor({ productionKwh, surplusKwh: new Array(96).fill(0) });
  const noneLine = describeRoofDay(none, clock);
  assert.equal(noneLine.tone, 'muted');
  assert.match(noneLine.text, /^Dach produkuje \d+,\d\d kWh, ale całe zużywa dom — dziś plan nie ma z tego nic do wydania\.$/);

  assert.equal(describeRoofDay(null, clock), null);
});

test('the page and the year plan read the same surplus for a December day', () => {
  // The day card takes the model's mean day for the plan's month and day type;
  // the year plan takes the model's own slots. For a Sunday in December both are
  // the same series, which is what makes the two cards agree about one house.
  const background = profileFor({ ...DEFAULT_ANSWERS, appliances: [], car: 'none', pvKwp: 6 }, timeline);
  const shape = modelSurplusDay({
    surplus: background.pvSurplusKwh,
    calendar: calendarFor(timeline),
    month: 12,
    free: true,
  });
  const clock = clockOf('2026-12-13');
  const roof = dayRoofFor({
    productionKwh: pvProductionFor({ date: '2026-12-13', clock, pvKwp: 6 }),
    surplusKwh: clock.sample(shape),
  });

  // A December Sunday with 6 kWp: a thin surplus around noon, and a day the plan
  // can spend it in.
  assert.ok(roof.spareKwh > 0.2 && roof.spareKwh < 3, `the spare energy is ${roof.spareKwh}`);
  assert.ok(roof.first !== null && roof.last !== null);
  const firstHour = Number(clock.label(roof.first).slice(0, 2));
  const lastHour = Number(clock.label(roof.last).slice(0, 2));
  assert.ok(firstHour >= 8 && firstHour <= 11, `the surplus starts at ${clock.label(roof.first)}`);
  assert.ok(lastHour >= 12 && lastHour <= 16, `the surplus ends at ${clock.label(roof.last)}`);
  assert.ok(roof.producedKwh > roof.spareKwh);
});
