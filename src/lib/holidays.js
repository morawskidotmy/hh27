/**
 * Polish statutory non-working days (*dni ustawowo wolne od pracy*).
 *
 * Zone tariffs charge the cheap rate for "all hours of Saturdays, Sundays and
 * other statutory non-working days", so the audit needs the exact set. The set
 * is small and the movable feasts all hang off Easter, so it is computed rather
 * than bundled: the same function works for 2025, for the 2026 tariff year and
 * for whatever year the next refresh brings.
 *
 * The list is the one in the Act of 18 January 1951 on non-working days, as
 * amended. 24 December joined it on 1 January 2025, so it is applied from that
 * year only — a 2024 replay must not treat Christmas Eve as a holiday.
 *
 * Everything is a local calendar date key, "YYYY-MM-DD", because a tariff zone
 * is a wall-clock concept. No timezone arithmetic happens here.
 */

const pad = (n) => String(n).padStart(2, '0');

/**
 * Easter Sunday in the Gregorian calendar, by the anonymous Meeus/Jones/Butcher
 * algorithm. Verified in `test/holidays.test.js` against four published dates.
 *
 * @param {number} year
 * @returns {string} "YYYY-MM-DD"
 */
export function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * @param {string} dateKey "YYYY-MM-DD"
 * @param {number} days
 * @returns {string} "YYYY-MM-DD"
 */
function addDays(dateKey, days) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** @type {Map<number, Set<string>>} */
const cache = new Map();

/**
 * Every statutory non-working day of a year, as local date keys.
 *
 * @param {number} year
 * @returns {Set<string>}
 */
export function statutoryHolidays(year) {
  const cached = cache.get(year);
  if (cached !== undefined) return cached;

  const easter = easterSunday(year);
  const days = [
    `${year}-01-01`, // Nowy Rok
    `${year}-01-06`, // Święto Trzech Króli
    easter, // Niedziela Wielkanocna
    addDays(easter, 1), // Poniedziałek Wielkanocny
    `${year}-05-01`, // Święto Pracy
    `${year}-05-03`, // Święto Konstytucji 3 Maja
    addDays(easter, 49), // Zielone Świątki
    addDays(easter, 60), // Boże Ciało
    `${year}-08-15`, // Wniebowzięcie Najświętszej Maryi Panny
    `${year}-11-01`, // Wszystkich Świętych
    `${year}-11-11`, // Narodowe Święto Niepodległości
    `${year}-12-25`, // Boże Narodzenie
    `${year}-12-26`, // Drugi dzień Bożego Narodzenia
  ];

  // Wigilia became a non-working day on 1 January 2025.
  if (year >= 2025) days.push(`${year}-12-24`);

  const set = new Set(days);
  cache.set(year, set);
  return set;
}

/**
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {boolean}
 */
export function isStatutoryHoliday(dateKey) {
  return statutoryHolidays(Number(dateKey.slice(0, 4))).has(dateKey);
}

/**
 * Saturday, Sunday or a statutory holiday — the days a zone tariff puts wholly
 * in its cheaper zone.
 *
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {boolean}
 */
export function isNonWorkingDay(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return weekday === 0 || weekday === 6 || isStatutoryHoliday(dateKey);
}
