import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { cheapestWindow, priceStats, slotLabel, slotOfTime, windowCost } from '../src/lib/prices.js';

const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));

test('the bundled day keeps the numbers PSE published', () => {
  assert.equal(day.prices.length, 96);
  const stats = priceStats(day.prices);
  assert.equal(stats.min, 424.21);
  assert.equal(stats.max, 2078.71);
  assert.ok(Math.abs(stats.mean - 989.77) < 0.05, `mean was ${stats.mean}`);
});

test('priceStats reports the slot of the extreme, not just its value', () => {
  // Asymmetric on purpose: the minimum sits late and the maximum early, so a
  // swap of the two indices cannot pass by accident.
  const prices = [10, 50, 70, 3, 40, 90, 20];
  const stats = priceStats(prices);
  assert.deepEqual(stats, { min: 3, max: 90, mean: 283 / 7, minSlot: 3, maxSlot: 5 });
});

test('slot labels and clock times agree', () => {
  assert.equal(slotLabel(0), '00:00');
  assert.equal(slotLabel(52), '13:00');
  assert.equal(slotLabel(55), '13:45');
  assert.equal(slotLabel(92), '23:00');
  assert.equal(slotOfTime('13:30'), 54);
  assert.equal(slotOfTime('00:00'), 0);
});

test('windowCost prices energy, not just slots', () => {
  // 2 kW for one hour at 1000 PLN/MWh = 2 kWh * 1.00 PLN/kWh = 2.00 PLN
  assert.equal(windowCost([1000, 1000, 1000, 1000], 0, 4, 2), 2);
  // half the price, half the power, same four slots -> a quarter of the cost
  assert.equal(windowCost([500, 500, 500, 500], 0, 4, 1), 0.5);
});

test('the chosen window is the cheapest feasible one, checked by brute force', () => {
  const prices = [80, 70, 60, 50, 40, 90, 95, 30, 25, 35, 60, 80];
  const load = { slots: 3, powerKw: 1, earliestSlot: 2, latestEndSlot: 9 };

  const best = cheapestWindow(prices, load);

  let bruteStart = -1;
  let bruteCost = Infinity;
  for (let start = load.earliestSlot; start + load.slots <= load.latestEndSlot; start++) {
    const cost = windowCost(prices, start, load.slots, load.powerKw);
    if (cost < bruteCost) {
      bruteCost = cost;
      bruteStart = start;
    }
  }

  assert.equal(best.startSlot, bruteStart);
  assert.equal(best.cost, bruteCost);
});

test('a window ending exactly at the deadline is allowed, one slot later is not', () => {
  // Only slots 4 and 5 are cheap, so the cheapest run is the one that finishes
  // on the deadline. Dropping the last feasible start would miss it.
  const prices = [99, 99, 99, 99, 1, 1, 99, 99];
  const load = { slots: 2, powerKw: 1, earliestSlot: 0, latestEndSlot: 6 };

  const best = cheapestWindow(prices, load);
  assert.equal(best.startSlot, 4, 'must start at the last slot that still finishes by the deadline');
  assert.equal(best.startSlot + load.slots, load.latestEndSlot);
});

test('a load that cannot fit is rejected instead of silently overrunning', () => {
  const prices = [10, 20, 30, 40];
  assert.throws(() => cheapestWindow(prices, { slots: 4, powerKw: 1, earliestSlot: 1, latestEndSlot: 4 }), /empty scheduling window/);
  assert.throws(() => cheapestWindow(prices, { slots: 0, powerKw: 1, earliestSlot: 0, latestEndSlot: 4 }), /slots must be positive/);
});
