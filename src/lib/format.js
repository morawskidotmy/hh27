/** Polish number formatting, so the UI reads the way a bill does. */
export const pln = new Intl.NumberFormat('pl-PL', {
  style: 'currency',
  currency: 'PLN',
  maximumFractionDigits: 2,
});

/** @param {number} value @returns {string} */
export function money(value) {
  return pln.format(value);
}

/** @param {number} value @returns {string} */
export function kwh(value) {
  return `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 }).format(value)} kWh`;
}

/** @param {number} value @returns {string} */
export function zlPerMwh(value) {
  return `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0 }).format(value)} zł/MWh`;
}

/** Plain number with a Polish decimal comma, e.g. 1.8 -> "1,8". */
export function num(value) {
  return new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 }).format(value);
}
