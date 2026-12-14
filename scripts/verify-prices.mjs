#!/usr/bin/env node
/**
 * Spot check the bundled price year against the live PSE API, to the grosz.
 *
 *   node scripts/verify-prices.mjs              # checks src/data/prices-2025.csv
 *   node scripts/verify-prices.mjs --year 2026
 *
 * Four days are re-fetched, chosen because they are the ones where a broken
 * slot mapping would show: the first day of the year, the day the year's lowest
 * price was set, and the two days the clock changes (92 slots in March, 100 in
 * October, with PSE's `a`-suffixed labels in the repeated hour).
 *
 * This needs the network, so it is not part of `npm test`; the offline test
 * suite pins the same numbers instead. Exit code 1 on any disagreement.
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { instantOfSlot, parsePriceCsv, slotOfInstant, isoUtc } from '../src/lib/series.js';

const API = 'https://api.raporty.pse.pl/api/rce-pln';
const SLOT_MS = 15 * 60_000;

/** Days worth re-checking, with the reason they were chosen. */
const SPOT_DAYS = [
  { date: '2025-01-01', why: 'first day of the year, negative prices' },
  { date: '2025-06-19', why: 'the year minimum, -532.33 PLN/MWh' },
  { date: '2025-03-30', why: 'summer time starts, 92 slots' },
  { date: '2025-10-26', why: 'summer time ends, 100 slots, "a" labels' },
];

function parseArgs(argv) {
  const args = { year: 2025, file: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--year') args.year = Number(argv[++i]);
    else if (argv[i] === '--file') args.file = argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  args.file ??= `src/data/prices-${args.year}.csv`;
  return args;
}

async function fetchDay(dateKey) {
  const filter = encodeURIComponent(`business_date eq '${dateKey}'`);
  const response = await fetch(`${API}?$filter=${filter}`, {
    signal: AbortSignal.timeout(25_000),
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${dateKey}`);
  const body = await response.json();
  return Array.isArray(body?.value) ? body.value : [];
}

const round2 = (n) => Math.round(n * 100) / 100;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const series = parsePriceCsv(await readFile(resolve(args.file), 'utf8'));

  console.log(`${args.file}: ${series.prices.length} slots from ${isoUtc(series.startUtc)}`);
  console.log(`re-fetching ${SPOT_DAYS.length} days from PSE\n`);

  let failures = 0;
  let checked = 0;

  for (const { date, why } of SPOT_DAYS) {
    const rows = await fetchDay(date);
    if (rows.length === 0) {
      console.log(`  ${date}  FAIL  PSE returned no rows`);
      failures++;
      continue;
    }

    let matched = 0;
    let mismatched = 0;
    let absent = 0;
    let worst = 0;
    const starts = new Set();

    for (const row of rows) {
      const startUtc = Date.parse(`${String(row.dtime_utc).replace(' ', 'T')}Z`) - SLOT_MS;
      starts.add(startUtc);

      const index = slotOfInstant(series, startUtc);
      if (index < 0) {
        absent++;
        continue;
      }
      // The slot must be exactly where the timeline says, not merely close.
      if (instantOfSlot(series, index) !== startUtc) {
        absent++;
        continue;
      }

      const published = round2(Number(row.rce_pln));
      const bundled = series.prices[index];
      const diff = Math.abs(published - bundled);
      worst = Math.max(worst, diff);
      if (diff < 0.005) matched++;
      else mismatched++;
    }

    // Every slot of the day must be present in the file, contiguous, and no
    // extra slot may claim the same instant.
    const sorted = [...starts].sort((a, b) => a - b);
    let gaps = 0;
    for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] !== SLOT_MS) gaps++;

    checked += rows.length;
    const ok = mismatched === 0 && absent === 0 && gaps === 0 && matched === rows.length;
    if (!ok) failures++;

    const detail = [
      `${matched}/${rows.length} matched`,
      mismatched > 0 ? `${mismatched} mismatched` : null,
      absent > 0 ? `${absent} not in the file` : null,
      gaps > 0 ? `${gaps} gaps in the day` : null,
      `max diff ${worst.toFixed(2)} PLN/MWh`,
    ]
      .filter(Boolean)
      .join(', ');

    console.log(`  ${date}  ${ok ? 'ok  ' : 'FAIL'}  ${detail}`);
    console.log(`                ${why}`);
  }

  console.log(`\n${checked} published rows checked, ${failures} day(s) failed`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`verify-prices failed: ${error.message}`);
  process.exitCode = 1;
});
