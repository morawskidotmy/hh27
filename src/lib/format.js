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

/** The number of a zł/MWh price, for a stat that sets the unit in its own span. */
export function zlPerMwhValue(value) {
  return new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0, useGrouping: 'always' }).format(value);
}

/** @param {number} value @returns {string} */
export function zlPerMwh(value) {
  return `${zlPerMwhValue(value)} zł/MWh`;
}

/** Plain number with a Polish decimal comma, e.g. 1.8 -> "1,8". */
export function num(value) {
  return new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2, useGrouping: 'always' }).format(value);
}

/**
 * A mass of CO2eq with the precision its size deserves: a day's plan emits a few
 * kilograms, a year's a few hundred, so the same formatter would print either
 * "1,48 kg" or "204 kg" with the wrong number of digits.
 *
 * @param {number} kg
 * @returns {string}
 */
export function carbon(kg) {
  const digits = kg >= 100 ? 0 : kg >= 10 ? 1 : 2;
  return `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: digits, useGrouping: 'always' }).format(kg)} kg`;
}
