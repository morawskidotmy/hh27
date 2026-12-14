/**
 * The bundled national load series: PSE's actual demand for the Polish system
 * (KSE) at 15-minute resolution, in MW.
 *
 * Same dense shape and the same codec as the price year, so both files are read
 * by one timeline and a slot index means the same instant in each. The scale
 * view divides a household's shift by this curve: moving 1 kW off the evening
 * peak of a 22 GW system is small, and the tool has to say so with the real
 * numbers rather than a plausible-sounding percentage.
 */

import { parseDenseCsv, serializeDenseCsv } from './series.js';

/** Value column of the bundled load file. */
export const LOAD_COLUMN = 'load_mw';

/** The bundled load file's format. */
export const LOAD_FILE = {
  column: LOAD_COLUMN,
  label: 'load',
  title: [
    'Przesuń Prąd: zapotrzebowanie KSE (PSE), Polska, co 15 minut, MW',
    'Dense series: one value per row, no timestamps. Slot i starts at',
    'start-utc + i * step-minutes. Local time is Europe/Warsaw.',
  ],
};

/**
 * @param {string} text
 * @returns {import('./series.js').DenseSeries}
 */
export function parseLoadCsv(text) {
  return parseDenseCsv(text, LOAD_FILE);
}

/**
 * @param {import('./series.js').DenseSeries} series
 * @param {string[]} [notes]
 * @returns {string}
 */
export function serializeLoadCsv(series, notes = []) {
  return serializeDenseCsv(series, LOAD_FILE, notes);
}
