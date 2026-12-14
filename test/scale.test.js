import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { parseLoadCsv } from '../src/lib/load.js';
import { planYearFor } from '../src/lib/plan-year.js';
import { DEFAULT_ANSWERS, profileYear } from '../src/lib/profile.js';
import { HOUSEHOLDS_IN_POLAND, scaleFor } from '../src/lib/scale.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { utcFromLocal } from '../src/lib/warsaw.js';

/**
 * The scale view's whole claim is a division: a household's shift times a count,
 * over the real national load. So the tests check the division three ways — once
 * on a hand-built day where every number can be worked out on paper, once on the
 * bundled year for the two households `PLAN.md` quotes, and once on the
 * properties that would make the number wrong: energy that appears from nowhere,
 * a count that does not scale, and a "saving" at a slot where nothing was drawn.
 */

const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const load = parseLoadCsv(await readFile(new URL('../src/data/load-2025.csv', import.meta.url), 'utf8'));
const timeline = profileYear();

const HOUSE_WITH_CAR = { ...DEFAULT_ANSWERS, building: 'house', heating: 'heatPump', hotWater: 'heatPump', car: 'ev', pvKwp: 6 };

const flat = planYearFor({ answers: DEFAULT_ANSWERS, prices, timeline });
const house = planYearFor({ answers: HOUSE_WITH_CAR, prices, timeline });

/**
 * One local day where the arithmetic is trivial: the country draws 10 000 MW in
 * every quarter-hour, and a thousand households move 1 kW each out of the
 * 19:00-20:00 hour into the morning.
 */
function synthetic() {
  const startUtc = utcFromLocal('2025-06-01', '00:00');
  const day = { startUtc, stepMinutes: 15, slots: 96, values: new Array(96).fill(10_000) };
  const naive = new Array(96).fill(0);
  const planned = new Array(96).fill(0);
  // 19:00-20:00 is slots 76-79, 06:00-07:00 is slots 24-27; 1 kW for a quarter
  // of an hour is 0.25 kWh.
  for (let slot = 76; slot < 80; slot++) naive[slot] = 0.25;
  for (let slot = 24; slot < 28; slot++) planned[slot] = 0.25;
  const plan = {
    naive: { kwhPerSlot: naive },
    planned: { kwhPerSlot: planned },
  };
  return { plan, load: day, timeline: { startUtc, stepMinutes: 15 } };
}

test('a thousand households moving 1 kW out of the evening is 1 MW, on a day built for the arithmetic', () => {
  const { plan, load: day, timeline: dayTimeline } = synthetic();
  const scale = scaleFor({ plan, load: day, timeline: dayTimeline, households: 1000 });

  assert.equal(scale.relief.mw, 1, 'a thousand households at 1 kW each');
  assert.equal(scale.relief.minutes, 19 * 60, 'the relief lands where the cycles used to run');
  assert.equal(scale.relief.meanLoadMw, 10_000);
  assert.equal(scale.relief.share, 1 / 10_000);

  // 1 kW x 0.25 h x 4 slots x 1 000 households = 1 MWh out of the window, and
  // the same energy is put back in the morning.
  assert.ok(Math.abs(scale.eveningMwh - 1) < 1e-9, `${scale.eveningMwh} MWh`);
  assert.ok(Math.abs(scale.movedMwh - 1) < 1e-9, `${scale.movedMwh} MWh`);
  assert.equal(scale.eveningSlots, 16, '17:00-21:00 is sixteen quarter-hours');

  // The record evening is the same 10 000 MW, and these households draw nothing
  // at 17:00, so the record itself does not move.
  assert.equal(scale.record.mw, 10_000);
  assert.equal(scale.record.minutes, 17 * 60);
  assert.equal(scale.recordReliefMw, 0);
});

test('the count scales the relief and the energy exactly', () => {
  const { plan, load: day, timeline: dayTimeline } = synthetic();
  const one = scaleFor({ plan, load: day, timeline: dayTimeline, households: 1000 });
  const ten = scaleFor({ plan, load: day, timeline: dayTimeline, households: 10_000 });
  assert.ok(Math.abs(ten.relief.mw - 10 * one.relief.mw) < 1e-12);
  assert.ok(Math.abs(ten.eveningMwh - 10 * one.eveningMwh) < 1e-9);
  assert.equal(ten.shareOfPoland, 10_000 / HOUSEHOLDS_IN_POLAND);
});

test('a flat of four moves 344 kWh a year out of the evening, and a hundred thousand of them are 1% of the evening', () => {
  const scale = scaleFor({ plan: flat, load, timeline, households: 100_000 });

  // The wash's heater and the dishwasher's overlap at 20:00: 2 kW and 1,8 kW,
  // which is the biggest the household ever draws at once.
  assert.ok(Math.abs(scale.relief.mw - 202.9) < 1, `relief ${scale.relief.mw} MW`);
  assert.equal(scale.relief.minutes, 20 * 60);
  assert.ok(Math.abs(scale.relief.meanLoadMw - 20_221) < 30, `mean load ${scale.relief.meanLoadMw} MW`);
  assert.ok(Math.abs(scale.relief.share - 0.01) < 0.0005, `share ${scale.relief.share}`);

  // 380 kWh of cycles a year, of which 344 leave the 17:00-21:00 window: what
  // stays is the plan's own evening placements, and this is the size of it.
  const perHousehold = (scale.eveningMwh * 1000) / 100_000;
  assert.ok(Math.abs(perHousehold - 344) < 1, `${perHousehold} kWh per household`);
  assert.ok(perHousehold <= flat.flexibleKwh);
  assert.ok(scale.movedMwh * 1000 / 100_000 <= flat.flexibleKwh, 'no energy appears from nowhere');
});

test('the record evening peaks before these households draw anything, and the view says so', () => {
  const scale = scaleFor({ plan: flat, load, timeline, households: 100_000 });
  assert.ok(Math.abs(scale.record.mw - 25_210.7) < 0.1, `record ${scale.record.mw} MW`);
  assert.equal(scale.record.minutes, 17 * 60);
  assert.equal(scale.recordReliefMw, 0, 'nothing is subtracted from a slot where nothing was drawn');
});

test('the car is the load that moves the scale: 100 000 heat-pump houses take 4,6% off the evening', () => {
  const scale = scaleFor({ plan: house, load, timeline, households: 100_000 });
  assert.ok(scale.relief.mw > 900, `relief ${scale.relief.mw} MW`);
  assert.ok(scale.relief.share > 0.04, `share ${scale.relief.share}`);
  const perHousehold = (scale.eveningMwh * 1000) / 100_000;
  assert.ok(Math.abs(perHousehold - house.flexibleKwh) / house.flexibleKwh < 0.05, 'nearly all 2 540 kWh leave the evening');
  assert.ok(scale.relief.mw > 4 * scaleFor({ plan: flat, load, timeline, households: 100_000 }).relief.mw);
});

test('the scale refuses what it cannot divide', () => {
  const empty = planYearFor({ answers: { ...DEFAULT_ANSWERS, appliances: [], car: 'none' }, prices, timeline });
  assert.throws(() => scaleFor({ plan: empty, load, timeline, households: 1000 }), /do not move any load/);

  assert.throws(() => scaleFor({ plan: flat, load, timeline, households: 0 }), /positive household count/);
  assert.throws(() => scaleFor({ plan: flat, load, timeline, households: Number.NaN }), /positive household count/);

  const shifted = { startUtc: timeline.startUtc + 900_000, values: load.values };
  assert.throws(() => scaleFor({ plan: flat, load: shifted, timeline, households: 1000 }), /does not start on the plan timeline/);
  assert.throws(
    () => scaleFor({ plan: flat, load: { startUtc: timeline.startUtc, values: load.values.slice(0, 96) }, timeline, households: 1000 }),
    /load values for/,
  );
});
