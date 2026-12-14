#!/usr/bin/env node
/**
 * Print the curve PSE published for tomorrow, read the way the plan card reads
 * it.
 *
 *   npm run tomorrow                      # tomorrow, as the page asks for it
 *   npm run tomorrow -- --date 2026-12-13  # any published day
 *
 * The page does this in the browser through `src/lib/tomorrow.js`, so this
 * script is the same code path with a terminal in front of it: it proves the
 * request, the slot arithmetic and the sentence the card falls back to, without
 * a browser and without a screenshot. It exits 1 when the day is not there,
 * which is what makes it usable as a check on a market holiday or before PSE's
 * afternoon publication.
 */

import { DayError, describeDay, readPublishedDay, slotsInDay, tomorrowKey, tomorrowUrl } from '../src/lib/tomorrow.js';
import { localClock, localDateKey } from '../src/lib/warsaw.js';

function parseArgs(argv) {
  const args = { date: tomorrowKey() };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--date') args.date = argv[++i];
    else throw new Error(`unknown argument: ${flag}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new Error('--date must be YYYY-MM-DD');
  return args;
}

async function main() {
  const { date } = parseArgs(process.argv.slice(2));
  const url = tomorrowUrl(date);
  console.log(`asking PSE for ${date}: ${url}`);

  let body;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(25_000),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.json();
  } catch (error) {
    console.error(`  nie udało się pobrać: ${error.message}`);
    console.error(`  ${describeDay({ kind: 'sample', date, now: Date.now(), reason: 'unreachable' }).source}`);
    process.exitCode = 1;
    return;
  }

  let day;
  try {
    day = readPublishedDay(body, date);
  } catch (error) {
    if (!(error instanceof DayError)) throw error;
    const reason = error.reason === 'unpublished' ? 'unpublished' : 'invalid';
    console.error(`  ${error.message}`);
    console.error(`  ${describeDay({ kind: 'sample', date, now: Date.now(), reason }).source}`);
    process.exitCode = 1;
    return;
  }

  const min = Math.min(...day.prices);
  const max = Math.max(...day.prices);
  const mean = day.prices.reduce((sum, value) => sum + value, 0) / day.prices.length;
  const card = describeDay({ kind: 'live', date, now: Date.now() });

  console.log(`  ${day.prices.length} quarter-hours, ${slotsInDay(date)} in the local day`);
  console.log(`  ${min.toFixed(2)} .. ${max.toFixed(2)} PLN/MWh, mean ${mean.toFixed(2)}`);
  console.log(`  first slot ${localClock(day.startUtc)}, last ${localClock(day.startUtc + (day.prices.length - 1) * 15 * 60_000)}`);
  console.log(`  pobrane ${localDateKey(Date.now())}`);
  console.log(`\n  ${card.heading}`);
  console.log(`  ${card.source}`);
  if (date === tomorrowKey()) console.log(`  ${card.carbonNote}`);
}

main().catch((error) => {
  console.error(`tomorrow failed: ${error.message}`);
  process.exitCode = 1;
});
