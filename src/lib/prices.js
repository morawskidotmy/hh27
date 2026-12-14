/**
 * Price series helpers.
 *
 * A price series is a flat array of PLN/MWh values, one per slot. The bundled
 * data uses 15-minute slots (96 per day), which is the resolution of the Polish
 * day-ahead market (RCE) and of dynamic retail contracts built on it.
 */

/** Minutes covered by one slot. */
export const SLOT_MINUTES = 15;

/** Energy carried by one slot at 1 kW, in kWh. */
export const SLOT_HOURS = SLOT_MINUTES / 60;

/**
 * @typedef {object} PriceStats
 * @property {number} min      lowest price in PLN/MWh
 * @property {number} max      highest price in PLN/MWh
 * @property {number} mean     arithmetic mean in PLN/MWh
 * @property {number} minSlot  index of the lowest slot
 * @property {number} maxSlot  index of the highest slot
 */

/**
 * @param {number[]} prices
 * @returns {PriceStats}
 */
export function priceStats(prices) {
  if (prices.length === 0) throw new Error('empty price series');

  let min = prices[0];
  let max = prices[0];
  let minSlot = 0;
  let maxSlot = 0;
  let sum = 0;

  for (let i = 0; i < prices.length; i++) {
    const p = prices[i];
    sum += p;
    if (p < min) {
      min = p;
      minSlot = i;
    }
    if (p > max) {
      max = p;
      maxSlot = i;
    }
  }

  return { min, max, mean: sum / prices.length, minSlot, maxSlot };
}

/**
 * Cost in PLN of running `powerKw` for `slots` consecutive slots starting at
 * `startSlot`. Prices are PLN/MWh, so they are converted to PLN/kWh.
 *
 * With `cyclic`, slot indices wrap past the end of the series, which is how a
 * window such as 17:00-07:00 crosses midnight.
 *
 * @param {number[]} prices
 * @param {number} startSlot
 * @param {number} slots
 * @param {number} powerKw
 * @param {boolean} [cyclic]
 * @returns {number}
 */
export function windowCost(prices, startSlot, slots, powerKw, cyclic = false) {
  const n = prices.length;
  let cost = 0;
  for (let i = startSlot; i < startSlot + slots; i++) {
    cost += (prices[cyclic ? i % n : i] / 1000) * powerKw * SLOT_HOURS;
  }
  return cost;
}

/**
 * The cheapest place to run a load of `slots` consecutive slots, inside the
 * load's window. A non-cyclic window is `[earliestSlot, latestEndSlot)`; a
 * cyclic one starts at `earliestSlot`, wraps past midnight, and ends at
 * `latestEndSlot`.
 *
 * @param {number[]} prices
 * @param {{slots: number, powerKw: number, earliestSlot: number, latestEndSlot: number, cyclic?: boolean}} load
 * @returns {{startSlot: number, cost: number}}
 */
export function cheapestWindow(prices, load) {
  const { slots, powerKw, earliestSlot, latestEndSlot, cyclic = false } = load;
  const n = prices.length;

  if (slots <= 0) throw new Error('slots must be positive');
  if (!cyclic && (earliestSlot < 0 || latestEndSlot - slots > n - slots)) {
    throw new Error('load does not fit inside the series');
  }

  let bestStart = earliestSlot;
  let bestCost = Infinity;

  if (cyclic) {
    // How many slots the window covers, counting the wrap past midnight.
    const span = (latestEndSlot - earliestSlot + n) % n;
    const lastOffset = span - slots;
    if (lastOffset < 0) throw new Error('empty scheduling window');

    for (let offset = 0; offset <= lastOffset; offset++) {
      const start = (earliestSlot + offset) % n;
      const cost = windowCost(prices, start, slots, powerKw, true);
      if (cost < bestCost) {
        bestCost = cost;
        bestStart = start;
      }
    }
    return { startSlot: bestStart, cost: bestCost };
  }

  const lastStart = latestEndSlot - slots;
  if (lastStart < earliestSlot) throw new Error('empty scheduling window');

  bestCost = windowCost(prices, earliestSlot, slots, powerKw);
  for (let start = earliestSlot + 1; start <= lastStart; start++) {
    const cost = windowCost(prices, start, slots, powerKw);
    if (cost < bestCost) {
      bestCost = cost;
      bestStart = start;
    }
  }

  return { startSlot: bestStart, cost: bestCost };
}

/**
 * "13:45" for slot 55 of a day with 15-minute slots.
 * @param {number} slot
 * @param {number} [slotMinutes]
 * @returns {string}
 */
export function slotLabel(slot, slotMinutes = SLOT_MINUTES) {
  const total = slot * slotMinutes;
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Slot index for a clock time, e.g. slotOfTime('13:30') -> 54.
 * @param {string} hhmm
 * @param {number} [slotMinutes]
 * @returns {number}
 */
export function slotOfTime(hhmm, slotMinutes = SLOT_MINUTES) {
  const [h, m] = hhmm.split(':').map(Number);
  return Math.round((h * 60 + m) / slotMinutes);
}

/**
 * A series settled per hour instead of per quarter-hour: each run of four slots
 * becomes its mean, repeated over the four.
 *
 * TAURON bills a dynamic contract hourly, as a weighted average over the
 * settlement period, while the bundled index is a quarter-hour series. This is
 * what the same prices look like under the contract's own resolution, so the
 * difference between the two bills is the resolution the contract adds and
 * nothing else. The generated profiles are hourly to begin with — four equal
 * quarter-hours — so for them the difference is exactly zero, and the report
 * says that rather than claiming a precision the model does not have. A real
 * meter export would not be so kind.
 *
 * Four slots is also exactly one local hour on the two days the clock changes:
 * 92 and 100 are both divisible by 4, and the offset is a whole number of hours.
 *
 * @param {number[]} values one per slot
 * @returns {number[]}
 */
export function hourlyAveraged(values) {
  const perHour = 60 / SLOT_MINUTES;
  if (values.length % perHour !== 0) {
    throw new Error(`${values.length} slots do not make whole hours`);
  }

  const out = new Array(values.length);
  for (let i = 0; i < values.length; i += perHour) {
    let sum = 0;
    for (let j = 0; j < perHour; j++) sum += values[i + j];
    const mean = sum / perHour;
    for (let j = 0; j < perHour; j++) out[i + j] = mean;
  }
  return out;
}
