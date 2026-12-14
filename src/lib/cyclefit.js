/**
 * How many cycles a meter shows.
 *
 * The plan moves the wash, the dishwasher and the car. From the answers alone
 * it moves the budgets `profile.js` states — 244 washes a year for four people —
 * but a household that washes twice as often moves twice the energy, and a meter
 * is the only thing that knows. This module asks the meter one question: **how
 * much of this year is cycles rather than house?**
 *
 * **Why it is a fit and not a count.** A meter reports totals. A wash is a 2 kW
 * heater spike and an hour of tumbling; the house behind it has a morning ramp
 * and an evening peak of its own, and the two overlap. Counting peaks therefore
 * counts breakfast. So the year's mean local day is fitted as
 *
 *     measured[s] ≈ α × house[s] + Σ cycles_a × shape_a[s]
 *
 * where `house` is the model's own background from the answers and α is how
 * much heavier the household's house is than the model's. α is what makes the
 * fit usable on a real meter: the model's level is a budget, and a household
 * that draws 60% more than it is not running 60% more washes.
 *
 * **What the meter cannot say.** The wash and the dishwasher have nearly the
 * same shape — a peak and a tail — so the fit can swap them and still explain
 * the year to the last decimal. Their *energy together* is identifiable; which
 * of the two it belonged to is not. The pair is therefore counted as one and
 * split in the proportions the answers state, while the car — 18 kWh at 7.4 kW,
 * an order of magnitude larger than a wash — keeps its own count.
 *
 * **The hours.** Where the household runs each cycle is a second unknown, and it
 * matters as much as the count: a wash at 08:00 and a wash at 19:00 are
 * different households. The search starts from the same greedy match
 * `backgroundYear` used to build the background (largest appliance first, its
 * shape taken out of the mean day before the next is asked) and then descends on
 * the fit's own residual, moving one appliance at a time until no move improves
 * it. `test/cyclefit.test.js` builds meters from known backgrounds and known
 * hours, so the answer is known before the code is asked for it.
 */

import { APPLIANCES, loadShape } from './schedule.js';
import { SLOT_HOURS } from './prices.js';

/** Slots in the mean local day. */
const DAY_SLOTS = 96;

/**
 * The mean local day of a year: what an average day looks like, in kWh per
 * quarter-hour, with the clock's own minute of day as the index.
 *
 * @param {number[]} series kWh per slot
 * @param {import('./calendar.js').Calendar} calendar
 * @returns {number[]} 96 values
 */
export function meanLocalDay(series, calendar) {
  /** @type {number[]} */
  const sum = new Array(DAY_SLOTS).fill(0);
  /** @type {number[]} */
  const count = new Array(DAY_SLOTS).fill(0);
  for (let i = 0; i < series.length; i++) {
    const slot = Math.floor(calendar.minutes[i] / 15);
    sum[slot] += series[i];
    count[slot] += 1;
  }
  return sum.map((value, slot) => value / (count[slot] || 1));
}

/**
 * @param {string} hhmm
 * @returns {number} minutes since midnight
 */
function minuteOf(hhmm) {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Every slot of the mean day a cycle can start in, given its window.
 *
 * A window whose deadline is earlier on the clock than its start wraps past
 * midnight, which is how the car's night works.
 *
 * @param {import('./schedule.js').Appliance} appliance
 * @returns {number[]}
 */
function feasibleStarts(appliance) {
  const shape = loadShape(appliance);
  const from = Math.round(minuteOf(appliance.earliest) / 15);
  const to = Math.round(minuteOf(appliance.latest) / 15);
  const fits = (start) => {
    if (to > from) return start >= from && start + shape.length <= to;
    if (start >= from) return start + shape.length <= DAY_SLOTS || start + shape.length - DAY_SLOTS <= to;
    return start < to && start + shape.length <= to;
  };
  /** @type {number[]} */
  const starts = [];
  for (let start = 0; start < DAY_SLOTS; start++) if (fits(start)) starts.push(start);
  return starts;
}

/**
 * One cycle of an appliance as a column of the fit: its power shape, in kWh per
 * quarter-hour, at the slot it starts in.
 *
 * @param {import('./schedule.js').Appliance} appliance
 * @param {number} start
 * @returns {number[]}
 */
function cycleColumn(appliance, start) {
  const shape = loadShape(appliance);
  /** @type {number[]} */
  const column = new Array(DAY_SLOTS).fill(0);
  for (let j = 0; j < shape.length; j++) column[(start + j) % DAY_SLOTS] = shape[j] * SLOT_HOURS;
  return column;
}

/**
 * Least squares for `mean ≈ α × house + Σ c_a × column_a`, with every
 * coefficient non-negative.
 *
 * The background is never dropped: a fit without the house is a fit of the
 * cycles to the whole year, which is the mistake this module exists to avoid.
 * The cycle columns are searched as subsets, which is exact for the three an
 * appliance list can hold and keeps a negative count from being read as a
 * household that washes a negative number of times.
 *
 * @param {number[]} mean
 * @param {number[]} house
 * @param {number[][]} columns one per appliance, in the same order as `loads`
 * @returns {{alpha: number, cycles: number[], rms: number}}
 */
function fitDay(mean, house, columns) {
  const all = [house, ...columns];
  const n = all.length;
  /** @type {{alpha: number, cycles: number[], rms: number} | null} */
  let best = null;

  // Every subset of the cycle columns; the house is always in.
  for (let mask = 0; mask < 1 << columns.length; mask++) {
    const active = [0];
    for (let a = 0; a < columns.length; a++) if (mask & (1 << a)) active.push(a + 1);
    const m = active.length;
    /** @type {number[][]} */
    const A = Array.from({ length: m }, () => new Array(m).fill(0));
    /** @type {number[]} */
    const y = new Array(m).fill(0);
    for (let s = 0; s < DAY_SLOTS; s++) {
      for (let i = 0; i < m; i++) {
        y[i] += all[active[i]][s] * mean[s];
        for (let j = 0; j < m; j++) A[i][j] += all[active[i]][s] * all[active[j]][s];
      }
    }
    // A tiny ridge keeps two cycles that land on the same hour solvable.
    for (let i = 0; i < m; i++) A[i][i] += 1e-9;
    const x = solve(A, y);
    if (x === null || x.some((value) => value < -1e-12)) continue;

    const alpha = x[0];
    const cycles = new Array(columns.length).fill(0);
    for (let i = 1; i < m; i++) cycles[active[i] - 1] = Math.max(0, x[i]);
    let ss = 0;
    for (let s = 0; s < DAY_SLOTS; s++) {
      let value = alpha * house[s];
      for (let a = 0; a < columns.length; a++) value += cycles[a] * columns[a][s];
      ss += (mean[s] - value) ** 2;
    }
    const rms = Math.sqrt(ss / DAY_SLOTS);
    if (best === null || rms < best.rms) best = { alpha, cycles, rms };
  }
  if (best === null) throw new Error('the cycles cannot be fitted to this meter');
  return best;
}

/**
 * Gaussian elimination with partial pivoting, for the small normal equations the
 * fit builds. `null` when the system is singular.
 *
 * @param {number[][]} A
 * @param {number[]} y
 * @returns {number[] | null}
 */
function solve(A, y) {
  const n = y.length;
  const M = A.map((row, i) => [...row, y[i]]);
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[pivot][i])) pivot = k;
    if (Math.abs(M[pivot][i]) < 1e-12) return null;
    [M[i], M[pivot]] = [M[pivot], M[i]];
    for (let k = i + 1; k < n; k++) {
      const factor = M[k][i] / M[i][i];
      for (let j = i; j <= n; j++) M[k][j] -= factor * M[i][j];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) sum -= M[i][j] * x[j];
    x[i] = sum / M[i][i];
  }
  return x;
}

/**
 * Whether two runs share a quarter-hour of the mean day.
 *
 * The fit assumes one cycle at a time: two appliances running together would be
 * two columns of the same shape in the same slots, which the least squares can
 * only split arbitrarily — and the card would print two habits the household
 * does not have. A household that really does run both at once gets one of them
 * moved a few quarter-hours, which costs its saving a few grosze and keeps the
 * hours readable.
 *
 * @param {import('./schedule.js').Appliance} a
 * @param {number} aStart
 * @param {import('./schedule.js').Appliance} b
 * @param {number} bStart
 * @returns {boolean}
 */
function overlap(a, aStart, b, bStart) {
  const aSlots = new Set();
  for (let j = 0; j < loadShape(a).length; j++) aSlots.add((aStart + j) % DAY_SLOTS);
  for (let j = 0; j < loadShape(b).length; j++) if (aSlots.has((bStart + j) % DAY_SLOTS)) return true;
  return false;
}

/**
 * Where the household usually runs each appliance, as a slot of the mean day.
 *
 * The car is asked first because its charge is the largest thing in a year and
 * would otherwise be mistaken for a wash: with 18 kWh on the clock, the evening
 * peak of a house that charges at 18:00 looks like the busiest hour for every
 * appliance. Afterwards the wash and the dishwasher — whose shapes are nearly
 * the same — land on whatever two hours are left, which is the best a meter of
 * totals can say about them.
 *
 * @param {number[]} mean the measured mean local day
 * @param {{id: string, cycles: number, kwh: number}[]} loads
 * @param {import('./schedule.js').Appliance[]} appliances
 * @returns {Record<string, number>} appliance id → slot of day
 */
function greedyStarts(mean, loads, appliances) {
  const weight = (load) => {
    const appliance = appliances.find((candidate) => candidate.id === load.id);
    return appliance === undefined ? 0 : appliance.kwh * appliance.peakKw;
  };
  /** @type {Record<string, number>} */
  const starts = {};
  /** @type {import('./schedule.js').Appliance[]} */
  const placed = [];
  const work = mean.slice();
  for (const load of [...loads].sort((a, b) => weight(b) - weight(a))) {
    const appliance = appliances.find((candidate) => candidate.id === load.id);
    if (appliance === undefined) continue;
    const shape = loadShape(appliance);
    const free = (start) => placed.every((other) => !overlap(appliance, start, other, starts[other.id]));
    let best = feasibleStarts(appliance).find(free) ?? feasibleStarts(appliance)[0];
    let bestScore = -Infinity;
    for (const start of feasibleStarts(appliance)) {
      if (!free(start)) continue;
      let score = 0;
      for (let j = 0; j < shape.length; j++) score += shape[j] * work[(start + j) % DAY_SLOTS];
      if (score > bestScore) {
        bestScore = score;
        best = start;
      }
    }
    starts[load.id] = best;
    placed.push(appliance);
    for (let j = 0; j < shape.length; j++) work[(best + j) % DAY_SLOTS] -= shape[j] * SLOT_HOURS;
  }
  return starts;
}

/**
 * The fit at a given set of hours, in cycles per year.
 *
 * @param {number[]} mean
 * @param {number[]} house
 * @param {{id: string, cycles: number, kwh: number}[]} loads
 * @param {import('./schedule.js').Appliance[]} appliances
 * @param {Record<string, number>} starts
 */
function fitAt(mean, house, loads, appliances, starts) {
  const columns = loads.map((load) => cycleColumn(appliances.find((a) => a.id === load.id), starts[load.id]));
  return fitDay(mean, house, columns);
}

/**
 * Every way of giving the appliances each other's hours, keeping only the
 * assignments each appliance's window allows.
 *
 * The wash and the dishwasher have nearly the same shape, so a greedy pass can
 * hand the busier hour to the wrong one and no single move repairs it: the swap
 * needs both appliances to move at once. There are at most six assignments for
 * three appliances, which is cheap enough to try all of them.
 *
 * @param {string[]} ids
 * @param {Record<string, number>} starts
 * @param {import('./schedule.js').Appliance[]} appliances
 * @returns {Record<string, number>[]}
 */
function swaps(ids, starts, appliances) {
  /** @type {Record<string, number>[]} */
  const out = [];
  const hours = ids.map((id) => starts[id]);
  const walk = (left, taken) => {
    if (left.length === 0) {
      /** @type {Record<string, number>} */
      const assignment = {};
      ids.forEach((id, index) => {
        assignment[id] = taken[index];
      });
      out.push(assignment);
      return;
    }
    for (let i = 0; i < hours.length; i++) {
      if (taken.includes(hours[i])) continue;
      walk(left.slice(1), [...taken, hours[i]]);
    }
  };
  walk(ids, []);
  return out.filter((assignment) =>
    ids.every((id) => {
      const appliance = appliances.find((candidate) => candidate.id === id);
      return appliance !== undefined && feasibleStarts(appliance).includes(assignment[id]);
    }),
  );
}

/**
 * How many cycles a household's meter shows a year, and where it runs them.
 *
 * @param {object} input
 * @param {number[]} input.measuredDay the measured year's mean local day, kWh per slot
 * @param {number[]} input.houseDay the model's background mean local day, same units
 * @param {{id: string, cycles: number, kwh: number}[]} input.loads the answers' own loads
 * @param {import('./schedule.js').Appliance[]} [input.appliances]
 * @param {number} [input.days] local days in the year the mean day stands for
 * @returns {{loads: {id: string, cycles: number, kwh: number}[], hours: Record<string, number>, alpha: number, rms: number}}
 */
export function fitCycles({ measuredDay, houseDay, loads, appliances = APPLIANCES, days = 365 }) {
  const known = loads.filter((load) => appliances.some((appliance) => appliance.id === load.id));
  if (known.length === 0) return { loads: [], hours: {}, alpha: 1, rms: 0 };

  let starts = greedyStarts(measuredDay, known, appliances);
  let fit = fitAt(measuredDay, houseDay, known, appliances, starts);

  /** Whether an assignment keeps every cycle to its own quarter-hours. */
  const clean = (assignment) => {
    const placed = known.map((load) => appliances.find((appliance) => appliance.id === load.id));
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        if (overlap(placed[i], assignment[known[i].id], placed[j], assignment[known[j].id])) return false;
      }
    }
    return true;
  };

  // Descend on the residual: each appliance's hour is re-chosen against the
  // other two, which the greedy pass cannot do because it decides them in order.
  const descend = (passes) => {
    for (let pass = 0; pass < passes; pass++) {
      let moved = false;
      for (const load of known) {
        const appliance = appliances.find((candidate) => candidate.id === load.id);
        for (const start of feasibleStarts(appliance)) {
          if (start === starts[load.id]) continue;
          const trial = { ...starts, [load.id]: start };
          if (!clean(trial)) continue;
          const candidate = fitAt(measuredDay, houseDay, known, appliances, trial);
          if (candidate.rms < fit.rms - 1e-12) {
            fit = candidate;
            starts = trial;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  };
  descend(3);

  // Then the swaps the descent cannot reach, and a pass to settle the hours
  // around whichever assignment the fit prefers.
  const ids = known.map((load) => load.id);
  for (const assignment of swaps(ids, starts, appliances)) {
    if (!clean(assignment)) continue;
    const candidate = fitAt(measuredDay, houseDay, known, appliances, assignment);
    if (candidate.rms < fit.rms - 1e-12) {
      fit = candidate;
      starts = assignment;
    }
  }
  descend(1);

  // What the fit can and cannot say. The wash and the dishwasher are counted
  // together and split the way the answers split them; the car keeps its own
  // count, because a charge is an order of magnitude larger than a wash and its
  // shape is not mistakable for the house's.
  const perCycle = known.map((load) => appliances.find((appliance) => appliance.id === load.id).kwh);
  const kwh = known.map((load, index) => fit.cycles[index] * perCycle[index] * days);
  const pair = known.map((load, index) => (load.id === 'ev' ? -1 : index)).filter((index) => index >= 0);
  const alone = known.map((load, index) => (load.id === 'ev' ? index : -1)).filter((index) => index >= 0);
  /** @type {number[]} */
  const energy = known.map(() => 0);
  for (const index of alone) energy[index] = kwh[index];
  const pairEnergy = pair.reduce((sum, index) => sum + kwh[index], 0);
  const pairAnswers = pair.reduce((sum, index) => sum + known[index].kwh, 0);
  for (const index of pair) {
    energy[index] = pairAnswers > 0 ? (pairEnergy * known[index].kwh) / pairAnswers : 0;
  }

  return {
    loads: known.map((load, index) => {
      const cycles = Math.max(0, Math.round(energy[index] / perCycle[index]));
      return { id: load.id, cycles, kwh: cycles * perCycle[index] };
    }),
    hours: starts,
    alpha: fit.alpha,
    rms: fit.rms,
  };
}
