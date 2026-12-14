/**
 * The local calendar of a timeline, computed once.
 *
 * Every number in the product is indexed by quarter-hour slot, and most of the
 * work per slot is calendar work: which local date is it, is that date a
 * non-working day, which month, which wall-clock minute. Doing that with `Date`
 * and string formatting costs about five microseconds a slot. That is fine for
 * one bill and too slow for the report, which prices a household under six
 * tariffs and eight other households under three: five seconds of blocking work
 * on a phone before the first number appears.
 *
 * `calendarFor(timeline)` answers the same questions for the whole timeline in
 * one pass, as typed arrays, and caches the result. `calendarAt(utcMs)` answers
 * them for one instant, which is what `zoneAt` needs for a test that names a
 * time. Both agree with `localDateKey`, `localClock` and `isNonWorkingDay` to
 * the slot; `test/calendar.test.js` checks that against every slot of a year,
 * because the calendar is now the floor every bill stands on.
 *
 * The arithmetic is civil-calendar arithmetic rather than the host's clock: a
 * local date is a day number since 1970-01-01 plus the Europe/Warsaw offset, so
 * the same slot gives the same month, weekday and holiday everywhere.
 */

import { statutoryHolidays } from './holidays.js';
import { warsawOffsetMinutes } from './warsaw.js';

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * The civil date of a day number (days since 1970-01-01). Howard Hinnant's
 * `civil_from_days`, which is exact for every date this product can see.
 *
 * @param {number} days
 * @returns {[year: number, month: number, day: number]}
 */
function civilFromDays(days) {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const year = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return [month <= 2 ? year + 1 : year, month, day];
}

/**
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {number} days since 1970-01-01
 */
function dayIndexOfDateKey(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / DAY);
}

/** Statutory holidays as day numbers, built once per year. */
const holidayDays = new Map();

/**
 * @param {number} year
 * @returns {Set<number>}
 */
function holidaysOf(year) {
  let days = holidayDays.get(year);
  if (days === undefined) {
    days = new Set([...statutoryHolidays(year)].map(dayIndexOfDateKey));
    holidayDays.set(year, days);
  }
  return days;
}

/**
 * Where one instant sits on the local calendar.
 *
 * @typedef {object} CalendarMoment
 * @property {number} year      local calendar year
 * @property {number} month     1-12
 * @property {number} day       1-31
 * @property {number} weekday   0 = Sunday
 * @property {number} minutes   minutes since local midnight, 0-1439
 * @property {boolean} free     Saturday, Sunday or a statutory holiday
 */

/**
 * @param {number} utcMs
 * @returns {CalendarMoment}
 */
export function calendarAt(utcMs) {
  const localMs = utcMs + warsawOffsetMinutes(utcMs) * MINUTE;
  const dayIndex = Math.floor(localMs / DAY);
  const [year, month, day] = civilFromDays(dayIndex);
  const weekday = (((dayIndex + 4) % 7) + 7) % 7;
  const free = weekday === 0 || weekday === 6 || holidaysOf(year).has(dayIndex);
  return { year, month, day, weekday, minutes: Math.round((localMs - dayIndex * DAY) / MINUTE), free };
}

/**
 * The same facts for every slot of a timeline, as one array per fact. Slot `i`
 * starts at `timeline.startUtc + i × stepMinutes`.
 *
 * @typedef {object} Calendar
 * @property {number} startUtc
 * @property {number} stepMinutes
 * @property {number} slots
 * @property {Uint8Array} month    1-12
 * @property {Uint8Array} day      1-31, so a slot can be placed on a date
 * @property {Uint16Array} minutes 0-1439
 * @property {Uint8Array} weekday  0 = Sunday
 * @property {Uint8Array} free     1 when Saturday, Sunday or a statutory holiday
 */

/** @type {Map<string, Calendar>} */
const cache = new Map();

/**
 * The calendar of a timeline, cached by its shape. Two calls with the same
 * start, step and length share one array set; the cache holds the four most
 * recent timelines, which is more than a page ever needs.
 *
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} timeline
 * @param {number} [slots] overrides `timeline.slots`, for a caller that bills
 *   part of a year
 * @returns {Calendar}
 */
export function calendarFor(timeline, slots = timeline.slots) {
  if (!Number.isInteger(slots) || slots <= 0) throw new Error('calendar needs a positive slot count');

  const key = `${timeline.startUtc}|${timeline.stepMinutes}|${slots}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const stepMs = timeline.stepMinutes * MINUTE;
  const month = new Uint8Array(slots);
  const day = new Uint8Array(slots);
  const minutes = new Uint16Array(slots);
  const weekday = new Uint8Array(slots);
  const free = new Uint8Array(slots);

  for (let i = 0; i < slots; i++) {
    const utcMs = timeline.startUtc + i * stepMs;
    const localMs = utcMs + warsawOffsetMinutes(utcMs) * MINUTE;
    const dayIndex = Math.floor(localMs / DAY);
    const [year, monthOfDay, dayOfMonth] = civilFromDays(dayIndex);
    const dayOfWeek = (((dayIndex + 4) % 7) + 7) % 7;

    month[i] = monthOfDay;
    day[i] = dayOfMonth;
    minutes[i] = Math.round((localMs - dayIndex * DAY) / MINUTE);
    weekday[i] = dayOfWeek;
    free[i] = dayOfWeek === 0 || dayOfWeek === 6 || holidaysOf(year).has(dayIndex) ? 1 : 0;
  }

  const calendar = { startUtc: timeline.startUtc, stepMinutes: timeline.stepMinutes, slots, month, day, minutes, weekday, free };
  if (cache.size >= 4) cache.delete(cache.keys().next().value);
  cache.set(key, calendar);
  return calendar;
}
