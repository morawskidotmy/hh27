/**
 * The local clock of the day on the card.
 *
 * A local day is 96 quarter-hours on 363 days a year and **92 or 100** on the
 * two when the clocks change, so a slot index is not a clock time: on the
 * spring-forward day slot 24 is 07:00, and on the autumn day 02:00 happens
 * twice. Everything the card prints or constrains in wall-clock terms — the
 * hour labels, the chart's grid, the wash's 06:00 start, the car's 07:00
 * deadline, the household's usual 19:00 — is read from this object instead of
 * from `slot × 15 minutes`.
 *
 * The mapping is built from the day's own start instant and the Polish offset
 * rule (`src/lib/warsaw.js`), so it is the same arithmetic the tariff engine
 * and the year plan already use; `test/dayclock.test.js` checks it against
 * `localClock` on the two transition days.
 *
 * **Why `sample` exists.** The household's background forecast is a mean day of
 * a type, indexed by local quarter-hour (`src/lib/forecast.js` builds its shape
 * that way). A clock-change day does not have every quarter-hour once, so the
 * fuse carries the forecast's values for the quarter-hours the day actually
 * has: the skipped hour is skipped, the repeated one is counted twice.
 */

import { SLOT_MINUTES } from './prices.js';
import { localClock, warsawOffsetMinutes } from './warsaw.js';

const MINUTE = 60_000;

/**
 * @typedef {object} DayClock
 * @property {number} startUtc     the instant the local day begins
 * @property {number} slots        quarter-hours in this local day: 92, 96 or 100
 * @property {number} slotMinutes
 * @property {Uint16Array} minutes local minute of day of every slot
 * @property {(slot: number) => string} label  "06:15", wrapping past the day's end
 * @property {(hhmm: string) => number} slotAt first slot at or after a clock time
 * @property {(values: number[]) => number[]} sample a mean local day as this day's slots
 */

/**
 * The clock of one local day.
 *
 * @param {number} startUtc the instant of local midnight, epoch milliseconds
 * @param {number} slots    how many quarter-hours the day has
 * @param {number} [slotMinutes]
 * @returns {DayClock}
 */
export function dayClock(startUtc, slots, slotMinutes = SLOT_MINUTES) {
  if (!Number.isInteger(slots) || slots <= 0) throw new Error(`${slots} slots is not a day`);
  if (!(60 % slotMinutes === 0)) throw new Error(`${slotMinutes} minutes do not divide an hour`);

  const stepMs = slotMinutes * MINUTE;
  const minutes = new Uint16Array(slots);
  const labels = new Array(slots);
  for (let i = 0; i < slots; i++) {
    const at = startUtc + i * stepMs;
    const local = new Date(at + warsawOffsetMinutes(at) * MINUTE);
    minutes[i] = local.getUTCHours() * 60 + local.getUTCMinutes();
    labels[i] = localClock(at);
  }

  const wrap = (slot) => ((slot % slots) + slots) % slots;

  return {
    startUtc,
    slots,
    slotMinutes,
    minutes,
    label: (slot) => labels[wrap(slot)],

    // The first slot at or after a clock time. A time the day does not have —
    // 02:00 on the spring-forward day — lands on the next hour that does, which
    // is the same convention `utcFromLocal` uses for the skipped hour.
    slotAt: (hhmm) => {
      const [hours, mins] = hhmm.split(':').map(Number);
      const target = hours * 60 + mins;
      for (let i = 0; i < slots; i++) if (minutes[i] >= target) return i;
      return slots;
    },

    // A mean local day, indexed by quarter-hour of the clock, as the slots this
    // day has. The source is the forecast's own shape, which is 96 values long
    // by construction.
    sample: (values) => {
      const perDay = (24 * 60) / slotMinutes;
      if (values.length !== perDay) {
        throw new Error(`${values.length} values is not a ${perDay}-slot mean day`);
      }
      const out = new Array(slots);
      for (let i = 0; i < slots; i++) out[i] = values[minutes[i] / slotMinutes];
      return out;
    },
  };
}
