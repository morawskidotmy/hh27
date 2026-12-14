/**
 * Where to run the flexible loads: a wash, a dishwasher, a car.
 *
 * Three things make this a scheduler rather than a sort:
 *
 * - **A deadline.** The wash must finish by 23:00 and the car must be full by
 *   07:00, so a load is a contiguous run of slots inside a window, not a
 *   quantity of energy to spread wherever it is cheapest. A window whose end is
 *   earlier on the clock than its start wraps past midnight, which is how the
 *   car's night works; `docs/DECISIONS.md` records the prototype that clamped it
 *   to midnight and charged the car at the evening peak.
 * - **A shared fuse.** Every load draws from the same connection, together with
 *   the rest of the house. Placing each load in its own cheapest hour ignores
 *   that, and two loads in the same hour can exceed the fuse even when each one
 *   alone would not. The scheduler therefore tracks the power in every slot, the
 *   household's background included, and never lets the sum pass `fuseKw`.
 * - **An exact answer.** The search is a depth-first walk over each load's
 *   feasible starts, cheapest first, with a bound of the remaining loads' own
 *   cheapest costs. It returns the cheapest combination that breaks neither the
 *   window nor the fuse, not an approximation, and it does so in microseconds
 *   for the three loads a household has. `docs/DECISIONS.md` says why: a
 *   persistence-forecast MPC was measured at 99.2% of perfect foresight
 *   (arXiv:2609.14776), so the last percent is not worth losing the ability to
 *   explain a placement.
 *
 * A load's energy is stated as one cycle — 0.9 kWh for an eco wash, 1 kWh for a
 * dishwasher, 18 kWh for a night of charging — and its shape is a short peak
 * (the heater, the charger) followed by the rest of the cycle at a low constant
 * power. The peak is what the fuse sees; the energy is what the bill sees. Both
 * come from `docs/DECISIONS.md`, where the arithmetic behind each figure sits.
 */

import { SLOT_HOURS, SLOT_MINUTES, slotOfTime } from './prices.js';

/**
 * @typedef {object} Appliance
 * @property {string} id            stable key
 * @property {string} name          Polish label shown in the UI
 * @property {number} kwh           energy of one cycle
 * @property {number} peakKw        power during the first `peakMinutes` of the cycle
 * @property {number} peakMinutes   how long the peak lasts
 * @property {number} minutes       length of the whole cycle
 * @property {string} earliest      earliest start, "HH:MM"
 * @property {string} latest        latest finish, "HH:MM"
 */

/** @type {Appliance[]} */
export const APPLIANCES = [
  { id: 'washing', name: 'Pralka', kwh: 0.9, peakKw: 2.0, peakMinutes: 15, minutes: 120, earliest: '06:00', latest: '23:00' },
  { id: 'dishwasher', name: 'Zmywarka', kwh: 1.0, peakKw: 1.8, peakMinutes: 15, minutes: 90, earliest: '06:00', latest: '23:00' },
  { id: 'ev', name: 'Samochód elektryczny', kwh: 18, peakKw: 7.4, peakMinutes: 150, minutes: 150, earliest: '17:00', latest: '07:00' },
];

/**
 * The times a household without a plan tends to use: the wash after dinner, the
 * dishwasher after that, the car as soon as it comes home. This is the arm every
 * saving is measured against for a household known only from its answers, and the
 * one the audit keeps fixed. A household that uploaded a meter replaces it with
 * the hours the meter shows (`backgroundYear(...).hours`).
 *
 * @type {Record<string, string>}
 */
export const NAIVE_TIMES = { washing: '19:00', dishwasher: '20:00', ev: '18:00' };

/**
 * The power a load draws in each quarter-hour of its cycle, in kW.
 *
 * The first `peakMinutes` run at `peakKw`; the rest of the cycle carries what is
 * left of the cycle's energy at a constant power. If the peak alone would use
 * more than the cycle's energy, the peak is scaled down instead of inventing a
 * negative remainder — which is what the car needs, since its charger runs at
 * full power until the battery is full.
 *
 * @param {Appliance} appliance
 * @param {number} [slotMinutes]
 * @returns {number[]} kW per slot
 */
export function loadShape(appliance, slotMinutes = SLOT_MINUTES) {
  const slots = Math.round(appliance.minutes / slotMinutes);
  if (!(slots > 0)) throw new Error(`${appliance.id}: a cycle needs at least one slot`);
  if (!(appliance.kwh > 0)) throw new Error(`${appliance.id}: a cycle needs energy`);

  const slotHours = slotMinutes / 60;
  const peakSlots = Math.min(slots, Math.max(1, Math.round((appliance.peakMinutes ?? 0) / slotMinutes)));
  const peakEnergy = appliance.peakKw * peakSlots * slotHours;
  const shape = new Array(slots).fill(0);

  if (peakEnergy >= appliance.kwh) {
    const power = appliance.kwh / (peakSlots * slotHours);
    for (let i = 0; i < peakSlots; i++) shape[i] = power;
    return shape;
  }

  for (let i = 0; i < peakSlots; i++) shape[i] = appliance.peakKw;
  const rest = (appliance.kwh - peakEnergy) / ((slots - peakSlots) * slotHours);
  for (let i = peakSlots; i < slots; i++) shape[i] = rest;
  return shape;
}

/**
 * The slots an appliance may run in, as the scheduler takes them.
 *
 * `clock` is the day's own wall clock (`src/lib/dayclock.js`), and it is what
 * makes the window a time rather than an index: on the spring-forward day the
 * wash's 06:00 is slot 20, not slot 24, and the car's 07:00 is slot 24, not 28.
 * Without it the arithmetic is the uniform 96-slot day the bundled data uses.
 *
 * @param {Appliance} appliance
 * @param {number} [slotMinutes]
 * @param {import('./dayclock.js').DayClock|null} [clock]
 * @returns {{slots: number, earliestSlot: number, latestEndSlot: number, cyclic: boolean}}
 */
export function loadWindow(appliance, slotMinutes = SLOT_MINUTES, clock = null) {
  const slots = Math.round(appliance.minutes / slotMinutes);
  const earliestSlot = clock === null ? slotOfTime(appliance.earliest, slotMinutes) : clock.slotAt(appliance.earliest);
  const latestSlot = clock === null ? slotOfTime(appliance.latest, slotMinutes) : clock.slotAt(appliance.latest);
  const daySlots = clock === null ? Math.round((24 * 60) / slotMinutes) : clock.slots;

  // A window whose deadline is earlier on the clock than its start wraps past
  // midnight, like an electric car that can charge from 17:00 until 07:00.
  const cyclic = latestSlot <= earliestSlot;

  return { slots, earliestSlot, latestEndSlot: latestSlot || daySlots, cyclic };
}

/**
 * @typedef {object} Load
 * @property {string} id
 * @property {string} name
 * @property {number[]} shape     kW per slot of the run
 * @property {number} first       earliest start slot
 * @property {number} last        latest end slot (exclusive); ignored when cyclic
 * @property {boolean} [cyclic]   the run wraps past the end of the series
 */

/**
 * @typedef {object} Placement
 * @property {string} id
 * @property {string} name
 * @property {number} startSlot
 * @property {number} slots
 * @property {number} kwh
 * @property {number} peakKw
 * @property {number} cost        PLN, energy only
 * @property {number|null} carbonKg  kg CO2eq the cycle emits, null without a carbon series
 */

/**
 * The cheapest placement of every load that fits both its window and the fuse.
 *
 * `baseline[i]` is the household's power in slot *i* that the plan cannot move —
 * everything except these loads. It counts against the fuse and not against the
 * bill, because it is the same in every plan.
 *
 * **Two objectives.** By default the search minimises the bill. Give it a
 * `carbon` series (g CO2eq/kWh per slot) and a `carbonPrice` (zł per kg) and it
 * minimises the bill *plus* what the slot's grams are worth at that shadow
 * price — the objective is `prices[i] + carbonPrice × carbon[i]`, and because the
 * price is PLN/MWh and the intensity g/kWh, that sum needs no conversion. The
 * search stays exact for the blended objective, and the money and the kilograms
 * of the answer are still reported separately, so a slider can move the plan
 * without either number losing its meaning. `docs/DECISIONS.md` has the units
 * and why the slider is a shadow price rather than a weighted score.
 *
 * **Which price the search minimises.** `prices` is the exchange price and it is
 * what `cost` reports; `objective`, when given, is what the search minimises
 * instead. They differ when the bill a plan has to lower is not the exchange
 * price alone: a zone tariff charges its own energy price and its own network
 * charge per zone, and G14dynamic charges a network class that has nothing to do
 * with the exchange at all. `marginalPricesFor` in `tariff.js` builds that series,
 * and a plan solved on it is the cheapest bill for that tariff, while `cost` stays
 * comparable across tariffs because it is still the energy at the exchange price.
 *
 * Returns `feasible: false` and no placements when no combination fits, which is
 * a fact about the household's connection that the caller must show rather than
 * hide.
 *
 * @param {object} input
 * @param {number[]} input.prices          PLN/MWh per slot, the exchange price
 * @param {Load[]} input.loads
 * @param {number} [input.fuseKw]          shared capacity, default unlimited
 * @param {number[]|null} [input.baseline] kW per slot that cannot move
 * @param {number} [input.slotMinutes]
 * @param {number[]|null} [input.carbon]   g CO2eq/kWh per slot, the second axis
 * @param {number} [input.carbonPrice]     zł per kg CO2eq, the shadow price
 * @param {number[]|null} [input.objective] PLN/MWh per slot the search minimises, default `prices`
 * @returns {{placements: Placement[], cost: number, kwh: number, peakKw: number, carbonKg: number|null, feasible: boolean}}
 */
export function schedule({
  prices,
  loads,
  fuseKw = Infinity,
  baseline = null,
  slotMinutes = SLOT_MINUTES,
  carbon = null,
  carbonPrice = 0,
  objective = null,
}) {
  const n = prices.length;
  if (baseline !== null && baseline.length !== n) {
    throw new Error(`${baseline.length} baseline values for ${n} slots`);
  }
  if (carbon !== null && carbon.length !== n) {
    throw new Error(`${carbon.length} carbon values for ${n} slots`);
  }
  if (objective !== null && objective.length !== n) {
    throw new Error(`${objective.length} objective values for ${n} slots`);
  }
  if (carbon === null && carbonPrice !== 0) {
    throw new Error('a carbon price needs the carbon series it prices');
  }

  // What the search minimises, in PLN/MWh. Equal to `prices` when there is only
  // one objective, so the single-objective path allocates nothing.
  const base = objective ?? prices;
  const blended = carbon === null || carbonPrice === 0 ? base : base.map((price, i) => price + carbonPrice * carbon[i]);

  if (loads.length === 0) {
    return { placements: [], cost: 0, kwh: 0, peakKw: peakOf(baseline), carbonKg: carbon === null ? null : 0, feasible: true };
  }

  const usage = new Float64Array(n);
  if (baseline !== null) for (let i = 0; i < n; i++) usage[i] = baseline[i];

  const candidates = loads.map((load) => candidatesFor(load, prices, blended, carbon, slotMinutes));

  // Fewest feasible starts first: the most constrained load prunes the most.
  const order = loads.map((_, index) => index).sort((a, b) => candidates[a].length - candidates[b].length);

  // The sum of each remaining load's own cheapest start is a lower bound on
  // what is left to pay, so a branch that already costs more is abandoned.
  const bound = new Float64Array(order.length + 1);
  for (let k = order.length - 1; k >= 0; k--) bound[k] = bound[k + 1] + candidates[order[k]][0].score;

  /** @type {({start: number, cost: number, score: number, carbonKg: number|null}|undefined)[]} */
  const chosen = new Array(loads.length);
  /** @type {({start: number, cost: number, score: number, carbonKg: number|null}|undefined)[] | null} */
  let bestPick = null;
  let best = Infinity;
  let bestCarbon = Infinity;

  /**
   * Depth-first over each load's feasible starts. A complete assignment is kept
   * when its objective is lower than the best so far, or equal with fewer grams:
   * a plan that costs the same at the shadow price may as well be the cleaner
   * one, and the tie-break is what makes the plan move monotonically as the
   * slider does.
   *
   * @param {number} k
   * @param {number} score
   * @param {number} grams
   */
  const search = (k, score, grams) => {
    if (k === order.length) {
      if (score < best || (score === best && grams < bestCarbon)) {
        best = score;
        bestCarbon = grams;
        bestPick = chosen.slice();
      }
      return;
    }

    const index = order[k];
    const load = loads[index];
    const list = candidates[index];
    const slack = bound[k + 1];
    // Without a carbon series nothing breaks a tie — the leaf keeps a plan only
    // when it is cheaper, or equally cheap with fewer grams — so an equal score is
    // pruned instead of explored. That is what keeps a zone tariff fast: G12w
    // charges every off-peak quarter-hour the same price, so a wash has sixty
    // starts with an identical score and only the first has to be tried.
    const tieWins = carbon !== null;

    for (const candidate of list) {
      const reachable = score + candidate.score + slack;
      if (tieWins ? reachable > best : reachable >= best) break;
      if (!fits(usage, load.shape, candidate.start, fuseKw)) continue;

      add(usage, load.shape, candidate.start, 1);
      const previous = chosen[index];
      chosen[index] = candidate;
      search(k + 1, score + candidate.score, grams + (candidate.carbonKg ?? 0));
      chosen[index] = previous;
      add(usage, load.shape, candidate.start, -1);
    }
  };

  search(0, 0, 0);

  if (bestPick === null) {
    return { placements: [], cost: Infinity, kwh: 0, peakKw: peakOf(baseline), carbonKg: carbon === null ? null : Infinity, feasible: false };
  }

  const placements = loads.map((load, index) => {
    const candidate = /** @type {{start: number, cost: number, score: number, carbonKg: number|null}} */ (bestPick[index]);
    let kwh = 0;
    let peakKw = 0;
    for (const power of load.shape) {
      kwh += power * SLOT_HOURS;
      if (power > peakKw) peakKw = power;
    }
    return {
      id: load.id,
      name: load.name,
      startSlot: candidate.start,
      slots: load.shape.length,
      kwh,
      peakKw,
      cost: candidate.cost,
      carbonKg: candidate.carbonKg,
    };
  });

  // The peak the connection sees, after the plan.
  const usageAfter = new Float64Array(n);
  if (baseline !== null) for (let i = 0; i < n; i++) usageAfter[i] = baseline[i];
  for (let index = 0; index < loads.length; index++) add(usageAfter, loads[index].shape, placements[index].startSlot, 1);

  return {
    placements,
    // The money, not the objective: with a carbon price in play the search
    // minimised a blend, and the household still pays złoty.
    cost: placements.reduce((sum, placement) => sum + placement.cost, 0),
    kwh: placements.reduce((sum, placement) => sum + placement.kwh, 0),
    peakKw: peakOf(usageAfter),
    carbonKg: carbon === null ? null : placements.reduce((sum, placement) => sum + (placement.carbonKg ?? 0), 0),
    feasible: true,
  };
}

/**
 * Every start a load could take, with what it would cost there and what it would
 * score on the objective, cheapest first.
 *
 * The two numbers differ only when a carbon price is in play: `cost` is the
 * money the household pays and `score` is the objective the search minimises.
 *
 * @param {Load} load
 * @param {number[]} prices
 * @param {number[]} objective
 * @param {number[]|null} carbon
 * @param {number} slotMinutes
 * @returns {{start: number, cost: number, score: number, carbonKg: number|null}[]}
 */
function candidatesFor(load, prices, objective, carbon, slotMinutes) {
  const n = prices.length;
  const slots = load.shape.length;
  const cyclic = load.cyclic === true;
  const span = cyclic ? (load.last - load.first + n) % n : load.last - load.first;
  if (span < slots) throw new Error(`${load.id}: a ${slots}-slot cycle does not fit its window`);

  const priced = objective !== prices;
  const list = [];
  for (let offset = 0; offset + slots <= span; offset++) {
    const start = cyclic ? (load.first + offset) % n : load.first + offset;
    let cost = 0;
    let score = 0;
    let grams = 0;
    for (let j = 0; j < slots; j++) {
      const index = (start + j) % n;
      const energy = load.shape[j] * SLOT_HOURS;
      cost += energy * (prices[index] / 1000);
      score += energy * (objective[index] / 1000);
      if (carbon !== null) grams += energy * carbon[index];
    }
    list.push({ start, cost, score, carbonKg: carbon === null ? null : grams / 1000 });
  }

  if (priced) list.sort((a, b) => a.score - b.score || a.start - b.start);
  else list.sort((a, b) => a.cost - b.cost || a.start - b.start);
  return list;
}

/**
 * @param {Float64Array} usage
 * @param {number[]} shape
 * @param {number} start
 * @param {number} fuseKw
 * @returns {boolean}
 */
function fits(usage, shape, start, fuseKw) {
  const n = usage.length;
  // A tolerance of a thousandth of a watt: the sum of a few floats is noise, not
  // a household drawing more than its fuse.
  for (let j = 0; j < shape.length; j++) {
    if (usage[(start + j) % n] + shape[j] > fuseKw + 1e-9) return false;
  }
  return true;
}

/**
 * @param {Float64Array} usage
 * @param {number[]} shape
 * @param {number} start
 * @param {1|-1} sign
 */
function add(usage, shape, start, sign) {
  const n = usage.length;
  for (let j = 0; j < shape.length; j++) usage[(start + j) % n] += sign * shape[j];
}

/**
 * @param {number[]|null} values
 * @returns {number}
 */
function peakOf(values) {
  if (values === null) return 0;
  let peak = 0;
  for (const value of values) if (value > peak) peak = value;
  return peak;
}

/**
 * The loads a day's prices and a household's fuse take, from the appliances the
 * interface lets a person tick.
 *
 * @param {Appliance[]} appliances
 * @param {number} [slotMinutes]
 * @param {import('./dayclock.js').DayClock|null} [clock] the day's own clock
 * @returns {Load[]}
 */
export function loadsFor(appliances, slotMinutes = SLOT_MINUTES, clock = null) {
  return appliances.map((appliance) => {
    const window = loadWindow(appliance, slotMinutes, clock);
    return {
      id: appliance.id,
      name: appliance.name,
      shape: loadShape(appliance, slotMinutes),
      first: window.earliestSlot,
      last: window.latestEndSlot,
      cyclic: window.cyclic,
    };
  });
}

/**
 * The cheapest feasible plan for a day, with the household's fuse.
 *
 * `clock` is the day's own wall clock, and it is optional: the bundled day is a
 * uniform 24 hours and needs none, a published day that changes the clocks does.
 *
 * @param {number[]} prices
 * @param {Appliance[]} [appliances]
 * @param {{fuseKw?: number, baseline?: number[]|null, slotMinutes?: number, carbon?: number[]|null, carbonPrice?: number, clock?: import('./dayclock.js').DayClock|null}} [options]
 * @returns {{placements: Placement[], cost: number, kwh: number, peakKw: number, carbonKg: number|null, feasible: boolean}}
 */
export function planDay(prices, appliances = APPLIANCES, options = {}) {
  return schedule({
    prices,
    loads: loadsFor(appliances, options.slotMinutes ?? SLOT_MINUTES, options.clock ?? null),
    fuseKw: options.fuseKw ?? Infinity,
    baseline: options.baseline ?? null,
    slotMinutes: options.slotMinutes ?? SLOT_MINUTES,
    carbon: options.carbon ?? null,
    carbonPrice: options.carbonPrice ?? 0,
  });
}

/**
 * The same loads at the times a household actually uses, which is the arm every
 * saving is measured against. No fuse is enforced: the usual times are the
 * status quo, and whether they fit the connection is a finding, not a constraint
 * the household already obeys.
 *
 * `times` is `NAIVE_TIMES` for a household known only from its answers, and
 * `backgroundYear(...).hours` for one that uploaded a meter — there the
 * household's own hours are known, and they are what a saving has to be
 * measured against.
 *
 * @param {number[]} prices
 * @param {Record<string, string>} times appliance id -> "HH:MM"
 * @param {Appliance[]} [appliances]
 * @param {{baseline?: number[]|null, slotMinutes?: number, carbon?: number[]|null, clock?: import('./dayclock.js').DayClock|null}} [options]
 * @returns {{placements: Placement[], cost: number, kwh: number, peakKw: number, carbonKg: number|null, feasible: boolean}}
 */
export function planFixed(prices, times, appliances = APPLIANCES, options = {}) {
  const slotMinutes = options.slotMinutes ?? SLOT_MINUTES;
  const clock = options.clock ?? null;
  const baseline = options.baseline ?? null;
  const carbon = options.carbon ?? null;
  const n = prices.length;
  if (carbon !== null && carbon.length !== n) throw new Error(`${carbon.length} carbon values for ${n} slots`);
  const usage = new Float64Array(n);
  if (baseline !== null) for (let i = 0; i < n; i++) usage[i] = baseline[i];

  const placements = appliances.map((appliance) => {
    const shape = loadShape(appliance, slotMinutes);
    const hhmm = times[appliance.id] ?? appliance.earliest;
    const startSlot = clock === null ? slotOfTime(hhmm, slotMinutes) : clock.slotAt(hhmm);
    let cost = 0;
    let kwh = 0;
    let peakKw = 0;
    let grams = 0;
    for (let j = 0; j < shape.length; j++) {
      const index = (startSlot + j) % n;
      cost += shape[j] * SLOT_HOURS * (prices[index] / 1000);
      kwh += shape[j] * SLOT_HOURS;
      if (shape[j] > peakKw) peakKw = shape[j];
      if (carbon !== null) grams += shape[j] * SLOT_HOURS * carbon[index];
      usage[index] += shape[j];
    }
    return {
      id: appliance.id,
      name: appliance.name,
      startSlot,
      slots: shape.length,
      kwh,
      peakKw,
      cost,
      carbonKg: carbon === null ? null : grams / 1000,
    };
  });

  return {
    placements,
    cost: placements.reduce((sum, placement) => sum + placement.cost, 0),
    kwh: placements.reduce((sum, placement) => sum + placement.kwh, 0),
    peakKw: peakOf(usage),
    carbonKg: carbon === null ? null : placements.reduce((sum, placement) => sum + (placement.carbonKg ?? 0), 0),
    feasible: true,
  };
}

/**
 * Check a plan the way a juror would: recompute every placement's power from its
 * appliance and look for a slot that overruns its window or the fuse. The
 * scheduler does not call this; the tests do, so the check is independent of the
 * search that produced the plan.
 *
 * @param {Placement[]} placements
 * @param {Appliance[]} appliances
 * @param {{baseline?: number[]|null, fuseKw?: number, slotMinutes?: number, slots?: number, clock?: import('./dayclock.js').DayClock|null}} [options]
 * @returns {{deadline: number, capacity: number, peakKw: number}}
 */
export function checkPlan(placements, appliances, options = {}) {
  const slotMinutes = options.slotMinutes ?? SLOT_MINUTES;
  const clock = options.clock ?? null;
  const fuseKw = options.fuseKw ?? Infinity;
  const baseline = options.baseline ?? null;
  const n = baseline?.length ?? options.slots;
  if (!Number.isInteger(n) || n <= 0) throw new Error('checkPlan needs the length of the series');
  const usage = new Array(n).fill(0);
  if (baseline !== null) for (let i = 0; i < n; i++) usage[i] = baseline[i];

  let deadline = 0;
  for (const placement of placements) {
    const appliance = appliances.find((candidate) => candidate.id === placement.id);
    if (appliance === undefined) throw new Error(`unknown appliance ${placement.id}`);
    const window = loadWindow(appliance, slotMinutes, clock);
    const span = window.cyclic ? (window.latestEndSlot - window.earliestSlot + n) % n : window.latestEndSlot - window.earliestSlot;
    const offset = (placement.startSlot - window.earliestSlot + n) % n;
    if (offset + placement.slots > span) deadline++;

    const shape = loadShape(appliance, slotMinutes);
    for (let j = 0; j < shape.length; j++) usage[(placement.startSlot + j) % n] += shape[j];
  }

  let capacity = 0;
  for (const value of usage) if (value > fuseKw + 1e-9) capacity++;

  return { deadline, capacity, peakKw: peakOf(usage) };
}

/**
 * The connection a household's answers imply, in kW.
 *
 * A flat in a block has a single-phase 25 A connection, 5.75 kW, and a house a
 * three-phase 16 A one, 11 kW. A car needs a charger, and a charger is why
 * households with one upgrade to a three-phase connection: 11 kW is also the
 * smallest connection a 7.4 kW charger is usually installed on. Both figures are
 * stated assumptions, not measurements, and the interface prints the one it used.
 *
 * @param {{building?: 'flat'|'house', car?: 'none'|'plugin'|'ev'}} answers
 * @returns {number} kW
 */
export function connectionKw(answers) {
  if (answers.car !== undefined && answers.car !== 'none') return 11;
  return answers.building === 'house' ? 11 : 5.75;
}
