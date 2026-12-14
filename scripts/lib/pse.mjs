/**
 * Reading PSE's public API into the dense year the app bundles.
 *
 * Both PSE entities the product uses — `rce-pln` (day-ahead price) and
 * `kse-load` (national demand) — answer the same way: one business date per
 * request, at most 100 rows, `dtime_utc` marking the *end* of a 15-minute
 * period, and no usable local labels. The year is therefore fetched a day at a
 * time and rebuilt as a contiguous UTC grid, and a slot the API does not report
 * is carried forward from its predecessor and counted in the header.
 *
 * This lives here rather than in each fetch script so the two datasets cannot
 * drift apart in how a slot is placed on the timeline.
 */

import { describePeriod, isoUtc } from '../../src/lib/series.js';
import { addDays, localDateKey, utcFromLocal } from '../../src/lib/warsaw.js';

/** Minutes covered by one slot. */
export const SLOT_MINUTES = 15;

/** Milliseconds covered by one slot. */
export const SLOT_MS = SLOT_MINUTES * 60_000;

/** The two PSE entities, by what they carry. */
export const PSE = {
  prices: {
    api: 'https://api.raporty.pse.pl/api/rce-pln',
    field: 'rce_pln',
    source: 'PSE raporty API, entity rce-pln (rynek dnia nastepnego), 15 min',
  },
  load: {
    api: 'https://api.raporty.pse.pl/api/kse-load',
    field: 'load_actual',
    source: 'PSE raporty API, entity kse-load (KSE), load_actual, 15 min',
  },
};

/**
 * GET JSON with a timeout and a few spaced retries, so one flaky minute does
 * not throw away a year of requests.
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
        signal: AbortSignal.timeout(25_000),
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((r) => setTimeout(r, 600 * attempt * attempt));
    }
  }
  throw new Error(`${url} failed after ${attempts} attempts: ${lastError.message}`);
}

/**
 * Run `fn` over `items` with at most `limit` in flight, preserving order.
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * One business date, placed on the UTC timeline. `dtime_utc` is the end of the
 * published period, so the slot starts one step earlier.
 *
 * @param {string} api
 * @param {string} dateKey
 * @param {string} field
 * @returns {Promise<{startUtc: number, value: any}[]>}
 */
export async function fetchDay(api, dateKey, field) {
  const filter = encodeURIComponent(`business_date eq '${dateKey}'`);
  const body = await getJson(`${api}?$filter=${filter}`);
  const rows = Array.isArray(body?.value) ? body.value : [];

  return rows.map((row) => ({
    startUtc: Date.parse(`${String(row.dtime_utc).replace(' ', 'T')}Z`) - SLOT_MS,
    value: row[field],
  }));
}

/**
 * A local calendar year as date keys, "2025-01-01" .. "2025-12-31".
 * @param {number} year
 * @returns {string[]}
 */
export function daysOfYear(year) {
  const days = [];
  for (let dateKey = `${year}-01-01`; dateKey <= `${year}-12-31`; dateKey = addDays(dateKey, 1)) {
    days.push(dateKey);
  }
  return days;
}

/**
 * Fetch one local calendar year of a PSE entity and return the dense series the
 * repository bundles, with its provenance in the header.
 *
 * @param {object} options
 * @param {string} options.api
 * @param {string} options.field
 * @param {number} options.year
 * @param {string} options.source
 * @param {number} [options.concurrency]
 * @param {number} [options.round] decimals to keep
 * @param {(progress: {dateKey: string, index: number, total: number}) => void} [options.onProgress]
 * @returns {Promise<{
 *   series: import('../../src/lib/series.js').DenseSeries,
 *   filled: number[],
 *   emptyDays: number,
 *   slotCounts: Map<number, number>,
 * }>}
 */
export async function fetchDenseYear({
  api,
  field,
  year,
  source,
  concurrency = 4,
  round = 2,
  onProgress,
}) {
  const startUtc = utcFromLocal(`${year}-01-01`, '00:00');
  const endUtc = utcFromLocal(`${year + 1}-01-01`, '00:00');
  const slots = Math.round((endUtc - startUtc) / SLOT_MS);
  const todayLocal = localDateKey(Date.now());
  const days = daysOfYear(year);

  const bySlot = new Map();
  let duplicates = 0;
  let outside = 0;
  let emptyDays = 0;
  const slotCounts = new Map();

  const dayResults = await pool(days, concurrency, async (dateKey, index) => {
    const rows = await fetchDay(api, dateKey, field);
    if (index % 30 === 0) onProgress?.({ dateKey, index, total: days.length });
    return { dateKey, rows };
  });

  for (const { dateKey, rows } of dayResults) {
    if (rows.length === 0) {
      if (dateKey >= todayLocal) {
        emptyDays++;
        continue;
      }
      throw new Error(`PSE returned no rows for ${dateKey}`);
    }
    slotCounts.set(rows.length, (slotCounts.get(rows.length) ?? 0) + 1);

    for (const { startUtc: slotStart, value } of rows) {
      if (slotStart < startUtc || slotStart >= endUtc) {
        outside++;
        continue;
      }
      if (bySlot.has(slotStart)) duplicates++;
      if (value === null || value === undefined || !Number.isFinite(Number(value))) continue;
      bySlot.set(slotStart, Math.round(Number(value) * 10 ** round) / 10 ** round);
    }
  }

  if (outside > 0) throw new Error(`${outside} rows fell outside ${year}`);
  if (duplicates > 0) throw new Error(`${duplicates} duplicate slot timestamps`);

  const values = new Array(slots);
  const filled = [];
  let previous = null;
  for (let i = 0; i < slots; i++) {
    const value = bySlot.get(startUtc + i * SLOT_MS);
    if (value !== undefined) {
      values[i] = value;
      previous = value;
    } else {
      filled.push(i);
      values[i] = previous;
    }
  }

  // A gap at the very start of the year has no predecessor to carry.
  const firstKnown = values.find((v) => v !== null && v !== undefined);
  if (firstKnown === undefined) throw new Error(`no ${field} values for ${year}`);
  for (const i of filled) if (values[i] === null || values[i] === undefined) values[i] = firstKnown;

  const series = {
    startUtc,
    stepMinutes: SLOT_MINUTES,
    values,
    meta: {
      source,
      sourceUrl: api,
      fetched: isoUtc(Math.floor(Date.now() / 1000) * 1000),
      period: describePeriod({ startUtc, stepMinutes: SLOT_MINUTES, values }),
      'start-utc': isoUtc(startUtc),
      'step-minutes': String(SLOT_MINUTES),
      slots: String(slots),
      filled: String(filled.length),
      ...(filled.length > 0
        ? { 'filled-slots': filled.map((i) => isoUtc(startUtc + i * SLOT_MS)).join(' ') }
        : {}),
    },
  };

  return { series, filled, emptyDays, slotCounts };
}

/**
 * Print what was written: the span, the gaps, the extremes, the size.
 *
 * @param {object} options
 * @param {string} options.outPath
 * @param {import('../../src/lib/series.js').DenseSeries} options.series
 * @param {number} options.filled
 * @param {number} options.emptyDays
 * @param {string} options.unit
 * @param {number} options.bytes
 */
export function printSummary({ outPath, series, filled, emptyDays, unit, bytes }) {
  const { values, meta } = series;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;

  console.log(`\n${outPath}`);
  console.log(`  slots     ${values.length} (${meta.period})`);
  console.log(`  fetched   ${meta.fetched}`);
  console.log(`  missing   ${filled}`);
  console.log(`  empty day ${emptyDays} (after the last published day)`);
  console.log(`  min/max   ${min.toFixed(2)} .. ${max.toFixed(2)} ${unit}`);
  console.log(`  mean      ${mean.toFixed(2)} ${unit}`);
  console.log(`  size      ${(bytes / 1024).toFixed(0)} kB`);
}

/**
 * The comment lines a regenerated file carries above its header fields.
 *
 * @param {Map<number, number>} slotCounts
 * @param {number} filled
 * @returns {string[]}
 */
export function describeFetch(slotCounts, filled) {
  return [
    `PSE reported ${[...slotCounts.entries()].map(([n, d]) => `${d} day(s) with ${n} slots`).join(', ')}`,
    filled === 0
      ? 'No slot was missing: the file is exactly what PSE published.'
      : `${filled} slot(s) were missing upstream and repeated the previous value; see filled-slots.`,
  ];
}
