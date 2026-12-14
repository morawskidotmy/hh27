/**
 * Reading energy-charts.info's generation mix into rows on the same timeline as
 * the PSE years.
 *
 * The v2 endpoint answers a whole year in one request (35 040 slots, about
 * 19 MB) and describes itself: timezone, resolution, interval length, unit, the
 * series ids, and the licence. That description is checked rather than trusted,
 * because a silent change from MW to GW or from 15 to 60 minutes would turn
 * every number in the product into a wrong one without an error.
 *
 * Timestamps in v2 mark the START of the interval, which is what the dense
 * series in `src/lib/series.js` means, so no slot arithmetic is needed here
 * beyond placing each row by its instant.
 */

import { isoUtc } from '../../src/lib/series.js';
import { addDays, localDateKey, utcFromLocal } from '../../src/lib/warsaw.js';

/** Minutes covered by one slot. */
export const STEP_MINUTES = 15;

const STEP_MS = STEP_MINUTES * 60_000;

/** The endpoint, and what the header of a derived file should say about it. */
export const ENERGY_CHARTS = {
  api: 'https://api.energy-charts.info/v2/public_power',
  country: 'pl',
  source: 'energy-charts.info / Fraunhofer ISE, public_power (net public generation), 15 min',
};

/**
 * GET JSON, honouring `Retry-After` when the endpoint's rate limit answers 429.
 * The limits are a token bucket adjusted to server load, so a wait is normal
 * rather than an error.
 *
 * @param {string} url
 * @param {number} [attempts]
 * @returns {Promise<any>}
 */
export async function getJson(url, attempts = 4) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(120_000),
        headers: { accept: 'application/json' },
      });

      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after'));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 30_000;
        throw new Error(`HTTP 429, retry after ${Math.round(waitMs / 1000)} s`);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        const retryAfter = Number(/retry after (\d+) s/.exec(error.message)?.[1]);
        const waitMs = Number.isFinite(retryAfter) ? retryAfter * 1000 : 5_000 * attempt;
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw new Error(`${url} failed after ${attempts} attempts: ${lastError.message}`);
}

/**
 * @typedef {object} MixYear
 * @property {{startUtc: number, values: Record<string, number>}[]} rows one per quarter-hour
 * @property {string[]} ids every series the response carried, generation or not
 * @property {string} license the licence the source declared in this response
 * @property {string} generatedAt when the source built the answer
 */

/**
 * Fetch one local date range of the Polish generation mix, checked against the
 * timeline the app uses.
 *
 * @param {{start: string, end: string, startUtc: number, slots: number, label: string}} range
 * @returns {Promise<MixYear>}
 */
async function fetchMix({ start, end, startUtc, slots, label }) {
  const url = `${ENERGY_CHARTS.api}?country=${ENERGY_CHARTS.country}&start=${start}&end=${end}`;
  const body = await getJson(url);

  if (body.timezone !== 'Europe/Warsaw') {
    throw new Error(`expected Europe/Warsaw, the source says ${body.timezone}`);
  }
  if (body.interval_minutes !== STEP_MINUTES) {
    throw new Error(`expected ${STEP_MINUTES}-minute slots, the source says ${body.interval_minutes}`);
  }
  if (body.unit !== 'MW') {
    throw new Error(`expected MW, the source says ${body.unit}`);
  }
  if (typeof body.license !== 'string' || body.license === '') {
    throw new Error('the response declares no licence; check the terms before bundling it');
  }

  const ids = body.series.map((s) => s.id);

  const rows = body.data.map((record) => {
    const startUtcOfSlot = Date.parse(record.timestamp);
    if (!Number.isFinite(startUtcOfSlot)) throw new Error(`unreadable timestamp ${record.timestamp}`);

    const values = {};
    for (const id of ids) {
      const value = record.values[id];
      if (!Number.isFinite(value)) throw new Error(`${id} is ${value} at ${record.timestamp}`);
      values[id] = value;
    }
    return { startUtc: startUtcOfSlot, values };
  });

  if (rows.length !== slots) {
    throw new Error(`${rows.length} slots for ${label}, expected ${slots}`);
  }
  if (rows[0].startUtc !== startUtc) {
    throw new Error(`first slot is ${isoUtc(rows[0].startUtc)}, expected ${isoUtc(startUtc)}`);
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].startUtc - rows[i - 1].startUtc !== STEP_MS) {
      throw new Error(`gap before slot ${i}: ${isoUtc(rows[i - 1].startUtc)} -> ${isoUtc(rows[i].startUtc)}`);
    }
  }

  console.log(`  ${label}: ${rows.length} slots, ${ids.length} series, licence "${body.license}"`);
  console.log(`  first ${localDateKey(rows[0].startUtc)}, last ${localDateKey(rows.at(-1).startUtc)}, generated ${body.generated_at}`);

  return { rows, ids, license: body.license, generatedAt: body.generated_at };
}

/**
 * Fetch one local calendar year of the Polish generation mix.
 *
 * @param {number} year
 * @returns {Promise<MixYear>}
 */
export async function fetchMixYear(year) {
  const startUtc = utcFromLocal(`${year}-01-01`, '00:00');
  const endUtc = utcFromLocal(`${year + 1}-01-01`, '00:00');
  return fetchMix({
    start: `${year}-01-01`,
    end: `${year}-12-31`,
    startUtc,
    slots: Math.round((endUtc - startUtc) / STEP_MS),
    label: String(year),
  });
}

/**
 * Fetch one local calendar day of the Polish generation mix, so the plan screen
 * can price the same day it prices in złoty.
 *
 * @param {string} dateKey "YYYY-MM-DD", a local date
 * @returns {Promise<MixYear>}
 */
export async function fetchMixDay(dateKey) {
  const startUtc = utcFromLocal(dateKey, '00:00');
  const endUtc = utcFromLocal(addDays(dateKey, 1), '00:00');
  return fetchMix({
    start: dateKey,
    end: dateKey,
    startUtc,
    slots: Math.round((endUtc - startUtc) / STEP_MS),
    label: dateKey,
  });
}
