/**
 * PSE's *Energetyczny Kompas*: the system operator's hourly answer to "should
 * this hour be used, or spared", one class per quarter-hour.
 *
 * The compass is what makes TAURON's G14dynamic distribution group billable.
 * That group replaces the usual day/night zones with four usage classes, so the
 * network charge of a quarter-hour depends on what the grid needed at that
 * moment rather than on the clock — and the hours are published a day ahead and
 * revised during the day. PSE's API carries them as `usage_fcst`, whose codes
 * PSE's own endpoint map spells out:
 *
 * | code | Polish                        | class | network, netto |
 * | ---- | ----------------------------- | ----- | -------------- |
 * | 0    | zalecane użytkowanie          | S1    | 0,0224 zł/kWh  |
 * | 1    | normalne użytkowanie          | S2    | 0,0893 zł/kWh  |
 * | 2    | zalecane oszczędzanie         | S3    | 0,3881 zł/kWh  |
 * | 3    | wymagane ograniczenie         | S4    | 2,3756 zł/kWh  |
 *
 * The classes are hourly, and the year is bundled on the same 35 040-slot
 * timeline as the prices, the load and the carbon, so a slot index names the
 * same quarter-hour in all four files. The value kept per hour is the one that
 * was **in force after the day ended** — PSE revises the day's compass as the
 * system moves, and the distribution operator settles on the settled zones, so
 * the audit has to use those and not the morning's forecast. `fetch-compass.mjs`
 * selects them with `is_active eq true` and keeps the latest publication of any
 * repeated hour.
 */

import { parseDenseCsv } from './series.js';

/** Value column of the bundled compass file. */
export const COMPASS_COLUMN = 'usage_class';

/** The bundled compass file's format. */
export const COMPASS_FILE = {
  column: COMPASS_COLUMN,
  label: 'usage class',
  title: [
    'Przesuń Prąd: Energetyczny Kompas (PSE), Polska, klasa zużycia na kwadrans',
    'Dense series: one class per row, no timestamps. Slot i starts at',
    'start-utc + i * step-minutes. Local time is Europe/Warsaw.',
    'Codes are PSE usage_fcst: 0 zalecane użytkowanie, 1 normalne, 2 zalecane oszczędzanie,',
    '3 wymagane ograniczenie; the settled value (is_active) of each hour is kept.',
  ],
};

/**
 * The four classes, in PSE's code order, with the operator's zone ids, the
 * Polish wording a bill uses, and the colour the compass paints them in.
 *
 * @typedef {object} CompassClass
 * @property {string} id    the G14dynamic zone id, "S1".."S4"
 * @property {number} code  PSE's `usage_fcst` value
 * @property {string} label Polish label, lowercase for a sentence
 * @property {string} color the compass's own colour
 */

/** @type {CompassClass[]} */
export const COMPASS_CLASSES = [
  { id: 'S1', code: 0, label: 'zalecane użytkowanie', color: '#1b6b3a' },
  { id: 'S2', code: 1, label: 'normalne użytkowanie', color: '#4a9a4a' },
  { id: 'S3', code: 2, label: 'zalecane oszczędzanie', color: '#d8a11c' },
  { id: 'S4', code: 3, label: 'wymagane ograniczenie', color: '#c0392b' },
];

/**
 * @param {number} code PSE's `usage_fcst`
 * @returns {CompassClass}
 */
export function classOfCode(code) {
  const found = COMPASS_CLASSES.find((entry) => entry.code === code);
  if (found === undefined) throw new Error(`not a compass class: ${code}`);
  return found;
}

/**
 * The zone a compass class bills in, which is the operator's own zone id.
 * @param {number} code
 * @returns {string}
 */
export function zoneOfCode(code) {
  return classOfCode(code).id;
}

/**
 * One zone id per slot, for `billFor`'s `settings.zones`. The compass is the
 * zone schedule of G14dynamic: it replaces the clock, so this is where a
 * household's bill stops depending on the hour and starts depending on the
 * system.
 *
 * @param {{values: number[]}} compass
 * @param {number} [slots]
 * @returns {string[]}
 */
export function compassZones(compass, slots = compass.values.length) {
  if (slots > compass.values.length) {
    throw new Error(`compass has ${compass.values.length} slots, ${slots} needed`);
  }
  const zones = new Array(slots);
  for (let i = 0; i < slots; i++) zones[i] = zoneOfCode(compass.values[i]);
  return zones;
}

/**
 * How the year divides between the four classes: slots, hours and the share of
 * them. The report quotes this instead of describing the compass in adjectives.
 *
 * @param {{values: number[]}} compass
 * @returns {{id: string, label: string, slots: number, hours: number, share: number}[]}
 */
export function classCounts(compass) {
  const slots = new Array(COMPASS_CLASSES.length).fill(0);
  for (const code of compass.values) {
    const index = COMPASS_CLASSES.findIndex((entry) => entry.code === code);
    if (index < 0) throw new Error(`not a compass class: ${code}`);
    slots[index]++;
  }
  const total = compass.values.length;
  return COMPASS_CLASSES.map((entry, index) => ({
    id: entry.id,
    label: entry.label,
    slots: slots[index],
    hours: slots[index] / 4,
    share: slots[index] / total,
  }));
}

/**
 * The classes a household's own kilowatt-hours landed in, and what the network
 * charge would be under each class's rate. This is the number that explains a
 * G14dynamic bill: not how the year divided, but how the household's own load
 * divided.
 *
 * @param {number[]} kwhPerSlot
 * @param {{values: number[]}} compass
 * @returns {{id: string, label: string, kwh: number, share: number}[]}
 */
export function kwhByClass(kwhPerSlot, compass) {
  if (kwhPerSlot.length !== compass.values.length) {
    throw new Error(`${kwhPerSlot.length} slots of energy for ${compass.values.length} compass slots`);
  }
  const kwh = new Array(COMPASS_CLASSES.length).fill(0);
  let total = 0;
  for (let i = 0; i < kwhPerSlot.length; i++) {
    const index = COMPASS_CLASSES.findIndex((entry) => entry.code === compass.values[i]);
    if (index < 0) throw new Error(`not a compass class at slot ${i}: ${compass.values[i]}`);
    kwh[index] += kwhPerSlot[i];
    total += kwhPerSlot[i];
  }
  return COMPASS_CLASSES.map((entry, index) => ({
    id: entry.id,
    label: entry.label,
    kwh: kwh[index],
    share: total === 0 ? 0 : kwh[index] / total,
  }));
}

/**
 * @param {string} text
 * @returns {import('./series.js').DenseSeries}
 */
export function parseCompassCsv(text) {
  const series = parseDenseCsv(text, COMPASS_FILE);
  for (let i = 0; i < series.values.length; i++) {
    const value = series.values[i];
    if (!Number.isInteger(value) || !COMPASS_CLASSES.some((entry) => entry.code === value)) {
      throw new Error(`slot ${i} is not a compass class: ${value}`);
    }
  }
  return series;
}

/**
 * @param {import('./series.js').DenseSeries} series
 * @param {string[]} [notes]
 * @returns {string}
 */
export function serializeCompassCsv(series, notes = []) {
  // The shared serializer writes two decimals for prices and megawatts; a class
  // is an integer code and reads as one.
  const { values, meta } = series;
  const spec = COMPASS_FILE;
  const lines = spec.title.map((line) => `# ${line}`);
  for (const note of notes) lines.push(`# ${note}`);
  for (const [key, value] of Object.entries(meta)) lines.push(`# ${key}: ${value}`);
  lines.push(spec.column);
  for (const value of values) lines.push(String(value));
  return `${lines.join('\n')}\n`;
}
