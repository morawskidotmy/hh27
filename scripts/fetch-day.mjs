#!/usr/bin/env node
/**
 * Rebuild the bundled day the plan screen works on: one local calendar day of
 * Polish day-ahead prices from PSE, the same day's grid carbon intensity from
 * energy-charts, and the same day's Energetyczny Kompas.
 *
 *   node scripts/fetch-day.mjs --date 2026-12-13
 *
 * The series have to be the same day, because the screen draws them on one
 * chart, the slider trades price against carbon, and the recommended tariff's
 * network charge is the day's compass class: a price day paired with another
 * year's carbon or another day's classes would be a picture of a day that never
 * happened. The price comes from the same endpoint and the same slot arithmetic
 * as the bundled year (`scripts/lib/pse.mjs`), the intensity from the same
 * factors and the same formula as `carbon-2025.csv` (`src/lib/carbon.js`), and
 * the classes from the reader the page itself uses for tomorrow
 * (`src/lib/tomorrow.js`), so the sample day and the live day are priced by one
 * method.
 *
 * The file is small and the source publishes a day ahead, so the day can be
 * refreshed whenever the demo needs a current one; `npm run verify:data` checks
 * the years, and `test/tradeoff.test.js` pins what this file says.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { carbonIntensity } from '../src/lib/carbon.js';
import { COMPASS_CLASSES } from '../src/lib/compass.js';
import { compassUrl, readPublishedCompass } from '../src/lib/tomorrow.js';
import { localDateKey } from '../src/lib/warsaw.js';
import { ENERGY_CHARTS, fetchMixDay } from './lib/energy-charts.mjs';
import { PSE, fetchDay, getJson } from './lib/pse.mjs';

function parseArgs(argv) {
  const args = { date: localDateKey(Date.now()), out: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--date') args.date = argv[++i];
    else if (flag === '--out') args.out = argv[++i];
    else throw new Error(`unknown argument: ${flag}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new Error('--date must be YYYY-MM-DD');
  args.out ??= `src/data/day-${args.date}.json`;
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  console.log(`fetching prices, the generation mix and the compass for ${args.date}`);
  const [priceRows, mix, compass] = await Promise.all([
    fetchDay(PSE.prices.api, args.date, PSE.prices.field),
    fetchMixDay(args.date),
    getJson(compassUrl(args.date)).then((body) => readPublishedCompass(body, args.date)),
  ]);

  if (priceRows.length === 0) throw new Error(`PSE reports no prices for ${args.date}`);
  if (priceRows.length !== mix.rows.length) {
    throw new Error(`${priceRows.length} prices against ${mix.rows.length} mix slots`);
  }
  if (compass.classes.length !== priceRows.length) {
    throw new Error(`${compass.classes.length} compass classes against ${priceRows.length} price slots`);
  }

  // Both sources mark the start of the slot on the same UTC grid, so a slot the
  // two disagree about is a bug rather than a missing quarter-hour.
  for (let i = 0; i < priceRows.length; i++) {
    if (priceRows[i].startUtc !== mix.rows[i].startUtc) {
      throw new Error(`slot ${i}: price at ${priceRows[i].startUtc}, mix at ${mix.rows[i].startUtc}`);
    }
  }

  const prices = priceRows.map((row) => {
    const value = Number(row.value);
    if (!Number.isFinite(value)) throw new Error(`unreadable price ${row.value}`);
    return Math.round(value * 100) / 100;
  });
  const carbon = mix.rows.map((row) => {
    const value = carbonIntensity(row.values);
    if (!(value > 0 && value < 1500)) throw new Error(`slot ${row.startUtc}: ${value} g CO2eq/kWh is not a grid mix`);
    return Math.round(value * 100) / 100;
  });

  const day = {
    meta: {
      day: args.date,
      slots: prices.length,
      slotMinutes: 15,
      startUtc: priceRows[0].startUtc,
      unit: 'PLN/MWh',
      carbonUnit: 'g CO2eq/kWh',
      source: 'PSE, cena RCE (rynek dnia następnego), 15 min',
      sourceUrl: PSE.prices.api,
      carbonSource: `${ENERGY_CHARTS.source}; lifecycle factors as in carbon-2025.csv`,
      carbonLicence: mix.license,
      carbonGeneratedAt: mix.generatedAt,
      compassSource: 'PSE raporty API, entity pdgsz (Energetyczny Kompas), usage_fcst, settled hours',
      compassSourceUrl: compassUrl(args.date).split('?')[0],
      fetchedAt: localDateKey(Date.now()),
    },
    prices,
    carbon,
    compass: compass.classes,
  };

  const outPath = resolve(args.out);
  await mkdir(dirname(outPath), { recursive: true });
  const text = `${JSON.stringify(day, null, 1)}\n`;
  await writeFile(outPath, text);

  // Read it back, so a malformed file cannot ship.
  const reloaded = JSON.parse(text);
  if (
    reloaded.prices.length !== prices.length ||
    reloaded.carbon.length !== carbon.length ||
    reloaded.compass.length !== compass.classes.length
  ) {
    throw new Error('written file does not parse back to the same slot count');
  }

  const stat = (values) => ({
    min: Math.min(...values),
    max: Math.max(...values),
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
  });
  const price = stat(prices);
  const co2 = stat(carbon);
  console.log(`  ${prices.length} slots, ${(text.length / 1024).toFixed(1)} kB -> ${outPath}`);
  const classes = COMPASS_CLASSES.map((entry) => ({
    id: entry.id,
    slots: compass.classes.filter((code) => code === entry.code).length,
  }));
  console.log(
    `  prices ${price.min.toFixed(2)}..${price.max.toFixed(2)} PLN/MWh, mean ${price.mean.toFixed(2)}; ` +
      `carbon ${co2.min.toFixed(2)}..${co2.max.toFixed(2)} g CO2eq/kWh, mean ${co2.mean.toFixed(2)}; ` +
      `compass ${classes.map((entry) => `${entry.id} ${entry.slots}`).join(' ')}`,
  );
}

main().catch((error) => {
  console.error(`fetch-day failed: ${error.message}`);
  process.exitCode = 1;
});
