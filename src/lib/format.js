/**
 * Polish number formatting, so the UI reads the way a bill does.
 *
 * `useGrouping: 'always'` because CLDR's Polish rule leaves a four-digit number
 * ungrouped ("3336,44 zł") while a printed bill and the audit CLI group it
 * ("3 336,44 zł"). One convention in the terminal, on the page and in the
 * documents is worth more than the typographic nicety.
 */

/** @param {number} value @returns {string} */
export function money(value) {
  return new Intl.NumberFormat('pl-PL', {
    style: 'currency',
    currency: 'PLN',
    maximumFractionDigits: 2,
    useGrouping: 'always',
  }).format(value);
}

/** @param {number} value @returns {string} */
export function kwh(value) {
  return `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2, useGrouping: 'always' }).format(value)} kWh`;
}

/** @param {number} value @returns {string} */
export function zlPerMwh(value) {
  return `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0, useGrouping: 'always' }).format(value)} zł/MWh`;
}

/** Plain number with a Polish decimal comma, e.g. 1.8 -> "1,8". */
export function num(value) {
  return new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2, useGrouping: 'always' }).format(value);
}
