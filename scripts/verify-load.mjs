#!/usr/bin/env node
/**
 * Spot check the bundled load year against the live PSE API, to the slot and to
 * the 0.01 MW.
 *
 *   node scripts/verify-load.mjs              # checks src/data/load-2025.csv
 *   node scripts/verify-load.mjs --year 2026
 *
 * Five days are re-fetched: the two the clock changes (92 slots in March, 100
 * in October), the first day of the year, the day of the annual minimum and the
 * day of the annual maximum. A slot placed one step off, or a day whose rows
 * were attached to the wrong date, shows up as a mismatch on at least one.
 *
 * This needs the network, so it is not part of `npm test`; the offline test
 * suite pins the same numbers instead. Exit code 1 on any disagreement.
 */

import { parseLoadCsv } from '../src/lib/load.js';
import { PSE } from './lib/pse.mjs';
import { spotCheck } from './lib/spot-check.mjs';

/** Days worth re-checking, with the reason they were chosen. */
const SPOT_DAYS = [
  { date: '2025-01-01', why: 'first day of the year, holiday demand' },
  { date: '2025-04-21', why: 'the year minimum, 10 463.96 MW at 05:45' },
  { date: '2025-11-24', why: 'the year maximum, 26 134.96 MW at 12:00' },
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
  args.file ??= `src/data/load-${args.year}.csv`;
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { failures } = await spotCheck({
    file: args.file,
    api: PSE.load.api,
    field: PSE.load.field,
    unit: 'MW',
    days: SPOT_DAYS,
    parse: parseLoadCsv,
  });
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`verify-load failed: ${error.message}`);
  process.exitCode = 1;
});
