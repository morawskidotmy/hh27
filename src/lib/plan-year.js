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
import { carbon as grams, kwh as kwhText, money, num } from './format.js';
import { SLOT_HOURS } from './prices.js';
import { profileFor, normalizeAnswers } from './profile.js';
import { APPLIANCES, NAIVE_TIMES, connectionKw, loadShape, schedule } from './schedule.js';
import { billFor, marginalPricesFor, tariffName, zonesFor } from './tariff.js';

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
 * The roof's free allowance, in kWh per quarter-hour: 2 kW for fifteen minutes,
 * which is the wash's peak draw. A quarter-hour whose surplus covers this much
 * carries a wash or a dishwasher without buying anything, so it is the scale on
 * which the search's objective discounts a sunny slot (`planYearFor`).
 */
const ROOF_FREE_KWH = 0.5;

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
 * The house without the cycles the plan moves, in kWh per slot — what the fuse
 * has to carry before any wash, dishwasher or car is placed on top.
 *
 * From the answers alone this is the model's background: the household's year
 * with the appliances and the car taken out. When the household uploaded a
 * meter, the model's background is replaced by the meter's own year with the
 * same cycles taken out, because the meter measures the appliances too and
 * adding the plan's cycles to a measured year would count the wash twice.
 *
 * **Where the cycles are taken out.** A meter cannot say which peak was the
 * wash, so the module asks a smaller question: where does this household
 * usually run each appliance? The mean local day of the measured year is a
 * 96-slot shape, and each cycle is taken out where its own power shape matches
 * that day best — the car first, because its charge is the largest thing in the
 * year, then the wash and the dishwasher on what is left. That is one habit per
 * appliance for the whole year, which is the honest resolution of a meter that
 * reports totals: a household that moves its wash every week will have some of
 * it left in the background, and the floor below keeps that from inventing a
 * negative house.
 *
 * **The floor.** Nothing is taken below the quietest quarter-hour of its own
 * day. That is the house's always-on load — fridge, standby — and it is the one
 * number the cycles cannot explain. A day whose cycles are heavier than its
 * activity keeps its floor and says so through the total, rather than being
 * pushed below the level the household measured at its quietest.
 *
 * @param {object} input
 * @param {Partial<import('./profile.js').Answers>} input.answers
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} input.timeline
 * @param {number[] | null} [input.measured] the household's measured year, kWh per slot
 * @returns {{kwhPerSlot: number[], surplus: Float64Array, source: 'model'|'meter', hours: Record<string, string>|null}}
 */
export function backgroundYear({ answers: input, timeline, measured = null }) {
  const answers = normalizeAnswers(input);
  if (measured === null) {
    const house = backgroundProfile(answers, timeline);
    return { kwhPerSlot: house.kwhPerSlot, surplus: house.pvSurplusKwh, source: 'model', hours: null };
  }

  const slots = timeline.slots ?? measured.length;
  if (measured.length !== slots) throw new Error(`${measured.length} measured slots for ${slots} profile slots`);
  const calendar = calendarFor(timeline, slots);
  const loads = flexibleLoads(answers);
  // A measured year is imported energy already, so it holds no roof to spend:
  // the report stops claiming the panels when a meter arrives, and the plan's
  // surplus is empty for the same reason.
  const noSurplus = new Float64Array(slots);
  if (loads.length === 0) return { kwhPerSlot: measured.slice(), surplus: noSurplus, source: 'meter', hours: {} };

  const starts = usualStarts(measured, calendar, loads);
  const background = measured.slice();

  /** @type {[number, number][]} first and one-past-last slot of each local day */
  const days = [];
  let dayStart = 0;
  for (let i = 1; i < slots; i++) {
    if (calendar.minutes[i] === 0) {
      days.push([dayStart, i]);
      dayStart = i;
    }
  }
  days.push([dayStart, slots]);

  // The quietest quarter-hour of a day is the house's always-on load — the one
  // level the cycles cannot explain — and the subtraction never goes below it.
  /** @type {number[]} */
  const floor = new Array(slots);
  for (const [start, end] of days) {
    let quiet = Infinity;
    for (let i = start; i < end; i++) if (measured[i] < quiet) quiet = measured[i];
    for (let i = start; i < end; i++) floor[i] = quiet;
  }

  for (let day = 0; day < days.length; day++) {
    const [start, end] = days[day];
    for (const load of loads) {
      if (!cycleOn(day, load.cycles, days.length)) continue;
      const appliance = APPLIANCES.find((candidate) => candidate.id === load.id);
      if (appliance === undefined) continue;
      const shape = loadShape(appliance);
      const at = slotAtOrAfter(calendar.minutes, start, end, starts[load.id] * 15);
      if (at >= end) continue;
      for (let j = 0; j < shape.length; j++) {
        // A car's night crosses midnight; its tail is clamped by the next day's
        // own floor, which is why the floor is one array over the year.
        const index = at + j;
        if (index >= slots) break;
        background[index] = Math.max(floor[index], background[index] - shape[j] * SLOT_HOURS);
      }
    }
  }

  const hours = {};
  for (const load of loads) {
    const slot = starts[load.id];
    if (slot === undefined) continue;
    hours[load.id] = `${String(Math.floor(slot / 4)).padStart(2, '0')}:${String((slot % 4) * 15).padStart(2, '0')}`;
  }
  return { kwhPerSlot: background, surplus: noSurplus, source: 'meter', hours };
}

/**
 * The house the plan cannot move, as `profile.js` builds it: every component of
 * the year except the cycles the search places.
 *
 * The dryer and the air conditioner are not in `APPLIANCES`, so the search never
 * moves them and they belong here, with the house — the fuse has to see a
 * summer afternoon's cooling, and the roof's surplus is what is left after the
 * house has drawn on it. Leaving them out would let a household with a roof
 * spend its air conditioner's kilowatt-hours on the wash.
 *
 * @param {import('./profile.js').Answers} answers
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} timeline
 */
function backgroundProfile(answers, timeline) {
  const fixed = answers.appliances.filter((id) => id !== 'washing' && id !== 'dishwasher');
  return profileFor({ ...answers, appliances: fixed, car: 'none' }, timeline);
}

/**
 * Where the household usually runs each appliance, as a slot of the mean local
 * day: the start whose power shape matches the measured year's average day
 * best, taken out of the average before the next appliance is asked.
 *
 * The car is asked first because its charge is the largest thing in a year and
 * would otherwise be mistaken for a wash: with 18 kWh on the clock, the evening
 * peak of a house that charges at 18:00 looks like the busiest hour for every
 * appliance. Afterwards the wash and the dishwasher — whose shapes are nearly
 * the same — land on whatever two hours are left, which is the best a meter of
 * totals can say about them.
 *
 * @param {number[]} measured kWh per slot
 * @param {import('./calendar.js').Calendar} calendar
 * @param {{id: string, cycles: number, kwh: number}[]} loads
 * @returns {Record<string, number>} appliance id → slot of day, 0-95
 */
function usualStarts(measured, calendar, loads) {
  /** @type {number[]} */
  const mean = new Array(96).fill(0);
  /** @type {number[]} */
  const count = new Array(96).fill(0);
  for (let i = 0; i < measured.length; i++) {
    const slot = Math.floor(calendar.minutes[i] / 15);
    mean[slot] += measured[i];
    count[slot] += 1;
  }
  for (let slot = 0; slot < 96; slot++) mean[slot] /= count[slot] || 1;

  const weight = (load) => {
    const appliance = APPLIANCES.find((candidate) => candidate.id === load.id);
    return appliance === undefined ? 0 : appliance.kwh * appliance.peakKw;
  };
  /** @type {Record<string, number>} */
  const starts = {};
  for (const load of [...loads].sort((a, b) => weight(b) - weight(a))) {
    const appliance = APPLIANCES.find((candidate) => candidate.id === load.id);
    if (appliance === undefined) continue;
    const shape = loadShape(appliance);
    const from = Math.round(minuteOf(appliance.earliest) / 15);
    const to = Math.round(minuteOf(appliance.latest) / 15);

    // A window that ends before it starts (the car, 17:00 to 07:00) wraps: a run
    // that starts after `from` may cross midnight, and one that starts before
    // `to` has to finish by it.
    const fits = (start) => {
      if (to > from) return start >= from && start + shape.length <= to;
      if (start >= from) return start + shape.length <= 96 || start + shape.length - 96 <= to;
      return start < to && start + shape.length <= to;
    };

    let best = from;
    let bestScore = -Infinity;
    for (let start = 0; start < 96; start++) {
      if (!fits(start)) continue;
      let score = 0;
      for (let j = 0; j < shape.length; j++) score += shape[j] * mean[(start + j) % 96];
      if (score > bestScore) {
        bestScore = score;
        best = start;
      }
    }
    starts[load.id] = best;
    for (let j = 0; j < shape.length; j++) mean[(best + j) % 96] -= shape[j] * SLOT_HOURS;
  }
  return starts;
}

/**
 * @typedef {object} YearArm
 * @property {number[]} kwhPerSlot      energy the flexible loads put in each slot
 * @property {number[]} importKwhPerSlot energy the household buys in each slot,
 *   the roof's surplus taken out — what the bill is computed on
 * @property {number} kwh               the year's flexible energy
 * @property {number} importKwh         the part of it bought from the grid
 * @property {number} roofKwh           the part of it the roof covered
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
 * `objective` is the price series the search minimises, in PLN/MWh, when the bill
 * to lower is not the exchange price alone — `marginalPricesFor` in `tariff.js`
 * builds the one a tariff actually charges. The two arms' `cost` stays the energy
 * at the exchange price either way, so plans for different tariffs remain
 * comparable; the money each tariff really pays comes from `billFor`.
 *
 * @param {object} input
 * @param {Partial<import('./profile.js').Answers>} input.answers
 * @param {{startUtc: number, values: number[]}} input.prices
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} input.timeline
 * @param {number} [input.fuseKw]           default: the connection the answers imply
 * @param {Record<string, string>|null} [input.naiveTimes] where the household runs
 *   each cycle without a plan, default `NAIVE_TIMES`; `backgroundYear`'s `hours`
 *   puts a metered household's own habits here
 * @param {{startUtc: number, values: number[]}|null} [input.carbon] the carbon year, for the second axis
 * @param {number} [input.carbonPrice]      zł per kg CO2eq the plan is willing to pay
 * @param {number[]|null} [input.objective] PLN/MWh per slot the search minimises, default `prices`
 * @param {number[]|null} [input.background] kWh per slot the plan cannot move, default the model's
 * @param {number[]|null} [input.surplus] kWh per slot the roof produces beyond the
 *   background's own draw, default the background profile's own; a cycle placed
 *   in such a quarter-hour is covered by the roof and not bought
 * @returns {PlanYear}
 */
export function planYearFor({
  answers: input,
  prices,
  timeline,
  fuseKw = null,
  naiveTimes = null,
  carbon = null,
  carbonPrice = 0,
  objective = null,
  background = null,
  surplus = null,
}) {
  const answers = normalizeAnswers(input);
  // The household's usual times, which every saving is measured against. From
  // the answers they are the model's evening; a household that uploaded a meter
  // has its own, and `backgroundYear` already found them.
  const times = naiveTimes ?? NAIVE_TIMES;
  // The house without its flexible loads: what the plan cannot move. From the
  // answers, or — when the household uploaded a meter — from its own year with
  // the cycles taken out (`backgroundYear`), so a metered fuse is checked
  // against the house that was measured rather than the one the answers imply.
  const slots = prices.values.length;
  const house = background === null ? backgroundProfile(answers, timeline) : null;
  const backgroundKwh = background ?? house.kwhPerSlot;
  // The roof's surplus is the energy the house's own production left over, so it
  // travels with the background: a cycle that lands there takes a kilowatt-hour
  // the household was exporting for nothing instead of buying one.
  const roofKwh = surplus ?? house?.pvSurplusKwh ?? new Float64Array(slots);
  if (timeline.startUtc !== prices.startUtc) throw new Error('the price year does not start on the profile timeline');
  if (backgroundKwh.length !== slots) throw new Error(`${backgroundKwh.length} background slots for ${slots} prices`);
  if (roofKwh.length !== slots) throw new Error(`${roofKwh.length} roof slots for ${slots} prices`);
  if (carbon !== null && carbon.values.length !== slots) throw new Error(`${carbon.values.length} carbon slots for ${slots} prices`);
  if (objective !== null && objective.length !== slots) throw new Error(`${objective.length} objective values for ${slots} prices`);

  const calendar = calendarFor(timeline, slots);
  const fuse = fuseKw ?? connectionKw(answers);

  // The house as the plan sees it: everything that cannot move, in kW.
  const baseline = backgroundKwh.map((kwh) => kwh / SLOT_HOURS);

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

  // What the search minimises once the roof is in play. A quarter-hour the roof
  // fills is not bought from the grid, so it costs what the model says an
  // exported kilowatt-hour is worth — nothing. The discount is the share of the
  // wash's peak quarter-hour (0,5 kWh, 2 kW) that the surplus covers, so a
  // summer noon is free, a winter noon with a trickle of sun is cheap, and a
  // quarter-hour with no surplus keeps its price. The bill is then computed on
  // the placements exactly (`importKwhPerSlot`), so this series only has to
  // point the search at the right hours.
  const roofed = (series) => {
    let moved = false;
    const out = series.map((price, i) => {
      const free = roofKwh[i];
      if (!(free > 0)) return price;
      moved = true;
      return price * Math.max(0, 1 - free / ROOF_FREE_KWH);
    });
    return moved ? out : series;
  };
  const search = objective === null ? roofed(prices.values) : roofed(objective);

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
        naiveStart: slotAtOrAfter(calendar.minutes, start, end, minuteOf(times[load.id] ?? appliance.earliest)),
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
      objective: search === prices.values ? null : search.slice(sliceStart, sliceEnd),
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
    let importKwh = 0;
    const importKwhPerSlot = new Array(arm.kwhPerSlot.length);
    for (let i = 0; i < arm.kwhPerSlot.length; i++) {
      // What the household buys: the cycle's energy less the roof's surplus in
      // that quarter-hour. The surplus is production the house did not use, so
      // the model's exported kilowatt-hour is worth nothing and this one is free.
      const imported = Math.max(0, arm.kwhPerSlot[i] - roofKwh[i]);
      importKwhPerSlot[i] = imported;
      importKwh += imported;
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
    return {
      kwhPerSlot: arm.kwhPerSlot,
      importKwhPerSlot,
      kwh,
      importKwh,
      roofKwh: kwh - importKwh,
      cost,
      carbonKg,
      peakKw,
      capacityViolations,
      deadlineViolations,
      placements: arm.placements,
    };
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
 * Plan the year once per candidate tariff, on that tariff's own marginal price,
 * and bill both arms of each plan.
 *
 * The plan a household should run depends on what its tariff charges, not on what
 * the exchange does: G12w charges a workday noon at its peak rate and a Saturday
 * noon at its off-peak one, and G14dynamic charges the network class PSE named for
 * the hour. So every row is solved on `marginalPricesFor(option)` — the seller's
 * energy price, the operator's network charge of the same zone, the levies and the
 * excise — and the row's saving is what that tariff's own plan is worth on that
 * tariff. A reader comparing offers is then comparing the best each offer can do,
 * which is the question a switch actually asks.
 *
 * The two arms still move the same energy and the same cycles, so the difference
 * between `naive` and `planned` is timing alone. `plan.naive.kwhPerSlot` is the
 * same array for every row — the usual evening does not depend on the tariff — but
 * it is billed under each row's own zones.
 *
 * `savingOnExchange` is what the plan solved on the exchange price alone would be
 * worth on the same row, so the difference between the two numbers is exactly what
 * it is worth to plan for the tariff: nothing on G11, where the network charge is
 * the same in every hour, and the price of following the compass on G14dynamic.
 *
 * @param {object} input
 * @param {Partial<import('./profile.js').Answers>} input.answers
 * @param {{startUtc: number, values: number[]}} input.prices     the exchange year
 * @param {import('./tariff.js').TariffOption[]} input.options
 * @param {import('./tariff.js').TariffTerms} input.terms
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} input.timeline
 * @param {'singlePhase'|'threePhase'} [input.phases]
 * @param {{startUtc: number, values: number[]} | null} [input.compass] the compass year, for a G14dynamic option
 * @param {number} [input.fuseKw]
 * @param {number[]|null} [input.background] kWh per slot the plan cannot move, default the model's
 * @param {Record<string, string>|null} [input.naiveTimes] the household's usual hours, default the model's
 * @param {number[]|null} [input.surplus] kWh per slot the roof produces beyond the
 *   background's own draw, default the background profile's own
 * @returns {{rows: {option: import('./tariff.js').TariffOption, plan: PlanYear, objective: number[]|null, naive: number, planned: number, saving: number, savingOnExchange: number}[]}}
 */
export function planYearForOptions({
  answers,
  prices,
  options,
  terms,
  timeline,
  phases = 'singlePhase',
  compass = null,
  fuseKw = null,
  background = null,
  naiveTimes = null,
  surplus = null,
}) {
  const slots = prices.values.length;
  // The background is built once and every row plans on it: the house a plan
  // cannot move is the same under every offer, and so is the roof's surplus over
  // it. Building it per row would rebuild the same 35 040 quarter-hours five
  // times.
  const house = background === null && surplus === null ? backgroundProfile(normalizeAnswers(answers), timeline) : null;
  const houseKwh = background ?? house?.kwhPerSlot ?? null;
  const roofKwh = surplus ?? house?.pvSurplusKwh ?? null;
  const exchange = planYearFor({ answers, prices, timeline, fuseKw, background: houseKwh, naiveTimes, surplus: roofKwh });
  // A roof breaks a flat tariff's tie: G11 charges the same in every hour, but a
  // kilowatt-hour the panels cover costs nothing, so such a household still has
  // a best hour and the search has to be given the marginal price to find it.
  const roof = roofKwh !== null && roofKwh.some((kwh) => kwh > 0);
  const rows = options.map((option) => {
    const zones = zonesFor(option, timeline, slots, compass);
    const marginal = marginalPricesFor(option, terms, timeline, { slots, zones, index: prices.values });
    // A tariff that charges the same in every hour — G11, and any regulated group
    // whose price list does not follow the market — gives a plan nothing to
    // optimise: every placement costs the same, so the search would return the
    // earliest one and call it the cheapest. Such a row keeps the exchange-priced
    // plan instead, which is the plan the day card draws, the one the scale view
    // counts, and the one the next offer would pay for.
    const objective = !roof && marginal.every((price) => price === marginal[0]) ? null : marginal;
    const plan =
      objective === null
        ? exchange
        : planYearFor({ answers, prices, timeline, fuseKw, objective, background: houseKwh, naiveTimes, surplus: roofKwh });
    const settings = { phases, zones, ...(option.indexEnergy === undefined ? {} : { index: prices.values }) };
    // The bill is computed on the energy the household buys, not on the energy
    // the cycles carry: a cycle in a quarter-hour the roof fills is not bought.
    const naive = billFor(plan.naive.importKwhPerSlot, timeline, option, terms, settings).gross;
    const planned = billFor(plan.planned.importKwhPerSlot, timeline, option, terms, settings).gross;
    const onExchange = billFor(exchange.planned.importKwhPerSlot, timeline, option, terms, settings).gross;
    return { option, plan, objective, naive, planned, saving: naive - planned, savingOnExchange: naive - onExchange };
  });
  return { rows };
}

/**
 * What each offer costs over the year once the household follows that offer's
 * own plan: the bill at unchanged habits minus the saving the plan is worth on
 * that offer.
 *
 * **Why the ranking is a second question.** The report ranks the offers at
 * unchanged consumption, and the plan a household would follow is different
 * under each of them — G12w's own plan is worth 156,65 zł against the 57,08 an
 * exchange-priced plan earns there — so the offer that wins today is not
 * necessarily the one that wins after the plan. Both bundled households keep the
 * compass row on top, and a house with electric heating does not: the report puts
 * G12w first and the plan puts the compass row first, so a household that
 * switched on the report alone would land on the second-best offer for the
 * habits it is about to adopt. That is the question a switch decision needs, and
 * it is why the card prints the ranking instead of leaving the reader to
 * subtract a table.
 *
 * **Why the bill is subtracted rather than re-priced.** A plan moves the same
 * energy at a different time, so the rest of the house is billed identically in
 * both arms and the whole bill falls by exactly the flexible part's saving. A
 * roof does not break that: both arms are billed on the energy the household
 * buys, with the surplus the roof leaves over netted out quarter-hour by
 * quarter-hour (`importKwhPerSlot`), so a plan that moves the wash into a sunny
 * noon saves the evening price it would have paid and nothing is counted twice.
 *
 * @param {object} input
 * @param {{option: import('./tariff.js').TariffOption, saving: number}[]} input.rows
 *   the plan table, as `planYearForOptions` returns it
 * @param {Record<string, number>} input.bills  option id → gross bill at unchanged habits
 * @returns {{option: import('./tariff.js').TariffOption, before: number, after: number, saving: number}[]}
 *   one entry per offer, cheapest after its own plan first
 */
export function afterPlanFor({ rows, bills }) {
  return rows
    .map((row) => {
      const before = bills[row.option.id];
      if (typeof before !== 'number' || !Number.isFinite(before)) {
        throw new Error(`no bill at unchanged habits for ${row.option.id}`);
      }
      return { option: row.option, before, after: before - row.saving, saving: row.saving };
    })
    .sort((a, b) => a.after - b.after);
}

/**
 * The one sentence that answers the switch question after the plan: which offer
 * is cheapest once the household follows it, and what that is worth against the
 * offer it is on.
 *
 * Two shapes, because there are two answers. When nothing beats the current
 * offer the sentence says the plan changes nothing about the choice, which is a
 * result and not a failure; otherwise it names the winner, the bill after the
 * plan, and the gap to the household's own offer after its own plan.
 *
 * @param {object} input
 * @param {{option: import('./tariff.js').TariffOption, before: number, after: number, saving: number}[]} input.afterPlan
 *   as `afterPlanFor` returns it, cheapest first
 * @param {import('./tariff.js').TariffOption} input.current  the offer the household is on
 * @returns {string}
 */
export function describeAfterPlan({ afterPlan, current }) {
  const best = afterPlan[0];
  const mine = afterPlan.find((row) => row.option.id === current.id) ?? null;
  const gain = mine === null ? 0 : mine.after - best.after;
  const today = tariffName(current);
  return gain < 0.005
    ? `Po planie najtaniej zostaje ${today}: ${money(mine?.after ?? best.after)} w roku — żadna inna oferta nie schodzi niżej.`
    : `Po planie najtaniej wychodzi ${tariffName(best.option)}: ${money(best.after)}, o ${money(gain)} mniej niż ${today} po jej własnym planie.`;
}

/**
 * The plan-year card's sentence: what a year of moving the wash, the dishwasher
 * and the car is worth, on the tariff the household is on and on the ones it is
 * being offered.
 *
 * The copy lives here rather than in the page for the same reason
 * `describeTradeoff` does — a test can print it, so the sentence and the numbers
 * cannot drift apart — and because the sentence is the product's argument: the
 * plan is worth something, here is how much of each offer it pays for, and here
 * is the one place where a tariff's own prices move it further.
 *
 * @param {object} input
 * @param {PlanYear} input.plan
 * @param {{option: import('./tariff.js').TariffOption, plan: PlanYear, objective: number[]|null, naive: number, planned: number, saving: number, savingOnExchange: number}[]} input.rows
 * @param {{option: import('./tariff.js').TariffOption, plan: PlanYear, saving: number, savingOnExchange: number}} input.current the tariff the household is on
 * @param {number|null} [input.premium] what the dynamic contract costs above the current tariff at unchanged habits, null without one
 * @param {{cheapest: PlanYear, savedKg: number, extraCost: number}|null} [input.trade]
 * @param {boolean} [input.metered] true when the fuse was checked against the household's own meter
 * @param {Record<string, string>|null} [input.naiveHours] the hours the meter shows the
 *   household running each cycle, null without a meter
 * @param {{option: import('./tariff.js').TariffOption, before: number, after: number, saving: number}[]|null} [input.afterPlan]
 *   the offers ranked by what they cost after their own plan, as `afterPlanFor` returns them
 * @param {boolean} [input.pv] true when the household has panels, whose surplus the plan spends on the cycles
 * @returns {string}
 */
export function describePlanYear({
  plan,
  rows,
  current,
  premium = null,
  trade = null,
  metered = false,
  naiveHours = null,
  afterPlan = null,
  pv = false,
}) {
  const plural = { washing: 'praniach', dishwasher: 'cyklach zmywarki', ev: 'ładowaniach' };
  const names = { washing: 'pralka', dishwasher: 'zmywarka', ev: 'auto' };
  const counts = plan.loads.map((load) => `${load.cycles} ${plural[load.id] ?? 'cykli'}`);
  const list = counts.length === 1 ? counts[0] : `${counts.slice(0, -1).join(', ')} i ${counts[counts.length - 1]}`;
  const parts = [`W całym roku 2025 plan przenosi ${kwhText(Math.round(plan.planned.kwh))} w ${list}.`];

  // The roof, when there is one: the plan's hours are priced with the panels, so
  // the card says how much of the flexible energy they cover instead of leaving
  // the reader to guess whether the figure above includes them.
  if (pv) {
    parts.push(
      plan.planned.roofKwh >= 0.5
        ? `Plan liczy panele w swoich godzinach: dach pokrywa ${kwhText(Math.round(plan.planned.roofKwh))} z ${kwhText(
            Math.round(plan.planned.kwh),
          )} cykli, więc tej części nie kupujesz.`
        : 'Plan liczy panele w swoich godzinach, ale dach nie pokrywa w nich żadnego cyklu.',
    );
  }

  // The baseline every saving is measured against. Without a meter it is the
  // model's evening, which the copy names; with one it is the household's own
  // hours, and a reader who knows their own week can check them.
  const usual = (naiveHours ?? null) === null ? null : Object.entries(naiveHours)
    .map(([id, at]) => `${names[id] ?? id} o ${at}`)
    .join(', ');
  if (usual !== null && usual !== '') {
    parts.push(`Bez planu kładę cykle tam, gdzie pokazuje je Twój licznik: ${usual}.`);
  }
  const baselineWord = usual === null || usual === '' ? 'wieczorem' : 'o zwykłych godzinach';

  const dynamic = rows.find(
    (row) => row.option.indexEnergy !== undefined && row.option.networkGroup === current.option.group,
  );
  if (dynamic !== undefined && premium !== null) {
    const covered = premium > 0 ? (dynamic.saving / premium) * 100 : 0;
    const left = premium - dynamic.saving;
    parts.push(
      `Na umowie dynamicznej jest wart ${money(dynamic.saving)}, czyli ${num(Math.round(covered))}% z ${money(premium)}, ` +
        `które ta umowa dodaje przy niezmienionych nawykach` +
        (left > 0
          ? ` — po planie zostaje jeszcze ${money(left)} różnicy.`
          : ` — po planie umowa dynamiczna jest o ${money(-left)} tańsza.`),
    );
  }

  // Each offer's own plan, against the plan that follows the exchange alone. The
  // gap is the price of reading the tariff, and it is worth naming for the two
  // rows where it is not zero: the compass classes, which have nothing to do with
  // the exchange, and G12w, whose workday noon is its peak rate while the exchange
  // is often cheapest then. G11 has one price all year, so its row cannot move.
  const worth = (row) => {
    const gain = row.saving - row.savingOnExchange;
    return `${money(row.saving)}` + (gain > 0.05 ? ` (o ${money(gain)} więcej niż plan ułożony pod cenę giełdową)` : '');
  };
  const offers = [];
  const g14 = rows.find((row) => row.option.zoneSource === 'compass');
  if (g14 !== undefined) offers.push(`na sieci G14dynamic ${worth(g14)}`);
  const zone = rows.find((row) => row.option.group === 'G12w');
  if (zone !== undefined) offers.push(`na G12w ${worth(zone)}`);
  if (offers.length > 0) {
    // The flat row is the one that cannot move on price alone, so it is worth
    // naming — unless the household has a roof, which gives even one price a
    // best hour and makes the old "nic" a lie.
    const flat = rows.find((row) => row.option.group === 'G11' && row.option.indexEnergy === undefined);
    const flatSaves = flat !== undefined && flat.saving >= 0.005;
    parts.push(
      `Każda taryfa ma własny plan: ${offers.join(', ')}` +
        (current.option.group === 'G11'
          ? flatSaves
            ? `, a na G11 ${money(flat.saving)} — jedna strefa, więc tyle daje sam dach.`
            : ', a na G11 nic — jedna strefa to jedna cena.'
          : '.'),
    );
  }

  // Which offer wins once the plan is followed, which is not the question the
  // report above answers: that ranking holds the household's habits still. The
  // two can disagree, and the reader is deciding on a switch, so the card says
  // both rather than letting the reader subtract a table.
  if (afterPlan !== null && afterPlan.length > 0) {
    parts.push(describeAfterPlan({ afterPlan, current: current.option }));
  }

  if (plan.naive.capacityViolations > 0) {
    parts.push(
      `Bez planu przyłącze przekracza ${plan.naive.capacityViolations} kwadransów roku, z planem ani jednego` +
        (metered ? ' — tło domu to Twój licznik.' : '.'),
    );
  }

  // What the slider is worth over the year, in the same breath as what the plan
  // is worth at all: the second number is small on purpose, because price and
  // intensity point at the same hours. The price is the exchange money, which is
  // not what the search minimised once the objective is a tariff's marginal price,
  // so the clean-first plan can come out cheaper — the sentence says which.
  if (trade !== null && trade.savedKg > 0.05) {
    const price =
      trade.extraCost > 0.005
        ? ` i kosztuje ${money(trade.extraCost)}`
        : trade.extraCost < -0.005
          ? ` i jest o ${money(-trade.extraCost)} tańszy w cenie energii`
          : ' i nic nie kosztuje w cenie energii';
    parts.push(
      `Emisja elastycznych cykli spada z ${grams(trade.cheapest.naive.carbonKg)} ${baselineWord} do ${grams(
        trade.cheapest.planned.carbonKg,
      )} przy najtańszym planie; przesunięcie go na najczystsze godziny oszczędza jeszcze ${grams(
        trade.savedKg,
      )}${price} — cena i emisja wskazują prawie te same godziny.`,
    );
  }

  return parts.join(' ');
}
