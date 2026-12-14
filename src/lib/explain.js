/**
 * Why every appliance stands where the plan puts it.
 *
 * The plan card says where and how much it saves. This module answers the
 * question a reader asks next, one appliance at a time, and every answer is a
 * number the chart already shows:
 *
 * - **The usual hour it beat.** What the same cycle costs at the time the
 *   household actually uses it, and the price of that quarter-hour against the
 *   chosen one. The difference is the row's saving, and the rows add up to the
 *   plan's own saving — `test/explain.test.js` checks that, so the panel and the
 *   summary above it cannot tell two stories.
 * - **The slot it beat.** The cheapest *other* start that still fits the fuse
 *   with the other loads where the plan puts them. The search in
 *   `src/lib/schedule.js` is a joint optimum, so the chosen start is never dearer
 *   than that alternative: the gap is the price of this placement, not of the
 *   plan.
 * - **What the fuse took away.** When the window's own cheapest start does not
 *   fit under the connection — the wash at 06:00 with the car charging — the row
 *   names that start, the appliance standing in it, and what the detour costs.
 *
 * **The slider is why the comparison is not just money.** At a carbon shadow
 * price the search minimises `price + carbonPrice × intensity`, so the start it
 * picks can be a few grosze dearer than the money-cheapest one and cleaner
 * instead. A panel that compared money alone would then claim the plan "beat" a
 * start that is cheaper, which is false. So the alternative is chosen on the
 * same objective the search used, and when the money and the objective disagree
 * the row says so: *the slider moved it, and this is what it bought.*
 */

import { carbon, kwh, money, num, zlPerMwh } from './format.js';
import { SLOT_HOURS, SLOT_MINUTES, slotLabel } from './prices.js';
import { loadsFor } from './schedule.js';

/**
 * @typedef {object} WhyRow
 * @property {string} id              appliance id
 * @property {string} name            Polish label
 * @property {number} startSlot       where the plan puts the cycle
 * @property {number} usualSlot       where the household runs it without a plan
 * @property {number} slots           length of the cycle
 * @property {number} kwh             energy of one cycle
 * @property {number} cost            PLN for the cycle at `startSlot`, after the roof
 * @property {number} usualCost       PLN for the cycle at `usualSlot`, after the roof
 * @property {number} saving          PLN, `usualCost - cost`
 * @property {number} roofKwh         kWh of the cycle at `startSlot` the roof covers
 * @property {number} carbonPrice     zł per kg the search was willing to pay
 * @property {number} price           PLN/MWh in `startSlot`
 * @property {number} usualPrice      PLN/MWh in `usualSlot`
 * @property {number|null} carbonKg   kg CO2eq of the cycle at `startSlot`
 * @property {number|null} usualCarbonKg
 * @property {number} fuseKw          the connection the row was solved under
 * @property {{slot: number, cost: number, carbonKg: number|null, gap: number}|null} next
 *   the cheapest other feasible start on the search's objective, `gap` in PLN
 * @property {{slot: number, cost: number, carbonKg: number|null, gap: number, by: string[]}|null} blocked
 *   the window's cheapest start when the fuse rules it out, `gap` in PLN, `by`
 *   the other appliances standing in it
 */

/**
 * The explanation of one day's plan: one row per placement, in the order the
 * plan lists them.
 *
 * `naive` is the same cycles at the household's usual times (`planFixed` with
 * `NAIVE_TIMES`), and it is the arm every row is measured against. `carbon` and
 * `carbonPrice` must be the pair the plan was solved with; without them the row
 * compares money alone.
 *
 * `surplusKwh` is the roof's spare energy per slot (`src/lib/roofday.js`), and
 * `prices` is then the tariff's own series, not the discounted one the search
 * minimised: every start is priced by the same rule the bill uses — the roof
 * covers what the cycles drawing in that quarter-hour take, shared in proportion
 * — so a row's cost is its share of what the plan pays, and the rows still add
 * up to the saving above them.
 *
 * @param {object} input
 * @param {ReturnType<import('./schedule.js').planFixed>} input.naive
 * @param {ReturnType<import('./schedule.js').planDay>} input.planned
 * @param {number[]} input.prices              PLN/MWh per slot
 * @param {import('./schedule.js').Appliance[]} input.appliances
 * @param {number} [input.fuseKw]              shared capacity, default unlimited
 * @param {number[]|null} [input.baseline]     kW per slot that cannot move
 * @param {number[]|null} [input.carbon]       g CO2eq/kWh per slot
 * @param {number} [input.carbonPrice]         zł per kg CO2eq, the shadow price
 * @param {number} [input.slotMinutes]
 * @param {import('./dayclock.js').DayClock|null} [input.clock] the day's own wall clock
 * @param {ArrayLike<number>|null} [input.surplusKwh] kWh per slot the roof gives
 * @returns {{rows: WhyRow[], fuseKw: number}}
 */
export function explainDayPlan({
  naive,
  planned,
  prices,
  appliances,
  fuseKw = Infinity,
  baseline = null,
  carbon: intensity = null,
  carbonPrice = 0,
  slotMinutes = SLOT_MINUTES,
  clock = null,
  surplusKwh = null,
}) {
  const n = prices.length;
  if (baseline !== null && baseline.length !== n) {
    throw new Error(`${baseline.length} baseline values for ${n} slots`);
  }
  if (intensity !== null && intensity.length !== n) {
    throw new Error(`${intensity.length} carbon values for ${n} slots`);
  }
  if (surplusKwh !== null && surplusKwh.length !== n) {
    throw new Error(`${surplusKwh.length} surplus values for ${n} slots`);
  }

  const loads = new Map(loadsFor(appliances, slotMinutes, clock).map((load) => [load.id, load]));
  const usual = new Map(naive.placements.map((placement) => [placement.id, placement]));

  const rows = planned.placements.map((placement) => {
    const load = loads.get(placement.id);
    const appliance = appliances.find((candidate) => candidate.id === placement.id);
    const before = usual.get(placement.id);
    if (load === undefined || appliance === undefined) throw new Error(`unknown appliance ${placement.id}`);
    if (before === undefined) throw new Error(`no usual placement for ${placement.id}`);

    // The rest of the house, exactly as the search saw it: the background plus
    // every other load where the plan put it. This placement is left out, which
    // is what lets the row ask where else it could have gone. `otherKwh` is the
    // same thing in kilowatt-hours, because the roof's surplus is shared between
    // whatever draws in a quarter-hour.
    const usage = new Float64Array(n);
    if (baseline !== null) for (let i = 0; i < n; i++) usage[i] = baseline[i];
    const otherKwh = new Float64Array(n);
    for (const other of planned.placements) {
      if (other.id === placement.id) continue;
      const shape = /** @type {{shape: number[]}} */ (loads.get(other.id)).shape;
      addAt(usage, shape, other.startSlot);
      for (let j = 0; j < shape.length; j++) otherKwh[(other.startSlot + j) % n] += shape[j] * SLOT_HOURS;
    }

    let cycleKwh = 0;
    for (const power of load.shape) cycleKwh += power * SLOT_HOURS;

    const chosenKg = placement.carbonKg ?? 0;
    const chosenScore = placement.cost + carbonPrice * chosenKg;

    const slots = load.shape.length;
    const span = load.cyclic ? (load.last - load.first + n) % n : load.last - load.first;
    if (span < slots) throw new Error(`${placement.id}: a ${slots}-slot cycle does not fit its window`);

    /** @type {{slot: number, cost: number, carbonKg: number|null, gap: number}|null} */
    let next = null;
    let nextScore = Infinity;
    /** @type {{slot: number, cost: number, carbonKg: number|null, gap: number, by: string[]}|null} */
    let blocked = null;
    /** @type {{slot: number, cost: number, carbonKg: number|null, score: number}|null} */
    let bestFree = null;
    let chosenRoof = 0;

    for (let offset = 0; offset + slots <= span; offset++) {
      const start = load.cyclic ? (load.first + offset) % n : load.first + offset;
      let cost = 0;
      let grams = 0;
      let roofKwh = 0;
      for (let j = 0; j < slots; j++) {
        const index = (start + j) % n;
        const energy = load.shape[j] * SLOT_HOURS;
        // The roof covers what the cycles drawing here take, up to the surplus,
        // and this cycle pays for its share of the rest — the same rule as the
        // bill (`billRoofed`), so the rows add up to it.
        const draw = otherKwh[index] + energy;
        const covered = surplusKwh === null || draw <= 0 ? 0 : Math.min(Math.max(0, surplusKwh[index]), draw);
        const bought = energy - (draw > 0 ? (energy / draw) * covered : 0);
        roofKwh += energy - bought;
        cost += bought * (prices[index] / 1000);
        if (intensity !== null) grams += energy * intensity[index];
      }
      const carbonKg = intensity === null ? null : grams / 1000;
      const score = cost + carbonPrice * (carbonKg ?? 0);

      if (bestFree === null || score < bestFree.score) bestFree = { slot: start, cost, carbonKg, score };
      if (start === placement.startSlot) {
        chosenRoof = roofKwh;
        continue;
      }
      if (!fitsAt(usage, load.shape, start, fuseKw)) continue;
      if (score < nextScore) {
        nextScore = score;
        next = { slot: start, cost, carbonKg, gap: score - chosenScore };
      }
    }

    // The window's cheapest start, when the connection is what keeps the cycle
    // out of it. The appliances standing there are named, because "the fuse" is
    // an abstraction and the car charging at 06:00 is not. A start that fits is
    // not the fuse's doing, even when the plan did not take it: the search
    // minimises the whole day, so one cycle can stand somewhere dearer because
    // another gains more — which the `next` branch describes.
    if (
      bestFree !== null &&
      bestFree.slot !== placement.startSlot &&
      bestFree.score < chosenScore - 1e-9 &&
      !fitsAt(usage, load.shape, bestFree.slot, fuseKw)
    ) {
      const standing = new Set(Array.from({ length: slots }, (_, j) => (bestFree.slot + j) % n));
      const by = planned.placements
        .filter((other) => {
          if (other.id === placement.id) return false;
          for (let j = 0; j < other.slots; j++) if (standing.has((other.startSlot + j) % n)) return true;
          return false;
        })
        .map((other) => other.name);
      let backgroundKw = 0;
      if (baseline !== null) for (const slot of standing) if (baseline[slot] > backgroundKw) backgroundKw = baseline[slot];
      blocked = {
        slot: bestFree.slot,
        cost: bestFree.cost,
        carbonKg: bestFree.carbonKg,
        gap: placement.cost - bestFree.cost,
        by,
        backgroundKw,
      };
    }

    return {
      id: placement.id,
      name: placement.name,
      startSlot: placement.startSlot,
      usualSlot: before.startSlot,
      slots,
      kwh: cycleKwh,
      cost: placement.cost,
      usualCost: before.cost,
      saving: before.cost - placement.cost,
      roofKwh: chosenRoof,
      carbonPrice,
      price: prices[placement.startSlot],
      usualPrice: prices[before.startSlot],
      carbonKg: placement.carbonKg,
      usualCarbonKg: before.carbonKg,
      fuseKw,
      next,
      blocked,
    };
  });

  return { rows, fuseKw };
}

/**
 * One row's sentence: the price at both hours, what the cycle costs at each, and
 * the alternative it beat — or the one the fuse took away.
 *
 * The copy lives here rather than in the page so a test can print it, and so the
 * panel cannot word the fuse differently from the search that obeyed it. `label`
 * is the day's own clock, because a slot index is a time only on a uniform day.
 *
 * @param {WhyRow} row
 * @param {(slot: number) => string} [label]
 * @returns {string}
 */
export function describeRow(row, label = slotLabel) {
  const start = label(row.startSlot);
  const usual = label(row.usualSlot);

  if (row.startSlot === row.usualSlot) {
    return `O ${start} plan nie ma nic do zmiany: to zwykła godzina i zarazem najtańsza, która mieści się pod przyłączem.`;
  }

  const parts = [];
  if (row.roofKwh > 0.005) {
    // The roof is why this hour is cheap, so it is what the row names: a price
    // of zero on the chart is not a tariff, and the coverage is the number a
    // reader can check against their own roof.
    const covered =
      row.roofKwh >= row.kwh - 0.005 ? `cały cykl (${kwh(row.kwh)})` : `${kwh(row.roofKwh)} z ${kwh(row.kwh)}`;
    parts.push(
      `Dach pokrywa ${covered} o ${start}, więc cykl kosztuje ${money(row.cost)} zamiast ${money(row.usualCost)} o ${usual}.`,
    );
  } else {
    const price = `Cena ${zlPerMwh(row.price)} o ${start} zamiast ${zlPerMwh(row.usualPrice)} o ${usual}`;
    const cost =
      row.carbonKg === null || row.usualCarbonKg === null
        ? `cykl kosztuje ${money(row.cost)} zamiast ${money(row.usualCost)}`
        : `cykl kosztuje ${money(row.cost)} zamiast ${money(row.usualCost)} i emituje ${carbon(row.carbonKg)} zamiast ${carbon(row.usualCarbonKg)}`;
    parts.push(`${price}; ${cost}.`);
  }

  if (row.blocked !== null) {
    const at = label(row.blocked.slot);
    const detour =
      row.blocked.gap < -0.005 ? `${money(-row.blocked.gap)} taniej` : row.blocked.gap > 0.005 ? `${money(row.blocked.gap)} drożej` : 'w tej samej cenie';
    if (row.blocked.by.length === 0) {
      parts.push(
        `Najtańsza godzina w oknie, ${at}, nie mieści się pod przyłączem ${num(row.fuseKw)} kW: samo tło domu ` +
          `pobiera tam ${num(row.blocked.backgroundKw)} kW. Plan bierze ${start}, ${detour}.`,
      );
    } else {
      const who = row.blocked.by.map((name) => name.toLowerCase()).join(' i ');
      const verb = row.blocked.by.length > 1 ? 'stoją tam' : 'stoi tam';
      parts.push(
        `Najtańsza godzina w oknie, ${at}, jest zajęta: ${verb} ${who} — dom przekroczyłby tam przyłącze ` +
          `${num(row.fuseKw)} kW — więc plan bierze ${start}, ${detour}.`,
      );
    }
  } else if (row.next !== null) {
    const at = label(row.next.slot);
    const grams = (row.next.carbonKg ?? 0) - (row.carbonKg ?? 0);
    if (row.next.cost < row.cost - 0.005 && row.carbonPrice > 0 && grams > 0.005) {
      // The shadow price moved the cycle: the alternative is cheaper in złoty and
      // dirtier, and the slider is the reason the plan did not take it.
      parts.push(
        `Suwak przesunął ten cykl z ${at}: tam kosztowałby ${money(row.next.cost)} zamiast ${money(row.cost)}, ` +
          `ale wyemitowałby ${carbon(grams)} więcej.`,
      );
    } else if (row.next.cost < row.cost - 0.005) {
      // The alternative is cheaper and the slider is not paying for grams, so the
      // reason is the joint optimum: the search minimises the whole day, and the
      // fuse and a roof's surplus are shared, so one cycle can stand dearer when
      // another gains more. The roof makes this visible often enough to be worth
      // a sentence: a quarter-hour of sun is one wash, not two.
      parts.push(
        `O ${at} ten cykl sam kosztowałby ${money(row.next.cost)} zamiast ${money(row.cost)} — ale plan ` +
          'przesuwa wszystkie cykle razem, więc jeden stoi czasem drożej, gdy drugi zyskuje więcej.',
      );
    } else if (row.next.cost - row.cost < 0.005) {
      parts.push(`Z pozostałych godzin ${at} kosztuje tyle samo.`);
    } else {
      parts.push(`Z pozostałych godzin najtańsza jest ${at} — ${money(row.next.cost - row.cost)} drożej.`);
    }
  } else {
    parts.push('To jedyna godzina w oknie, która mieści się pod przyłączem.');
  }

  return parts.join(' ');
}

/**
 * @param {Float64Array} usage
 * @param {number[]} shape
 * @param {number} start
 */
function addAt(usage, shape, start) {
  const n = usage.length;
  for (let j = 0; j < shape.length; j++) usage[(start + j) % n] += shape[j];
}

/**
 * @param {Float64Array} usage
 * @param {number[]} shape
 * @param {number} start
 * @param {number} fuseKw
 * @returns {boolean}
 */
function fitsAt(usage, shape, start, fuseKw) {
  const n = usage.length;
  for (let j = 0; j < shape.length; j++) {
    if (usage[(start + j) % n] + shape[j] > fuseKw + 1e-9) return false;
  }
  return true;
}
