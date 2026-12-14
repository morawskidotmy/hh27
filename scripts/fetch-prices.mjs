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
 *
 * The timeline logic is shared with `fetch-load.mjs`; see `scripts/lib/pse.mjs`.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { parsePriceCsv, serializePriceCsv } from '../src/lib/series.js';
import { PSE, describeFetch, fetchDenseYear, printSummary } from './lib/pse.mjs';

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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { api, field, source } = PSE.prices;

  const { series, filled, emptyDays, slotCounts } = await fetchDenseYear({
    api,
    field,
    source,
    year: args.year,
    concurrency: args.concurrency,
    onProgress: ({ dateKey, index, total }) => process.stdout.write(`  ${dateKey} (${index + 1}/${total})\n`),
  });

  const outPath = resolve(args.out);
  await mkdir(dirname(outPath), { recursive: true });
  const csv = serializePriceCsv(series, describeFetch(slotCounts, filled.length));
  await writeFile(outPath, csv);

  // Read it back before declaring success, so a codec bug cannot ship.
  const reloaded = parsePriceCsv(csv);
  if (reloaded.values.length !== series.values.length) {
    throw new Error('written file does not parse back to the same slot count');
  }

  printSummary({ outPath, series, filled: filled.length, emptyDays, unit: 'PLN/MWh', bytes: csv.length });
}

main().catch((error) => {
  console.error(`fetch-prices failed: ${error.message}`);
  process.exitCode = 1;
});
