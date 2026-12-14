/**
 * What a year of planning is worth.
 *
 * The report prices a household's year at unchanged habits and says what each
 * tariff would cost. This module answers the next question: if the household
 * keeps its tariff and moves the wash, the dishwasher and the car, how much does
 * that save — and does it close the gap the dynamic contract opens?
 *
 * The two arms are the same household and the same energy, placed differently:
 *
 * - **naive** — each cycle at the time the household actually uses it (19:00,
 *   20:00, 18:00), which is what `profile.js` builds the year from.
 * - **planned** — each cycle where `schedule.js` puts it, given the household's
 *   own fuse and the background the rest of the house draws in that slot.
 *
 * Both arms are then billed by the same engine, so the difference is the timing
 * and nothing else. The energy of the cycles comes from the same budgets the
 * profile uses — a wash is `55 kWh × people` a year at 0.9 kWh a cycle — so the
 * plan covers exactly the flexible energy the report already prices, and a
 * household of four moving everything it can is moving 380 kWh, not a made-up
 * load.
 *
 * The schedule is solved one day at a time, in order. Each day is exact given
 * what the previous nights placed; the car's window crosses midnight, so its
 * charge is visible to the next morning's solve. A year of 365 days takes about
 * twenty milliseconds, which is why the page can afford to compute it.
 */

import { calendarFor } from './calendar.js';
import { SLOT_HOURS } from './prices.js';
import { profileFor, normalizeAnswers } from './profile.js';
import { APPLIANCES, NAIVE_TIMES, connectionKw, loadShape, schedule } from './schedule.js';
import { billFor, zonesFor } from './tariff.js';

/** Annual energy of the flexible components, from `profile.js`'s budgets. */
const BUDGET = {
  /** One wash a week per person at 0.9 kWh. */
  washingPerPerson: 55,
  /** 0.8 dishwasher cycles a week per person at 1 kWh. */
  dishwasherPerPerson: 40,
  /** 12 000 km at 18 kWh/100 km. */
  evKwh: 2160,
};

/** The energy of one cycle of each appliance, as `APPLIANCES` states it. */
const CYCLE_KWH = new Map(APPLIANCES.map((appliance) => [appliance.id, appliance.kwh]));

/**
 * The flexible loads a household's answers imply: which cycles, how many a year,
 * and how much energy they carry.
 *
 * @param {import('./profile.js').Answers} answers
 * @returns {{id: string, cycles: number, kwh: number}[]}
 */
export function flexibleLoads(answers) {
  /** @type {{id: string, cycles: number, kwh: number}[]} */
  const loads = [];
  const add = (id, annualKwh) => {
    const perCycle = CYCLE_KWH.get(id);
    if (perCycle === undefined || annualKwh <= 0) return;
    loads.push({ id, cycles: Math.round(annualKwh / perCycle), kwh: annualKwh });
  };

  if (answers.appliances.includes('washing')) add('washing', answers.people * BUDGET.washingPerPerson);
  if (answers.appliances.includes('dishwasher')) add('dishwasher', answers.people * BUDGET.dishwasherPerPerson);
  // A plug-in hybrid charges too, but its pack is smaller and the plan does not
  // model it yet; the report says which loads the plan covers.
  if (answers.car === 'ev') add('ev', BUDGET.evKwh);

  return loads;
}

/**
 * @typedef {object} YearArm
 * @property {number[]} kwhPerSlot      energy the flexible loads put in each slot
 * @property {number} kwh               the year's flexible energy
 * @property {number} cost              PLN of that energy at the exchange price, no network or tax
 * @property {number|null} carbonKg     kg CO2eq the year's cycles emit, null without a carbon series
 * @property {number} peakKw            the highest the connection reaches
 * @property {number} capacityViolations slots above the fuse
 * @property {number} deadlineViolations cycles that overrun their window
 * @property {{id: string, day: number, startSlot: number, slots: number, cost: number, carbonKg: number|null}[]} placements
 */

/**
 * @typedef {object} PlanYear
 * @property {import('./profile.js').Answers} answers
 * @property {number} fuseKw
 * @property {number} days
 * @property {{id: string, cycles: number, kwh: number}[]} loads
 * @property {number} flexibleKwh
 * @property {number} infeasibleDays
 * @property {YearArm} naive
 * @property {YearArm} planned
 */

/**
 * Plan a whole year of cycles, at the usual times and at the best ones.
 *
 * @param {object} input
 * @param {Partial<import('./profile.js').Answers>} input.answers
 * @param {{startUtc: number, values: number[]}} input.prices
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} input.timeline
 * @param {number} [input.fuseKw]           default: the connection the answers imply
 * @param {Record<string, string>} [input.naiveTimes]
 * @param {{startUtc: number, values: number[]}|null} [input.carbon] the carbon year, for the second axis
 * @param {number} [input.carbonPrice]      zł per kg CO2eq the plan is willing to pay
 * @returns {PlanYear}
 */
export function planYearFor({ answers: input, prices, timeline, fuseKw = null, naiveTimes = NAIVE_TIMES, carbon = null, carbonPrice = 0 }) {
  const answers = normalizeAnswers(input);
  // The house without its flexible loads: what the plan cannot move.
  const profile = profileFor({ ...answers, appliances: [], car: 'none' }, timeline);
  const slots = prices.values.length;
  if (timeline.startUtc !== prices.startUtc) throw new Error('the price year does not start on the profile timeline');
  if (profile.kwhPerSlot.length !== slots) throw new Error(`${profile.kwhPerSlot.length} profile slots for ${slots} prices`);
  if (carbon !== null && carbon.values.length !== slots) throw new Error(`${carbon.values.length} carbon slots for ${slots} prices`);

  const calendar = calendarFor(timeline, slots);
  const fuse = fuseKw ?? connectionKw(answers);

  // The house as the plan sees it: everything that cannot move, in kW.
  const baseline = profile.kwhPerSlot.map((kwh) => kwh / SLOT_HOURS);

  const days = [];
  let dayStart = 0;
  for (let i = 1; i < slots; i++) {
    if (calendar.minutes[i] === 0) {
      days.push([dayStart, i]);
      dayStart = i;
    }
  }
  days.push([dayStart, slots]);

  const loads = flexibleLoads(answers);
  const naive = { kwhPerSlot: new Array(slots).fill(0), placements: [] };
  const planned = { kwhPerSlot: new Array(slots).fill(0), placements: [] };

  // The fuse sees the house and the cycles together; the planned arm is built on
  // top of what the previous days already placed, so a car charging at 03:00 is
  // in the way of the wash at 06:00 and the solver knows it.
  const naiveUsage = baseline.slice();
  const plannedUsage = baseline.slice();
  let infeasibleDays = 0;

  for (let d = 0; d < days.length; d++) {
    const [start, end] = days[d];
    const next = days[d + 1]?.[0] ?? null;

    /** @type {{id: string, name: string, shape: number[], first: number, last: number, naiveStart: number}[]} */
    const today = [];
    for (const load of loads) {
      if (!cycleOn(d, load.cycles, days.length)) continue;
      const appliance = APPLIANCES.find((candidate) => candidate.id === load.id);
      if (appliance === undefined) continue;
      const window = absoluteWindow(appliance, calendar.minutes, start, end, next, slots);
      today.push({
        id: load.id,
        name: appliance.name,
        shape: loadShape(appliance),
        first: window.first,
        last: window.last,
        naiveStart: slotAtOrAfter(calendar.minutes, start, end, minuteOf(naiveTimes[load.id] ?? appliance.earliest)),
      });
    }
    if (today.length === 0) continue;

    // Naive: the times the household uses. They may overrun the fuse; that is
    // the status quo, and the reason the plan exists.
    for (const item of today) {
      let grams = 0;
      for (let j = 0; j < item.shape.length; j++) {
        const index = item.naiveStart + j;
        if (index >= slots) break;
        naive.kwhPerSlot[index] += item.shape[j] * SLOT_HOURS;
        naiveUsage[index] += item.shape[j];
        if (carbon !== null) grams += item.shape[j] * SLOT_HOURS * carbon.values[index];
      }
      naive.placements.push({
        id: item.id,
        day: d,
        startSlot: item.naiveStart,
        slots: item.shape.length,
        cost: 0,
        carbonKg: carbon === null ? null : grams / 1000,
        first: item.first,
        last: item.last,
      });
    }

    // Planned: the cheapest placement of the day's whole set, under the window
    // and the fuse. One solve per day, so the loads in a day coordinate. The
    // solve runs on the day's own slice of the year — a window that crosses
    // midnight is one continuous range there — because copying 35 040 baselines
    // 365 times is most of what a year of planning would cost.
    const sliceStart = start;
    let sliceEnd = end;
    for (const item of today) if (item.last > sliceEnd) sliceEnd = item.last;
    const result = schedule({
      prices: prices.values.slice(sliceStart, sliceEnd),
      loads: today.map((item) => ({ ...item, first: item.first - sliceStart, last: item.last - sliceStart })),
      fuseKw: fuse,
      baseline: plannedUsage.slice(sliceStart, sliceEnd),
      carbon: carbon === null ? null : carbon.values.slice(sliceStart, sliceEnd),
      carbonPrice,
    });
    if (!result.feasible) {
      infeasibleDays++;
      continue;
    }

    for (const placement of result.placements) {
      const item = today.find((candidate) => candidate.id === placement.id);
      const absolute = placement.startSlot + sliceStart;
      for (let j = 0; j < placement.slots; j++) {
        const index = absolute + j;
        planned.kwhPerSlot[index] += item.shape[j] * SLOT_HOURS;
        plannedUsage[index] += item.shape[j];
      }
      planned.placements.push({
        id: placement.id,
        day: d,
        startSlot: absolute,
        slots: placement.slots,
        cost: placement.cost,
        carbonKg: placement.carbonKg,
        first: item.first,
        last: item.last,
      });
    }
  }

  const summarise = (arm, usage) => {
    let kwh = 0;
    let cost = 0;
    for (let i = 0; i < arm.kwhPerSlot.length; i++) {
      kwh += arm.kwhPerSlot[i];
      cost += arm.kwhPerSlot[i] * (prices.values[i] / 1000);
    }
    let capacityViolations = 0;
    let peakKw = 0;
    for (const value of usage) {
      if (value > fuse + 1e-9) capacityViolations++;
      if (value > peakKw) peakKw = value;
    }
    const deadlineViolations = arm.placements.filter(
      (placement) => placement.startSlot < placement.first || placement.startSlot + placement.slots > placement.last,
    ).length;
    const carbonKg = carbon === null ? null : arm.placements.reduce((sum, placement) => sum + (placement.carbonKg ?? 0), 0);
    return { kwhPerSlot: arm.kwhPerSlot, kwh, cost, carbonKg, peakKw, capacityViolations, deadlineViolations, placements: arm.placements };
  };

  return {
    answers,
    fuseKw: fuse,
    days: days.length,
    loads,
    flexibleKwh: loads.reduce((sum, load) => sum + load.kwh, 0),
    infeasibleDays,
    naive: summarise(naive, naiveUsage),
    planned: summarise(planned, plannedUsage),
  };
}

/**
 * The absolute slot range a cycle may run in on day `d`.
 *
 * A window that ends before it starts (the car, 17:00 to 07:00) runs into the
 * next day. Working in absolute slots means the car's night is one continuous
 * range in the year's price series instead of a wrap the caller has to remember.
 *
 * @param {import('./schedule.js').Appliance} appliance
 * @param {Uint16Array} minutes local minute of day per slot
 * @param {number} start first slot of the day
 * @param {number} end one past the day's last slot
 * @param {number|null} next first slot of the next day
 * @param {number} slots the series length
 * @returns {{first: number, last: number}}
 */
function absoluteWindow(appliance, minutes, start, end, next, slots) {
  const from = minuteOf(appliance.earliest);
  const to = minuteOf(appliance.latest);

  const first = slotAtOrAfter(minutes, start, end, from);
  if (to > from) {
    const last = slotAtOrAfter(minutes, start, end, to);
    return { first, last };
  }

  // Past midnight: the run has to finish by `to` on the next day. On the year's
  // last day there is no next day, so the window runs to the end of the series
  // instead of dropping the cycle and leaving the two arms with different energy.
  const last = next === null ? slots : slotAtOrAfter(minutes, next, slots, to);
  return { first, last };
}

/**
 * "HH:MM" as minutes since midnight.
 *
 * @param {string} hhmm
 * @returns {number}
 */
function minuteOf(hhmm) {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * @param {Uint16Array} minutes
 * @param {number} start
 * @param {number} end
 * @param {number} minuteOfDay
 * @returns {number}
 */
function slotAtOrAfter(minutes, start, end, minuteOfDay) {
  for (let i = start; i < end; i++) if (minutes[i] >= minuteOfDay) return i;
  return end;
}

/**
 * Whether cycle number `d` is due, spreading `cycles` evenly over `days`.
 *
 * @param {number} d
 * @param {number} cycles
 * @param {number} days
 * @returns {boolean}
 */
function cycleOn(d, cycles, days) {
  return Math.floor(((d + 1) * cycles) / days) > Math.floor((d * cycles) / days);
}

/**
 * Bill both arms of a planned year under each candidate tariff, so a reader can
 * see what the plan is worth on the contract they are on and on the one they are
 * being offered.
 *
 * @param {object} input
 * @param {PlanYear} input.plan
 * @param {import('./tariff.js').TariffOption[]} input.options
 * @param {import('./tariff.js').TariffTerms} input.terms
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} input.timeline
 * @param {'singlePhase'|'threePhase'} [input.phases]
 * @param {number[] | null} [input.index] the price year, for a dynamic option
 * @param {{startUtc: number, values: number[]} | null} [input.compass] the compass year, for a G14dynamic option
 * @returns {{option: import('./tariff.js').TariffOption, naive: number, planned: number, saving: number}[]}
 */
export function billPlanYear({ plan, options, terms, timeline, phases = 'singlePhase', index = null, compass = null }) {
  const slots = plan.naive.kwhPerSlot.length;
  return options.map((option) => {
    const settings = {
      phases,
      zones: zonesFor(option, timeline, slots, compass),
      ...(option.indexEnergy === undefined ? {} : { index }),
    };
    if (option.indexEnergy !== undefined && index === null) {
      throw new Error(`${option.id}: the dynamic price needs its index series`);
    }
    const naive = billFor(plan.naive.kwhPerSlot, timeline, option, terms, settings).gross;
    const planned = billFor(plan.planned.kwhPerSlot, timeline, option, terms, settings).gross;
    return { option, naive, planned, saving: naive - planned };
  });
}
