/**
 * The roof on the day card: what the panels give the house, and what that does
 * to the price of a cycle.
 *
 * The year plan has spent a prosumer's surplus since `plan-year.js` learned to
 * net it against the cycles, but the day card planned on the tariff alone — so a
 * G11 household with 6 kWp read *przesuwanie nic nie zmienia* on the very day
 * the year card moved the same wash into the sun. This module is the missing
 * half: the day's own spare energy, the price a flexible kilowatt-hour has once
 * the roof is in play, and the bill of an arm that buys only what the roof does
 * not cover.
 *
 * **Where the spare energy comes from.** Not from a second forecast: a meter of
 * totals cannot tell a roof from a house, and the model's surplus is already the
 * series the year plan spends (`profileFor(...).pvSurplusKwh`, which is
 * production less the background's own draw). The day card takes the model's
 * mean local day for the plan's month and day type, because that is exactly what
 * the year model has for any day of that month: its solar weight depends on the
 * month and the hour only, and its background shape on the month and whether the
 * day is free. With a meter there is no roof to spend, for the reason
 * `backgroundYear` gives: an export is energy already imported.
 *
 * **The price the plan minimises.** A quarter-hour the roof fills costs nothing,
 * so the search sees the tariff's price discounted by the share of the wash's
 * peak quarter-hour (0,5 kWh, 2 kW) that the surplus covers — the same rule and
 * the same constant as `plan-year.js`, which now imports it from here. A quarter
 * with a trickle of sun is cheap rather than free, and a quarter with no surplus
 * keeps its price.
 *
 * **The bill is not that discount.** Two cycles in the same sunny quarter-hour
 * would both be counted free by the search, and the roof covers one. So the
 * money is computed on the placements, slot by slot: the roof covers what the
 * cycles draw there, up to the surplus, and each cycle pays for its share of the
 * rest. The shares add up to the arm's exact cost, which is what lets the why
 * rows under the card add up to the saving above them.
 */

import { kwh } from './format.js';
import { SLOT_HOURS, SLOT_MINUTES } from './prices.js';
import { loadShape } from './schedule.js';

/**
 * The roof's free allowance, in kWh per quarter-hour: 2 kW for fifteen minutes,
 * which is the wash's peak draw. A quarter-hour whose surplus covers this much
 * carries a wash or a dishwasher without buying anything, so it is the scale on
 * which the search's objective discounts a sunny slot.
 */
export const ROOF_FREE_KWH = 0.5;

/** Below this a day's spare energy is float noise, not a window worth naming. */
const SPARE_EPSILON = 0.05;

/**
 * @typedef {object} DayRoof
 * @property {number[]} productionKwh  what the panels make, kWh per slot
 * @property {number[]} surplusKwh     what is left after the house, kWh per slot
 * @property {number} producedKwh      the day's production, kWh
 * @property {number} spareKwh         the day's surplus, kWh
 * @property {number|null} first       first slot with surplus, null when none
 * @property {number|null} last        last slot with surplus
 */

/**
 * The model's spare energy on a day of one month and type, as a 96-slot mean
 * local day.
 *
 * `surplus` is a whole year of `pvSurplusKwh`, and `calendar` its calendar. The
 * model's solar weight depends on the month and the hour, and its background on
 * the month and whether the day is free, so every slot of the same month and day
 * type carries the same surplus — averaging them is not smoothing, it is reading
 * the model at the resolution it was written.
 *
 * @param {object} input
 * @param {ArrayLike<number>} input.surplus  kWh per slot of the year
 * @param {import('./calendar.js').Calendar} input.calendar
 * @param {number} input.month               1-12
 * @param {boolean} input.free               a weekend or a holiday
 * @returns {number[]} 96 values, kWh per quarter-hour of the clock
 */
export function modelSurplusDay({ surplus, calendar, month, free }) {
  const sum = new Array(96).fill(0);
  const count = new Array(96).fill(0);
  for (let i = 0; i < surplus.length; i++) {
    if (calendar.month[i] !== month) continue;
    if ((calendar.free[i] === 1) !== free) continue;
    const slot = calendar.minutes[i] / 15;
    sum[slot] += surplus[i];
    count[slot] += 1;
  }
  return sum.map((value, slot) => (count[slot] === 0 ? 0 : value / count[slot]));
}

/**
 * The day's roof: what the panels produce, what the house does not use, and the
 * window the plan can spend.
 *
 * @param {object} input
 * @param {number[]} input.productionKwh  the day's production, kWh per slot
 * @param {number[]} input.surplusKwh     the day's surplus, kWh per slot
 * @returns {DayRoof}
 */
export function dayRoofFor({ productionKwh, surplusKwh }) {
  if (productionKwh.length !== surplusKwh.length) {
    throw new Error(`${surplusKwh.length} surplus values for ${productionKwh.length} production values`);
  }
  const spare = surplusKwh.map((value) => Math.max(0, value));
  let first = null;
  let last = null;
  let spareKwh = 0;
  for (let i = 0; i < spare.length; i++) {
    if (spare[i] > 0) {
      if (first === null) first = i;
      last = i;
      spareKwh += spare[i];
    }
  }
  return {
    productionKwh,
    surplusKwh: spare,
    producedKwh: productionKwh.reduce((sum, value) => sum + value, 0),
    spareKwh,
    first,
    last,
  };
}

/**
 * The price of a flexible kilowatt-hour once the roof is in play, in PLN/MWh.
 *
 * A quarter-hour the roof fills is not bought, so it costs what the model says an
 * exported kilowatt-hour is worth — nothing. The discount is the share of the
 * wash's peak quarter-hour that the surplus covers, so a summer noon is free, a
 * winter noon with a trickle of sun is cheap, and a quarter-hour with no surplus
 * keeps its price. The series is returned untouched when no slot has a surplus,
 * so the callers that compare it by identity (`plan-year.js`) keep working.
 *
 * @param {number[]} prices
 * @param {ArrayLike<number>} surplusKwh
 * @returns {number[]}
 */
export function roofedPrices(prices, surplusKwh) {
  let moved = false;
  const out = prices.map((price, i) => {
    const free = surplusKwh[i] ?? 0;
    if (!(free > 0)) return price;
    moved = true;
    return price * Math.max(0, 1 - free / ROOF_FREE_KWH);
  });
  return moved ? out : prices;
}

/**
 * What an arm of cycles costs once the roof has paid for what it covers.
 *
 * Each quarter-hour's surplus is shared by the cycles drawing in it, in
 * proportion to what each draws, so the shares add up to `max(0, draw − surplus)`
 * and the arm's cost is the energy actually bought — no more and no less. That is
 * the difference from the search's discount, which credits each cycle with the
 * whole surplus and is only an objective.
 *
 * @param {object} input
 * @param {import('./schedule.js').Placement[]} input.placements
 * @param {import('./schedule.js').Appliance[]} input.appliances
 * @param {number[]} input.prices       PLN/MWh, the tariff's own price per slot
 * @param {ArrayLike<number>} input.surplusKwh
 * @param {number} [input.slotMinutes]
 * @returns {{cost: number, boughtKwh: number, roofKwh: number, byId: Map<string, {cost: number, boughtKwh: number, roofKwh: number}>}}
 */
export function billRoofed({ placements, appliances, prices, surplusKwh, slotMinutes = SLOT_MINUTES }) {
  const n = prices.length;
  if (surplusKwh.length !== n) throw new Error(`${surplusKwh.length} surplus values for ${n} slots`);

  /** The cycles' energy in each slot, and who draws it there. */
  const drawing = Array.from({ length: n }, () => /** @type {{id: string, kwh: number}[]} */ ([]));
  for (const placement of placements) {
    const appliance = appliances.find((candidate) => candidate.id === placement.id);
    if (appliance === undefined) throw new Error(`unknown appliance ${placement.id}`);
    const shape = loadShape(appliance, slotMinutes);
    for (let j = 0; j < shape.length; j++) {
      const kwh = shape[j] * SLOT_HOURS;
      if (kwh > 0) drawing[(placement.startSlot + j) % n].push({ id: placement.id, kwh });
    }
  }

  const byId = new Map(placements.map((placement) => [placement.id, { cost: 0, boughtKwh: 0, roofKwh: 0 }]));
  let cost = 0;
  let boughtKwh = 0;
  let roofKwh = 0;
  for (let i = 0; i < n; i++) {
    const list = drawing[i];
    if (list.length === 0) continue;
    let draw = 0;
    for (const entry of list) draw += entry.kwh;
    const covered = Math.min(Math.max(0, surplusKwh[i]), draw);
    const price = prices[i] / 1000;
    for (const entry of list) {
      const share = (entry.kwh / draw) * covered;
      const bought = entry.kwh - share;
      const row = /** @type {{cost: number, boughtKwh: number, roofKwh: number}} */ (byId.get(entry.id));
      row.cost += bought * price;
      row.boughtKwh += bought;
      row.roofKwh += share;
      cost += bought * price;
      boughtKwh += bought;
      roofKwh += share;
    }
  }

  return { cost, boughtKwh, roofKwh, byId };
}

/**
 * The same arm with its money computed on the energy the roof leaves to buy:
 * the total cost, each placement's share, and the kilowatt-hours covered.
 *
 * An infeasible plan has no placements to bill and keeps the cost the search
 * reported, so a caller that checks `feasible` still sees the failure.
 *
 * @param {{placements: import('./schedule.js').Placement[], cost: number, feasible?: boolean}} arm
 * @param {object} options
 * @param {import('./schedule.js').Appliance[]} options.appliances
 * @param {number[]} options.prices
 * @param {ArrayLike<number>} options.surplusKwh
 * @param {number} [options.slotMinutes]
 * @returns {typeof arm & {roofKwh?: number, boughtKwh?: number}}
 */
export function withRoofBill(arm, { appliances, prices, surplusKwh, slotMinutes = SLOT_MINUTES }) {
  if (arm.feasible === false || arm.placements.length === 0) return arm;
  const bill = billRoofed({ placements: arm.placements, appliances, prices, surplusKwh, slotMinutes });
  return {
    ...arm,
    cost: bill.cost,
    boughtKwh: bill.boughtKwh,
    roofKwh: bill.roofKwh,
    placements: arm.placements.map((placement) => {
      const row = bill.byId.get(placement.id);
      return row === undefined ? placement : { ...placement, cost: row.cost, roofKwh: row.roofKwh };
    }),
  };
}

/**
 * The line the day card prints about the roof, or null for a household without
 * panels. It says what the roof gives and when, because that is the fact the
 * plan's hours follow; on a day the house uses every kilowatt-hour it says so
 * instead of leaving the card silent about the panels the year report counts.
 *
 * @param {DayRoof|null} roof
 * @param {{label: (slot: number) => string}} clock
 * @returns {{text: string, tone: 'calm'|'muted'}|null}
 */
export function describeRoofDay(roof, clock) {
  if (roof === null || roof.producedKwh <= SPARE_EPSILON) return null;
  if (roof.spareKwh > SPARE_EPSILON && roof.first !== null && roof.last !== null) {
    return {
      tone: 'calm',
      text:
        `Dach daje ${kwh(roof.spareKwh)} nadwyżki między ${clock.label(roof.first)} a ${clock.label(roof.last + 1)} ` +
        '— w tych kwadransach cykl płaci tylko za to, czego dach nie pokryje.',
    };
  }
  return {
    tone: 'muted',
    text: `Dach produkuje ${kwh(roof.producedKwh)}, ale całe zużywa dom — dziś plan nie ma z tego nic do wydania.`,
  };
}
