/**
 * Day planning for flexible household loads.
 *
 * Iteration 1 places each appliance independently in its cheapest feasible
 * window. A shared power cap (the main fuse) is not modelled yet; see PLAN.md.
 */

import { cheapestWindow, slotOfTime, windowCost } from './prices.js';

/**
 * @typedef {object} Appliance
 * @property {string} id       stable key
 * @property {string} name     Polish label shown in the UI
 * @property {number} powerKw  average power draw while running
 * @property {number} hours    run time in hours
 * @property {string} earliest earliest start, "HH:MM"
 * @property {string} latest   latest finish, "HH:MM"
 */

/** @type {Appliance[]} */
export const APPLIANCES = [
  { id: 'washing', name: 'Pralka', powerKw: 2.0, hours: 2, earliest: '06:00', latest: '23:00' },
  { id: 'dishwasher', name: 'Zmywarka', powerKw: 1.8, hours: 1.5, earliest: '06:00', latest: '23:00' },
  { id: 'ev', name: 'Samochód elektryczny', powerKw: 7.4, hours: 4, earliest: '17:00', latest: '07:00' },
];

/**
 * @typedef {object} Placement
 * @property {string} id
 * @property {string} name
 * @property {number} startSlot
 * @property {number} slots
 * @property {number} cost     PLN
 * @property {number} kwh
 */

/**
 * @param {number[]} prices
 * @param {Appliance} appliance
 * @param {number} [slotMinutes]
 * @returns {{slots: number, powerKw: number, earliestSlot: number, latestEndSlot: number, cyclic: boolean}}
 */
export function loadWindow(appliance, slotMinutes = 15) {
  const slots = Math.round((appliance.hours * 60) / slotMinutes);
  const earliestSlot = slotOfTime(appliance.earliest, slotMinutes);
  const latestSlot = slotOfTime(appliance.latest, slotMinutes);
  const daySlots = Math.round((24 * 60) / slotMinutes);

  // A window whose deadline is earlier in the clock than its start wraps past
  // midnight, like an electric car that can charge from 17:00 until 07:00.
  const cyclic = latestSlot <= earliestSlot;

  return { slots, powerKw: appliance.powerKw, earliestSlot, latestEndSlot: latestSlot || daySlots, cyclic };
}

/**
 * Cheapest feasible placement for every appliance.
 *
 * @param {number[]} prices
 * @param {Appliance[]} [appliances]
 * @param {number} [slotMinutes]
 * @returns {{placements: Placement[], cost: number, kwh: number}}
 */
export function planDay(prices, appliances = APPLIANCES, slotMinutes = 15) {
  const placements = [];
  let cost = 0;
  let kwh = 0;

  for (const appliance of appliances) {
    const load = loadWindow(appliance, slotMinutes);
    const best = cheapestWindow(prices, load);
    const energy = load.powerKw * load.slots * (slotMinutes / 60);
    placements.push({
      id: appliance.id,
      name: appliance.name,
      startSlot: best.startSlot,
      slots: load.slots,
      cost: best.cost,
      kwh: energy,
    });
    cost += best.cost;
    kwh += energy;
  }

  return { placements, cost, kwh };
}

/**
 * The same appliances run at a fixed evening time, which is what a household
 * without a plan typically does.
 *
 * @param {number[]} prices
 * @param {Record<string, string>} times appliance id -> "HH:MM"
 * @param {Appliance[]} [appliances]
 * @param {number} [slotMinutes]
 * @returns {{placements: Placement[], cost: number, kwh: number}}
 */
export function planFixed(prices, times, appliances = APPLIANCES, slotMinutes = 15) {
  const placements = [];
  let cost = 0;
  let kwh = 0;

  for (const appliance of appliances) {
    const startSlot = slotOfTime(times[appliance.id] ?? appliance.earliest, slotMinutes);
    const slots = Math.round((appliance.hours * 60) / slotMinutes);
    const energy = appliance.powerKw * slots * (slotMinutes / 60);
    const wraps = startSlot + slots > prices.length;
    const slotCost = windowCost(prices, startSlot, slots, appliance.powerKw, wraps);
    placements.push({
      id: appliance.id,
      name: appliance.name,
      startSlot,
      slots,
      cost: slotCost,
      kwh: energy,
    });
    cost += slotCost;
    kwh += energy;
  }

  return { placements, cost, kwh };
}
