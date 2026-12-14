#!/usr/bin/env node
/**
 * Fetch one local calendar year of Polish national load (KSE) from PSE and
 * write it as the dense quarter-hour CSV the app bundles.
 *
 *   node scripts/fetch-load.mjs --year 2025
 *
 * `load_actual` is the realised demand in MW; `load_fcst` is PSE's own
 * day-ahead forecast for the same slot, which nothing in the product reads, so
 * it is not bundled. One column keeps the year at about 300 kB.
 *
 * The slot placement, the gap filling and the header are the same code the
 * price year uses (`scripts/lib/pse.mjs`), so a slot index in `load-2025.csv`
 * and in `prices-2025.csv` name the same quarter-hour.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { parseLoadCsv, serializeLoadCsv } from '../src/lib/load.js';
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
    throw new Error('--year must be 2025 or later; the bundled series start there');
  }
  args.out ??= `src/data/load-${args.year}.csv`;
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { api, field, source } = PSE.load;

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
  const csv = serializeLoadCsv(series, describeFetch(slotCounts, filled.length));
  await writeFile(outPath, csv);

  // Read it back before declaring success, so a codec bug cannot ship.
  const reloaded = parseLoadCsv(csv);
  if (reloaded.values.length !== series.values.length) {
    throw new Error('written file does not parse back to the same slot count');
  }

  printSummary({ outPath, series, filled: filled.length, emptyDays, unit: 'MW', bytes: csv.length });
}

main().catch((error) => {
  console.error(`fetch-load failed: ${error.message}`);
  process.exitCode = 1;
});
