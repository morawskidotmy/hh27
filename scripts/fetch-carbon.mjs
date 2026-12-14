#!/usr/bin/env node
/**
 * Compute one local calendar year of Polish grid carbon intensity from the
 * generation mix and write it as the dense quarter-hour CSV the app bundles.
 *
 *   node scripts/fetch-carbon.mjs --year 2025
 *
 * The mix is not bundled: a year of 19 series is 19 MB, while the intensity
 * derived from it is 250 kB, and nothing in the product plots the individual
 * fuels. The factors, the method and the list of series deliberately left out
 * are written into the file's header by `describeMethod()`, so the numbers
 * carry their own derivation.
 *
 * Re-running this script is the check on the file: unlike the PSE years, which
 * need 365 requests, the whole year arrives in one, so a fresh fetch is cheap
 * enough to repeat.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { carbonIntensity, describeMethod, parseCarbonCsv, serializeCarbonCsv } from '../src/lib/carbon.js';
import { isoUtc } from '../src/lib/series.js';
import { localClock, localDateKey } from '../src/lib/warsaw.js';
import { ENERGY_CHARTS, STEP_MINUTES, fetchMixYear } from './lib/energy-charts.mjs';

function parseArgs(argv) {
  const args = { year: new Date().getUTCFullYear() - 1, out: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--year') args.year = Number(argv[++i]);
    else if (flag === '--out') args.out = argv[++i];
    else throw new Error(`unknown argument: ${flag}`);
  }
  if (!Number.isInteger(args.year) || args.year < 2025) {
    throw new Error('--year must be 2025 or later; the bundled timeline starts there');
  }
  args.out ??= `src/data/carbon-${args.year}.csv`;
  return args;
}

/**
 * @param {number[]} values
 * @returns {{min: number, max: number, mean: number, minSlot: number, maxSlot: number}}
 */
function stats(values) {
  let min = Infinity;
  let max = -Infinity;
  let minSlot = 0;
  let maxSlot = 0;
  let sum = 0;

  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    sum += value;
    if (value < min) {
      min = value;
      minSlot = i;
    }
    if (value > max) {
      max = value;
      maxSlot = i;
    }
  }
  return { min, max, mean: sum / values.length, minSlot, maxSlot };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  console.log(`fetching the Polish generation mix for ${args.year}`);
  const { rows, license } = await fetchMixYear(args.year);

  const values = rows.map((row) => Math.round(carbonIntensity(row.values) * 100) / 100);

  for (let i = 0; i < values.length; i++) {
    // A mix of coal, gas and renewables cannot produce 0 g/kWh, and nothing in
    // the Polish system produces 1500. Either bound means the mix was misread.
    if (!(values[i] > 0 && values[i] < 1500)) {
      throw new Error(`slot ${i} is ${values[i]} g CO2eq/kWh, which is not a grid mix`);
    }
  }

  const first = rows[0].startUtc;
  const last = rows.at(-1).startUtc + STEP_MINUTES * 60_000;
  const period = `${localDateKey(first)} ${localClock(first)} .. ${localDateKey(last)} ${localClock(last)} local`;

  const series = {
    startUtc: first,
    stepMinutes: STEP_MINUTES,
    values,
    meta: {
      source: ENERGY_CHARTS.source,
      sourceUrl: ENERGY_CHARTS.api,
      licence: license,
      fetched: isoUtc(Math.floor(Date.now() / 1000) * 1000),
      period,
      'start-utc': isoUtc(first),
      'step-minutes': String(STEP_MINUTES),
      slots: String(values.length),
      filled: '0',
    },
  };

  const outPath = resolve(args.out);
  await mkdir(dirname(outPath), { recursive: true });
  const csv = serializeCarbonCsv(series, describeMethod());
  await writeFile(outPath, csv);

  // Read it back before declaring success, so a codec bug cannot ship.
  const reloaded = parseCarbonCsv(csv);
  if (reloaded.values.length !== values.length) {
    throw new Error('written file does not parse back to the same slot count');
  }
  if (reloaded.startUtc !== first) throw new Error('written file moved the timeline');

  const { min, max, mean, minSlot, maxSlot } = stats(values);
  const when = (slot) => `${localDateKey(rows[slot].startUtc)} ${localClock(rows[slot].startUtc)}`;

  console.log(`\n${args.out}`);
  console.log(`  slots     ${values.length} (${period})`);
  console.log(`  fetched   ${series.meta.fetched}`);
  console.log(`  min/max   ${min.toFixed(2)} .. ${max.toFixed(2)} g CO2eq/kWh`);
  console.log(`  mean      ${mean.toFixed(2)} g CO2eq/kWh`);
  console.log(`  cleanest  ${when(minSlot)}  ${min.toFixed(0)}`);
  console.log(`  dirtiest  ${when(maxSlot)}  ${max.toFixed(0)}`);
  console.log(`  size      ${(csv.length / 1024).toFixed(0)} kB`);
}

main().catch((error) => {
  console.error(`fetch-carbon failed: ${error.message}`);
  process.exitCode = 1;
});
