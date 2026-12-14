import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  APPLIANCES,
  NAIVE_TIMES,
  checkPlan,
  connectionKw,
  loadShape,
  loadWindow,
  loadsFor,
  planDay,
  planFixed,
  schedule,
} from '../src/lib/schedule.js';
import { slotLabel } from '../src/lib/prices.js';

const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));
const prices = day.prices;
const n = prices.length;

/** Every feasible start of a load, for the brute-force check below. */
function startsOf(load) {
  const span = load.cyclic ? (load.last - load.first + n) % n : load.last - load.first;
  const out = [];
  for (let offset = 0; offset + load.shape.length <= span; offset++) {
    out.push(load.cyclic ? (load.first + offset) % n : load.first + offset);
  }
  return out;
}

/**
 * The cheapest combination of starts, by trying all of them with no bound and no
 * ordering. Deliberately the dumbest search in the repository: it shares no code
 * with the scheduler, so agreeing with it means something.
 */
function bruteForce(loads, fuseKw, baseline = null) {
  const starts = loads.map(startsOf);
  const usage = new Array(n).fill(0);
  if (baseline !== null) for (let i = 0; i < n; i++) usage[i] = baseline[i];
  let best = Infinity;

  const walk = (k, cost) => {
    if (k === loads.length) {
      if (cost < best) best = cost;
      return;
    }
    const shape = loads[k].shape;
    for (const start of starts[k]) {
      let fits = true;
      for (let j = 0; j < shape.length && fits; j++) fits = usage[(start + j) % n] + shape[j] <= fuseKw + 1e-9;
      if (!fits) continue;

      let step = 0;
      for (let j = 0; j < shape.length; j++) {
        usage[(start + j) % n] += shape[j];
        step += shape[j] * 0.25 * (prices[(start + j) % n] / 1000);
      }
      walk(k + 1, cost + step);
      for (let j = 0; j < shape.length; j++) usage[(start + j) % n] -= shape[j];
    }
  };

  walk(0, 0);
  return best;
}

test('a cycle carries exactly the energy its appliance states', () => {
  for (const appliance of APPLIANCES) {
    const shape = loadShape(appliance);
    const kwh = shape.reduce((sum, power) => sum + power * 0.25, 0);
    assert.ok(Math.abs(kwh - appliance.kwh) < 1e-9, `${appliance.id}: ${kwh} kWh, not ${appliance.kwh}`);
    // The peak is the stated power, or the whole cycle when the cycle is short.
    assert.ok(Math.max(...shape) <= appliance.peakKw + 1e-9, `${appliance.id} draws more than its stated peak`);
    assert.ok(Math.abs(shape[0] - Math.max(...shape)) < 1e-9, `${appliance.id} does not start with its peak`);
  }
});

test('every planned appliance finishes inside its own window', () => {
  const { placements } = planDay(prices, APPLIANCES);
  const check = checkPlan(placements, APPLIANCES, { slots: n });
  assert.equal(check.deadline, 0, 'a placement overran its deadline');
});

test('the plan is the cheapest feasible combination, not just a good one', () => {
  const loads = loadsFor(APPLIANCES);
  for (const fuseKw of [Infinity, 9, 5.75, 4.2]) {
    const planned = schedule({ prices, loads, fuseKw });
    const brute = bruteForce(loads, fuseKw);
    if (brute === Infinity) {
      assert.equal(planned.feasible, false, `the plan found a placement under ${fuseKw} kW that does not exist`);
      continue;
    }
    assert.equal(planned.feasible, true);
    assert.ok(Math.abs(planned.cost - brute) < 1e-9, `under ${fuseKw} kW: planned ${planned.cost} against ${brute}`);
  }
});

test('on the bundled evening-peak day, planning beats the usual evening slot', () => {
  const naive = planFixed(prices, NAIVE_TIMES, APPLIANCES);
  const planned = planDay(prices, APPLIANCES);

  assert.ok(planned.cost < naive.cost, `planned ${planned.cost} should beat naive ${naive.cost}`);
  assert.ok(Math.abs(planned.kwh - naive.kwh) < 1e-9, 'same energy, cheaper timing');
});

test('the plan moves loads out of the expensive evening, not into it', () => {
  const { placements } = planDay(prices, APPLIANCES);
  const eveningPeakSlot = 76; // 19:00
  const peak = prices[eveningPeakSlot];

  for (const placement of placements) {
    const average = placement.cost / (placement.kwh || 1);
    assert.ok(average < peak / 1000, `${placement.id} was scheduled at or above the evening peak price`);
  }
});

test('an overnight window wraps past midnight instead of being clamped to one day', () => {
  const ev = APPLIANCES.find((appliance) => appliance.id === 'ev');
  const window = loadWindow(ev);
  assert.equal(window.earliestSlot, 68); // 17:00
  assert.equal(window.latestEndSlot, 28); // 07:00 next morning
  assert.equal(window.cyclic, true);
  assert.equal((window.latestEndSlot - window.earliestSlot + n) % n, 56, '14 hours are available');
});

test('the car charges overnight inside its window, not at the evening peak', () => {
  const ev = APPLIANCES.find((appliance) => appliance.id === 'ev');
  const { placements } = planDay(prices, [ev]);
  const placement = placements[0];

  for (let i = 0; i < placement.slots; i++) {
    const slot = (placement.startSlot + i) % n;
    assert.ok(slot >= 68 || slot < 28, `slot ${slot} (${slotLabel(slot)}) falls outside 17:00-07:00`);
  }
  assert.ok(placement.cost < 12, `an overnight charge should be cheap, got ${placement.cost} PLN`);
});

test('a fuse tighter than the two appliances together keeps them apart', () => {
  const wash = APPLIANCES.find((appliance) => appliance.id === 'washing');
  const dishwasher = APPLIANCES.find((appliance) => appliance.id === 'dishwasher');
  // Each appliance's peak alone fits; both at once do not.
  const fuseKw = 2.4;
  const { placements, feasible } = planDay(prices, [wash, dishwasher], { fuseKw });
  assert.equal(feasible, true, 'both loads can run, just not together');

  const usage = new Array(n).fill(0);
  for (const placement of placements) {
    const appliance = [wash, dishwasher].find((candidate) => candidate.id === placement.id);
    const shape = loadShape(appliance);
    for (let j = 0; j < shape.length; j++) usage[(placement.startSlot + j) % n] += shape[j];
  }
  assert.ok(Math.max(...usage) <= fuseKw + 1e-9, `peak ${Math.max(...usage)} exceeds the fuse`);
  assert.equal(checkPlan(placements, [wash, dishwasher], { fuseKw, slots: n }).capacity, 0);

  // They cannot both be in their cheapest quarter-hour: the cheaper of the two
  // starts moves, and the plan is still cheaper than any shared start.
  const apart = placements[0].startSlot !== placements[1].startSlot;
  assert.ok(apart || placements[0].slots === 0, 'two 2 kW loads cannot share a 2.4 kW fuse');
});

test('the household background counts against the fuse', () => {
  const wash = APPLIANCES.find((appliance) => appliance.id === 'washing');
  // The morning is the cheapest window of the bundled day, and the house is
  // already drawing 4.6 kW there: 4.6 + 2.0 does not fit a 5.75 kW fuse.
  const baseline = new Array(n).fill(0);
  for (let i = 24; i < 40; i++) baseline[i] = 4.6;
  const { placements, feasible } = planDay(prices, [wash], { fuseKw: 5.75, baseline });

  assert.equal(feasible, true);
  assert.ok(placements[0].startSlot >= 40, `the wash starts at ${slotLabel(placements[0].startSlot)}, inside the crowded morning`);
  const check = checkPlan(placements, [wash], { baseline, fuseKw: 5.75, slots: n });
  assert.equal(check.capacity, 0);
  assert.ok(check.peakKw <= 5.75 + 1e-9, `peak ${check.peakKw}`);
});

test('a fuse no placement can fit says so instead of breaking it', () => {
  const wash = APPLIANCES.find((appliance) => appliance.id === 'washing');
  const result = planDay(prices, [wash], { fuseKw: 1.5 });
  assert.equal(result.feasible, false);
  assert.deepEqual(result.placements, []);
});

test('the usual evening can exceed the fuse, which is what the plan is for', () => {
  // On the bundled day the car is charging at 18:00 while the wash and the
  // dishwasher are still running, which peaks at 9.23 kW.
  const loads = APPLIANCES;
  const naive = planFixed(prices, NAIVE_TIMES, loads);
  assert.ok(naive.peakKw > 9, `the usual evening peaks at ${naive.peakKw} kW`);
  assert.ok(checkPlan(naive.placements, loads, { fuseKw: 9, slots: n }).capacity > 0);

  const planned = planDay(prices, loads, { fuseKw: 9 });
  assert.equal(planned.feasible, true);
  assert.ok(planned.cost > planDay(prices, loads).cost, 'a smaller fuse costs something');
  assert.equal(checkPlan(planned.placements, APPLIANCES, { fuseKw: 9, slots: n }).capacity, 0);
});

test('an empty selection plans nothing and costs nothing', () => {
  const result = planDay(prices, []);
  assert.deepEqual(result.placements, []);
  assert.equal(result.cost, 0);
  assert.equal(result.kwh, 0);
});

test('the connection comes from the answers, and a car is why a flat upgrades', () => {
  assert.equal(connectionKw({ building: 'flat', car: 'none' }), 5.75);
  assert.equal(connectionKw({ building: 'house', car: 'none' }), 11);
  assert.equal(connectionKw({ building: 'flat', car: 'ev' }), 11);
  assert.equal(connectionKw({ building: 'house', car: 'plugin' }), 11);
});
