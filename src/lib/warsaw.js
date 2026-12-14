/**
 * Europe/Warsaw wall-clock helpers.
 *
 * The app reasons in local quarter-hours — a washing machine runs at 06:00, a
 * car is plugged in until 07:00 — while the bundled price series is one
 * contiguous UTC timeline. Converting between the two needs the Polish offset,
 * which follows the EU rule: summer time runs from the last Sunday of March at
 * 01:00 UTC to the last Sunday of October at 01:00 UTC, so the offset is +60
 * or +120 minutes and never anything else.
 *
 * The rule is implemented here rather than read from the host's tz database so
 * the same numbers come out in Node, in a browser and in a test.
 */

const MINUTE = 60_000;

/**
 * The instant of 01:00 UTC on the last Sunday of `month` (1-12).
 * @param {number} year
 * @param {number} month
 * @returns {number} epoch milliseconds
 */
function lastSundayAt01Utc(year, month) {
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0));
  const day = lastDayOfMonth.getUTCDate() - lastDayOfMonth.getUTCDay();
  return Date.UTC(year, month - 1, day, 1, 0, 0);
}

/**
 * Offset of Europe/Warsaw from UTC at an instant: 60 in winter, 120 in summer.
 * @param {number} utcMs
 * @returns {60 | 120}
 */
export function warsawOffsetMinutes(utcMs) {
  const year = new Date(utcMs).getUTCFullYear();
  const summerStart = lastSundayAt01Utc(year, 3);
  const summerEnd = lastSundayAt01Utc(year, 10);
  return utcMs >= summerStart && utcMs < summerEnd ? 120 : 60;
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * Local wall clock, "HH:MM".
 * @param {number} utcMs
 * @returns {string}
 */
export function localClock(utcMs) {
  const d = new Date(utcMs + warsawOffsetMinutes(utcMs) * MINUTE);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * Local calendar date, "YYYY-MM-DD".
 * @param {number} utcMs
 * @returns {string}
 */
export function localDateKey(utcMs) {
  const d = new Date(utcMs + warsawOffsetMinutes(utcMs) * MINUTE);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * The instant of a local wall clock on a local date. Both arguments are the
 * plain strings the rest of the code uses: "2025-03-30" and "00:00".
 *
 * A time inside the hour that summer time skips does not exist; it resolves to
 * the same wall clock an hour later, which is the usual convention.
 *
 * @param {string} dateKey "YYYY-MM-DD"
 * @param {string} [hhmm] "HH:MM"
 * @returns {number} epoch milliseconds
 */
export function utcFromLocal(dateKey, hhmm = '00:00') {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, hh, mm);

  // Two passes: the first offset guess can sit on the far side of a transition.
  const guess = naive - warsawOffsetMinutes(naive) * MINUTE;
  return naive - warsawOffsetMinutes(guess) * MINUTE;
}

/**
 * Add whole days to a local date key, staying on the calendar rather than on a
 * UTC timeline, so every day exists exactly once.
 * @param {string} dateKey "YYYY-MM-DD"
 * @param {number} days
 * @returns {string}
 */
export function addDays(dateKey, days) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}
