/**
 * What a street, a town or a country of these plans takes off the grid.
 *
 * The report says what the plan is worth to one household. This module answers
 * the question a jury asks next: if a thousand, or a hundred thousand,
 * households ran it, what would the national system see?
 *
 * The arithmetic is exact and deliberately small, because every number in it
 * already exists:
 *
 * - the year plan knows the energy each flexible cycle puts in each
 *   quarter-hour, at the household's usual times (`naive`) and at the planned
 *   ones (`planned`), on the same timeline as the bundled PSE load year;
 * - one household's shift is the difference of those two arrays, so
 *   `households` of them is that difference times the count;
 * - the headline is the **biggest momentary relief**: the quarter-hour of the
 *   year in which those plans take the most load off the grid, compared with
 *   what the country draws at that time of day on an average day, so the
 *   megawatts can be read as a share of something real.
 *
 * **Why not the national peak.** The record of the bundled year sits at 17:00
 * on 24 November, and a household that washes at 19:00 and charges its car at
 * 18:00 draws nothing at 17:00: subtracting its load there would be a
 * subtraction of zero dressed up as a saving. The record is reported next to
 * the headline with what the plans do at it — usually nothing — and that is a
 * finding rather than a gap: the record evening peaks before the households
 * that are supposed to empty it have switched anything on. The annual mean
 * evening profile peaks at 19:30, which is where the wash is.
 *
 * The result is one household type repeated, not a forecast of the Polish
 * system. It assumes the rest of the country stays where it is, and a shift
 * large enough to matter would move the night's price and the night's carbon
 * with it — which is why the interface calls it a simulation, and why the
 * carbon number stays a direction rather than a saving (arXiv:2504.07248).
 */

import { calendarFor } from './calendar.js';
import { SLOT_HOURS } from './prices.js';

/**
 * Households in Poland, for the context line. GUS's 2021 census counts 15.3
 * million; the concept quotes "some 15 million" and this is the round number
 * the interface divides by, labelled as approximate.
 */
export const HOUSEHOLDS_IN_POLAND = 15_000_000;

/**
 * The system's evening window, as minutes after local midnight. The record of
 * the bundled year sits inside 17:00-21:00 and the annual mean profile peaks at
 * 19:30 inside it, so one window covers both.
 */
export const EVENING_FROM_MINUTES = 17 * 60;
export const EVENING_TO_MINUTES = 21 * 60;

const MINUTES_PER_DAY = 24 * 60;

/**
 * @typedef {object} Moment
 * @property {number} mw       load at the moment, MW
 * @property {number} slot     index into the bundled year
 * @property {number} minutes  local minute of day, 0-1439
 */

/**
 * @typedef {object} Relief
 * @property {number} mw          the biggest reduction those plans give, MW
 * @property {number} minutes     local minute of day where it happens
 * @property {number} meanLoadMw  what the country draws at that time of day, on average
 * @property {number} share       the reduction as a fraction of that average load
 */

/**
 * @typedef {object} Scale
 * @property {number} households
 * @property {number} shareOfPoland    households / 15 million, for the context line
 * @property {Relief} relief           the biggest momentary reduction
 * @property {Moment} record           the system's 17:00-21:00 record in the year
 * @property {number} recordReliefMw   what the plans take off at the record, MW
 * @property {number} eveningMwh       net energy the plans move out of the window, a year
 * @property {number} movedMwh         gross energy they take out of the usual slots, a year
 * @property {number} eveningSlots     quarter-hours the window covers in the year
 * @property {number} touchedSlots     quarter-hours the plans change at all
 * @property {Float64Array} shiftMw    MW removed per slot, positive where the plan unloads
 */

/**
 * @param {object} input
 * @param {import('./plan-year.js').PlanYear} input.plan
 * @param {{startUtc: number, values: number[]}} input.load    the bundled PSE load year, MW
 * @param {{startUtc: number, stepMinutes: number}} input.timeline
 * @param {number} input.households
 * @returns {Scale}
 */
export function scaleFor({ plan, load, timeline, households }) {
  if (!Number.isFinite(households) || households <= 0) {
    throw new Error(`a scale needs a positive household count, not ${households}`);
  }

  const naive = plan.naive.kwhPerSlot;
  const planned = plan.planned.kwhPerSlot;
  const slots = naive.length;
  if (planned.length !== slots) throw new Error(`${planned.length} planned slots for ${slots} naive ones`);
  if (load.values.length !== slots) throw new Error(`${load.values.length} load values for ${slots} slots`);
  if (load.startUtc !== timeline.startUtc) throw new Error('the load year does not start on the plan timeline');

  const calendar = calendarFor(timeline, slots);

  // What `households` of this plan take off each quarter-hour, in MW. Positive
  // means the grid carries less: the cycles left this slot for another one.
  const shiftMw = new Float64Array(slots);
  let movedMwh = 0;
  let touchedSlots = 0;
  let reliefSlot = -1;

  for (let i = 0; i < slots; i++) {
    const kwh = households * (naive[i] - planned[i]);
    shiftMw[i] = kwh / SLOT_HOURS / 1000;
    if (kwh > 0) movedMwh += kwh / 1000;
    if (shiftMw[i] !== 0) touchedSlots++;
    if (reliefSlot < 0 || shiftMw[i] > shiftMw[reliefSlot]) reliefSlot = i;
  }

  if (reliefSlot < 0 || shiftMw[reliefSlot] <= 0) throw new Error('these plans do not move any load');

  // The mean national load at each time of day, so the relief can be read as a
  // share of a typical quarter-hour rather than of whichever day happens to be
  // the first with this shape.
  const sumByMinute = new Float64Array(MINUTES_PER_DAY);
  const countByMinute = new Float64Array(MINUTES_PER_DAY);
  for (let i = 0; i < slots; i++) {
    const minutes = calendar.minutes[i];
    sumByMinute[minutes] += load.values[i];
    countByMinute[minutes]++;
  }

  /** @type {Moment | null} */
  let record = null;
  let recordReliefMw = 0;
  let eveningMwh = 0;
  let eveningSlots = 0;

  for (let i = 0; i < slots; i++) {
    const minutes = calendar.minutes[i];
    if (minutes < EVENING_FROM_MINUTES || minutes >= EVENING_TO_MINUTES) continue;
    eveningSlots++;
    if (record === null || load.values[i] > record.mw) record = { mw: load.values[i], slot: i, minutes };
    eveningMwh += (households * (naive[i] - planned[i])) / 1000;
  }

  if (record === null) throw new Error('the timeline has no evening window');
  recordReliefMw = shiftMw[record.slot];

  const reliefMw = shiftMw[reliefSlot];
  const reliefMinutes = calendar.minutes[reliefSlot];
  const meanLoadMw = countByMinute[reliefMinutes] > 0 ? sumByMinute[reliefMinutes] / countByMinute[reliefMinutes] : 0;

  return {
    households,
    shareOfPoland: households / HOUSEHOLDS_IN_POLAND,
    relief: {
      mw: reliefMw,
      minutes: reliefMinutes,
      meanLoadMw,
      share: meanLoadMw > 0 ? reliefMw / meanLoadMw : 0,
    },
    record,
    recordReliefMw,
    eveningMwh,
    movedMwh,
    eveningSlots,
    touchedSlots,
    shiftMw,
  };
}
