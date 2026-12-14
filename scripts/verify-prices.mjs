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

import { parsePriceCsv } from '../src/lib/series.js';
import { PSE } from './lib/pse.mjs';
import { spotCheck } from './lib/spot-check.mjs';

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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { failures } = await spotCheck({
    file: args.file,
    api: PSE.prices.api,
    field: PSE.prices.field,
    unit: 'PLN/MWh',
    days: SPOT_DAYS,
    parse: parsePriceCsv,
  });
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`verify-prices failed: ${error.message}`);
  process.exitCode = 1;
});
