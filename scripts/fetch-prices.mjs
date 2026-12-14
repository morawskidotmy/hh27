#!/usr/bin/env node
/**
 * Fetch one local calendar year of Polish day-ahead prices (RCE) from PSE and
 * write it as the dense quarter-hour CSV the app bundles.
 *
 *   node scripts/fetch-prices.mjs --year 2025
 *
 * PSE serves one business date per request and caps a range query at 100 rows,
 * so the year is fetched a day at a time, four at a time. The API labels the
 * repeated autumn hour with an `a` suffix ("02a:15") and the spring-forward day
 * has 92 slots instead of 96, so the local labels are ignored entirely: every
 * row is placed by its `dtime_utc`, which is the slot's end, and the year is
 * then rebuilt as a contiguous UTC grid. A slot the API does not report is
 * carried forward from its predecessor and counted in the header; the script
 * fails rather than write a file it could not verify.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { parsePriceCsv, serializePriceCsv, describePeriod, isoUtc } from '../src/lib/series.js';
import { addDays, localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

const API = 'https://api.raporty.pse.pl/api/rce-pln';
const SLOT_MINUTES = 15;
const SLOT_MS = SLOT_MINUTES * 60_000;

function parseArgs(argv) {
  const args = { year: new Date().getUTCFullYear() - 1, out: null, concurrency: 4 };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--year') args.year = Number(argv[++i]);
    else if (flag === '--out') args.out = argv[++i];
    else if (flag === '--concurrency') args.concurrency = Number(argv[++i]);
    else throw new Error(`unknown argument: ${flag}`);
  }
  if (!Number.isInteger(args.year) || args.year < 2025) {
    throw new Error('--year must be 2025 or later; PSE has no household price data before that');
  }
  args.out ??= `src/data/prices-${args.year}.csv`;
  return args;
}

async function getJson(url, attempts = 4) {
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
 */
async function pool(items, limit, fn) {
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

async function fetchDay(dateKey) {
  const filter = encodeURIComponent(`business_date eq '${dateKey}'`);
  const body = await getJson(`${API}?$filter=${filter}`);
  const rows = Array.isArray(body?.value) ? body.value : [];

  return rows.map((row) => {
    // dtime_utc is the end of the published period, so the slot starts one
    // step earlier.
    const endUtc = Date.parse(`${String(row.dtime_utc).replace(' ', 'T')}Z`);
    return { startUtc: endUtc - SLOT_MS, price: row.rce_pln, dateKey };
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const year = args.year;

  const firstDate = `${year}-01-01`;
  const lastDate = `${year}-12-31`;
  const startUtc = utcFromLocal(firstDate, '00:00');
  const endUtc = utcFromLocal(`${year + 1}-01-01`, '00:00');
  const slots = Math.round((endUtc - startUtc) / SLOT_MS);
  const todayLocal = localDateKey(Date.now());

  const days = [];
  for (let dateKey = firstDate; dateKey <= lastDate; dateKey = addDays(dateKey, 1)) days.push(dateKey);

  const bySlot = new Map();
  let duplicates = 0;
  let outside = 0;
  let empty = 0;
  const slotCounts = new Map();

  const dayResults = await pool(days, args.concurrency, async (dateKey, index) => {
    const rows = await fetchDay(dateKey);
    if (index % 30 === 0) process.stdout.write(`  ${dateKey} (${index + 1}/${days.length})\n`);
    return { dateKey, rows };
  });

  for (const { dateKey, rows } of dayResults) {
    if (rows.length === 0) {
      if (dateKey >= todayLocal) {
        empty++;
        continue;
      }
      throw new Error(`PSE returned no prices for ${dateKey}`);
    }
    slotCounts.set(rows.length, (slotCounts.get(rows.length) ?? 0) + 1);

    for (const { startUtc: slotStart, price } of rows) {
      if (slotStart < startUtc || slotStart >= endUtc) {
        outside++;
        continue;
      }
      if (bySlot.has(slotStart)) duplicates++;
      if (price === null || price === undefined || !Number.isFinite(Number(price))) continue;
      bySlot.set(slotStart, Math.round(Number(price) * 100) / 100);
    }
  }

  if (outside > 0) throw new Error(`${outside} rows fell outside ${year}`);
  if (duplicates > 0) throw new Error(`${duplicates} duplicate slot timestamps`);

  const prices = new Array(slots);
  const filled = [];
  let previous = null;
  for (let i = 0; i < slots; i++) {
    const value = bySlot.get(startUtc + i * SLOT_MS);
    if (value !== undefined) {
      prices[i] = value;
      previous = value;
    } else {
      filled.push(i);
      prices[i] = previous;
    }
  }

  // A gap at the very start of the year has no predecessor to carry.
  const firstKnown = prices.find((p) => p !== null && p !== undefined);
  if (firstKnown === undefined) throw new Error(`no prices for ${year}`);
  for (const i of filled) if (prices[i] === null || prices[i] === undefined) prices[i] = firstKnown;

  const series = {
    startUtc,
    stepMinutes: SLOT_MINUTES,
    prices,
    meta: {
      source: 'PSE raporty API, entity rce-pln (rynek dnia nastepnego), 15 min',
      sourceUrl: API,
      fetched: isoUtc(Math.floor(Date.now() / 1000) * 1000),
      period: describePeriod({ startUtc, stepMinutes: SLOT_MINUTES, prices }),
      'start-utc': isoUtc(startUtc),
      'step-minutes': String(SLOT_MINUTES),
      slots: String(slots),
      filled: String(filled.length),
      ...(filled.length > 0
        ? { 'filled-slots': filled.map((i) => isoUtc(startUtc + i * SLOT_MS)).join(' ') }
        : {}),
    },
  };

  const notes = [
    `PSE reported ${[...slotCounts.entries()].map(([n, d]) => `${d} day(s) with ${n} slots`).join(', ')}`,
    filled.length === 0
      ? 'No slot was missing: the file is exactly what PSE published.'
      : `${filled.length} slot(s) were missing upstream and repeated the previous price; see filled-slots.`,
  ];

  const outPath = resolve(args.out);
  await mkdir(dirname(outPath), { recursive: true });
  const csv = serializePriceCsv(series, notes);
  await writeFile(outPath, csv);

  // Read it back before declaring success, so a codec bug cannot ship.
  const reloaded = parsePriceCsv(csv);
  if (reloaded.prices.length !== slots) throw new Error('written file does not parse back to the same slot count');

  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;

  console.log(`\n${outPath}`);
  console.log(`  slots     ${slots} (${series.meta.period})`);
  console.log(`  fetched   ${series.meta.fetched}`);
  console.log(`  missing   ${filled.length}`);
  console.log(`  empty day ${empty} (after the last published day)`);
  console.log(`  min/max   ${min.toFixed(2)} .. ${max.toFixed(2)} PLN/MWh`);
  console.log(`  mean      ${mean.toFixed(2)} PLN/MWh`);
  console.log(`  size      ${(csv.length / 1024).toFixed(0)} kB`);
}

main().catch((error) => {
  console.error(`fetch-prices failed: ${error.message}`);
  process.exitCode = 1;
});
