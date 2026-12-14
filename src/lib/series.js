/**
 * A dense run of quarter-hour values on a UTC timeline, and the CSV that
 * bundles one.
 *
 * Density is the point. Every slot from the first instant to the last exists,
 * so "no missing quarter-hours, no duplicate timestamps" is a property of the
 * file's shape rather than something a reader has to check. Timestamps are not
 * stored: the header records the first instant and the step, and every later
 * slot is a fixed offset from it. That keeps a year to roughly 250 kB instead
 * of 1.4 MB, which matters because the app loads it in a phone browser.
 *
 * Two datasets have this shape: the day-ahead price (`price_pln_per_mwh`, see
 * `prices.js`) and the national load (`load_mw`, see `load.js`). The codec and
 * the timeline arithmetic live here once, so a slot cannot be shifted in one
 * file and not the other.
 *
 * Local time is derived, never stored. See `warsaw.js`.
 */

import { localDateKey, localClock } from './warsaw.js';

const MINUTE = 60_000;

/** Minutes covered by one slot in the bundled data. */
export const STEP_MINUTES = 15;

/**
 * @typedef {object} DenseSeries
 * @property {number} startUtc   epoch ms of the first slot's start
 * @property {number} stepMinutes
 * @property {number[]} values   one per slot, in the file's unit
 * @property {Record<string, string>} meta header fields, without the leading "#"
 */

/**
 * Describes the file format of one dataset: the value column, the noun used in
 * error messages, and the comment lines that open the file.
 *
 * @typedef {object} DenseFileSpec
 * @property {string} column
 * @property {string} label
 * @property {string[]} title
 */

/** The bundled price file. */
export const PRICE_FILE = {
  column: 'price_pln_per_mwh',
  label: 'price',
  title: [
    'Przesuń Prąd: cena dnia następnego (RCE), Polska, co 15 minut, PLN/MWh',
    'Dense series: one price per row, no timestamps. Slot i starts at',
    'start-utc + i * step-minutes. Local time is Europe/Warsaw.',
  ],
};

/**
 * "2024-12-31T23:00:00Z" for an instant on a whole second.
 * @param {number} utcMs
 * @returns {string}
 */
export function isoUtc(utcMs) {
  return new Date(utcMs).toISOString().replace('.000Z', 'Z');
}

/**
 * Start instant of slot `index`.
 * @param {DenseSeries} series
 * @param {number} index
 * @returns {number}
 */
export function instantOfSlot(series, index) {
  return series.startUtc + index * series.stepMinutes * MINUTE;
}

/**
 * Index of the slot containing an instant, or -1 when the instant is outside
 * the series. The series has no gaps, so this is arithmetic.
 * @param {DenseSeries} series
 * @param {number} utcMs
 * @returns {number}
 */
export function slotOfInstant(series, utcMs) {
  const stepMs = series.stepMinutes * MINUTE;
  const index = Math.floor((utcMs - series.startUtc) / stepMs);
  return index >= 0 && index < series.values.length ? index : -1;
}

/**
 * Render a series as the CSV the repository bundles. The header is a comment
 * block of `key: value` lines, so the file explains itself when opened.
 *
 * @param {DenseSeries} series
 * @param {DenseFileSpec} spec
 * @param {string[]} [notes] extra comment lines, already formatted
 * @returns {string}
 */
export function serializeDenseCsv(series, spec, notes = []) {
  const { startUtc, stepMinutes, values, meta } = series;
  const lines = spec.title.map((line) => `# ${line}`);
  for (const note of notes) lines.push(`# ${note}`);
  for (const [key, value] of Object.entries(meta)) lines.push(`# ${key}: ${value}`);
  lines.push(spec.column);
  for (const value of values) lines.push(value.toFixed(2));
  return `${lines.join('\n')}\n`;
}

/**
 * Parse a bundled CSV back into a series. Rejects anything that would make the
 * timeline ambiguous: a missing start, a step that is not a whole number of
 * minutes, a non-numeric value, or a row count that disagrees with the header.
 *
 * @param {string} text
 * @param {DenseFileSpec} spec
 * @returns {DenseSeries}
 */
export function parseDenseCsv(text, spec) {
  /** @type {Record<string, string>} */
  const meta = {};
  const values = [];
  let sawColumn = false;

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;

    if (line.startsWith('#')) {
      const body = line.slice(1).trim();
      const colon = body.indexOf(':');
      if (colon > 0) meta[body.slice(0, colon).trim()] = body.slice(colon + 1).trim();
      continue;
    }

    if (!sawColumn) {
      if (line !== spec.column) throw new Error(`unexpected column header: ${line}`);
      sawColumn = true;
      continue;
    }

    const value = Number(line);
    if (!Number.isFinite(value)) throw new Error(`not a ${spec.label}: ${line}`);
    values.push(value);
  }

  if (!sawColumn) throw new Error('missing column header');
  if (values.length === 0) throw new Error('series is empty');

  const startUtc = Date.parse(meta['start-utc'] ?? '');
  if (!Number.isFinite(startUtc)) throw new Error('missing or unreadable start-utc');

  const stepMinutes = Number(meta['step-minutes']);
  if (!Number.isInteger(stepMinutes) || stepMinutes <= 0) {
    throw new Error('missing or unreadable step-minutes');
  }

  if (meta.slots !== undefined && Number(meta.slots) !== values.length) {
    throw new Error(`header says ${meta.slots} slots, file has ${values.length}`);
  }

  return { startUtc, stepMinutes, values, meta };
}

/**
 * The bundled price file.
 * @param {DenseSeries} series
 * @param {string[]} [notes]
 * @returns {string}
 */
export function serializePriceCsv(series, notes = []) {
  return serializeDenseCsv(series, PRICE_FILE, notes);
}

/**
 * @param {string} text
 * @returns {DenseSeries}
 */
export function parsePriceCsv(text) {
  return parseDenseCsv(text, PRICE_FILE);
}

/**
 * A one-line description of the covered period in local time, for the UI and
 * for the header of a regenerated file.
 * @param {DenseSeries} series
 * @returns {string}
 */
export function describePeriod(series) {
  const first = series.startUtc;
  const last = instantOfSlot(series, series.values.length);
  return `${localDateKey(first)} ${localClock(first)} .. ${localDateKey(last)} ${localClock(last)} local`;
}
