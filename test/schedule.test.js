import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { APPLIANCES, loadWindow, planDay, planFixed } from '../src/lib/schedule.js';
import { slotLabel, windowCost } from '../src/lib/prices.js';

const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));
const NAIVE_TIMES = { washing: '19:00', dishwasher: '20:00', ev: '18:00' };

test('every planned appliance finishes inside its own window', () => {
  const { placements } = planDay(day.prices, APPLIANCES);
  const n = day.prices.length;

  for (const placement of placements) {
    const appliance = APPLIANCES.find((a) => a.id === placement.id);
    assert.ok(appliance, `unknown appliance ${placement.id}`);

    const window = loadWindow(appliance);
    const span = window.cyclic
      ? (window.latestEndSlot - window.earliestSlot + n) % n
      : window.latestEndSlot - window.earliestSlot;
    const offset = (placement.startSlot - window.earliestSlot + n) % n;

    assert.ok(offset + placement.slots <= span, `${placement.id} overruns its deadline`);
  }
});

test('the plan is never more expensive than any feasible fixed time', () => {
  const planned = planDay(day.prices, APPLIANCES);
  const n = day.prices.length;

  // Sweep every quarter-hour start time inside every window and make sure no
  // single choice beats the planned total.
  for (const appliance of APPLIANCES) {
    const window = loadWindow(appliance);
    const plannedCost = planned.placements.find((p) => p.id === appliance.id).cost;
    const span = window.cyclic
      ? (window.latestEndSlot - window.earliestSlot + n) % n
      : window.latestEndSlot - window.earliestSlot;

    for (let offset = 0; offset + window.slots <= span; offset++) {
      const start = (window.earliestSlot + offset) % n;
      const cost = windowCost(day.prices, start, window.slots, window.powerKw, window.cyclic);
      assert.ok(cost >= plannedCost - 1e-9, `${appliance.id} could run at ${slotLabel(start)} for ${cost} < ${plannedCost}`);
    }
  }
});

test('on the bundled evening-peak day, planning beats the usual evening slot', () => {
  const naive = planFixed(day.prices, NAIVE_TIMES, APPLIANCES);
  const planned = planDay(day.prices, APPLIANCES);

  assert.ok(planned.cost < naive.cost, `planned ${planned.cost} should beat naive ${naive.cost}`);
  assert.equal(planned.kwh.toFixed(2), naive.kwh.toFixed(2), 'same energy, cheaper timing');
});

test('the plan moves loads out of the expensive evening, not into it', () => {
  const { placements } = planDay(day.prices, APPLIANCES);
  const eveningPeakSlot = 76; // 19:00
  const peak = day.prices[eveningPeakSlot];

  for (const placement of placements) {
    const average = placement.cost / (placement.kwh || 1);
    assert.ok(average < peak / 1000, `${placement.id} was scheduled at or above the evening peak price`);
  }
});

test('an overnight window wraps past midnight instead of being clamped to one day', () => {
  const ev = APPLIANCES.find((a) => a.id === 'ev');
  const window = loadWindow(ev);
  assert.equal(window.earliestSlot, 68); // 17:00
  assert.equal(window.latestEndSlot, 28); // 07:00 next morning
  assert.equal(window.cyclic, true);
  assert.equal((window.latestEndSlot - window.earliestSlot + 96) % 96, 56, '14 hours are available');
});

test('the car charges overnight inside its window, not at the evening peak', () => {
  const ev = APPLIANCES.find((a) => a.id === 'ev');
  const { placements } = planDay(day.prices, [ev]);
  const placement = placements[0];

  for (let i = 0; i < placement.slots; i++) {
    const slot = (placement.startSlot + i) % 96;
    assert.ok(slot >= 68 || slot < 28, `slot ${slot} (${slotLabel(slot)}) falls outside 17:00-07:00`);
  }
  assert.ok(placement.cost < 20, `an overnight charge should be cheap, got ${placement.cost} PLN`);
});

test('an empty selection plans nothing and costs nothing', () => {
  const result = planDay(day.prices, []);
  assert.deepEqual(result.placements, []);
  assert.equal(result.cost, 0);
  assert.equal(result.kwh, 0);
});
