#!/usr/bin/env node
/**
 * Choose the price forecast's two constants, offline, and print what they cost.
 *
 * `src/lib/priceforecast.js` has two hyperparameters: how many days of the same
 * type the shape and the level average over, and how much of yesterday's
 * surprise to carry forward. Neither is a matter of taste: this script searches
 * the grid on the bundled 2025 day-ahead year and prints every combination, so
 * the constants in the library are the answer to a measurement.
 *
 * It also answers the question the card has to answer — *does a wrong forecast
 * move the plan?* — by planning the same two cycles on the forecast and settling
 * them on the published curve, day after day, and reporting the difference from
 * the plan the published curve would have produced.
 *
 *   npm run price-forecast
 *
 * The script refuses to finish if the library's constants disagree with the
 * search, so a data refresh or a model change cannot leave the two out of step.
 */

import { readFile } from 'node:fs/promises';

import { calendarFor } from '../src/lib/calendar.js';
import { dailyLoads } from '../src/lib/forecast.js';
import { zlPerMwhValue } from '../src/lib/format.js';
import {
  PRICE_RECENT_WEIGHT,
  PRICE_SHAPE_DAYS,
  backtest,
  describePriceBacktest,
  fitPriceModel,
  forecastPriceDay,
  percent,
} from '../src/lib/priceforecast.js';
import { APPLIANCES, loadShape, planDay } from '../src/lib/schedule.js';
import { parsePriceCsv } from '../src/lib/series.js';

const series = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const calendar = calendarFor({ startUtc: series.startUtc, stepMinutes: series.stepMinutes, slots: series.values.length });
const days = dailyLoads(series.values, calendar);

const SHAPE_GRID = [7, 10, 14, 21, 28];
const WEIGHT_GRID = [0, 0.1, 0.2, 0.3, 0.5, 0.75, 1];

console.log(`Cena dnia następnego, ${days.length} dni roku 2025. Błąd prognozy na odłożonych dniach:\n`);
console.log('  dni kształtu | waga wczoraj | MAE zł/MWh | % ceny dnia');

let best = null;
for (const shapeDays of SHAPE_GRID) {
  for (const weight of WEIGHT_GRID) {
    const result = backtest(days, { shapeDays, weight });
    const line = `  ${String(shapeDays).padStart(12)} | ${String(weight).padStart(12)} | ${zlPerMwhValue(result.model.mae).padStart(10)} | ${percent(result.model.share).padStart(6)}`;
    console.log(line);
    if (best === null || result.model.mae < best.mae) best = { shapeDays, weight, mae: result.model.mae };
  }
}

console.log(`\nNajlepiej: ${best.shapeDays} dni kształtu, waga ${best.weight}, MAE ${zlPerMwhValue(best.mae)} zł/MWh.`);

const result = backtest(days);
console.log(`\nBiblioteka: ${PRICE_SHAPE_DAYS} dni, waga ${PRICE_RECENT_WEIGHT}.`);
console.log(describePriceBacktest(result));
console.log(`Model wygrywa z „tak jak tydzień temu” w ${result.wins} z ${result.days} dni.`);

// What a wrong forecast costs the plan: two cycles planned on the forecast and
// settled on the published curve, against the plan the published curve would
// have produced.
const appliances = APPLIANCES.filter((a) => a.id === 'washing' || a.id === 'dishwasher');
const settle = (placements, prices) =>
  placements.reduce((total, placement) => {
    const shape = loadShape(appliances.find((a) => a.id === placement.id));
    let cost = 0;
    for (let k = 0; k < placement.slots; k++) cost += (prices[placement.startSlot + k] * shape[k] * 0.25) / 1000;
    return total + cost;
  }, 0);

let regret = 0;
let oracle = 0;
let scored = 0;
for (let d = result.firstIndex; d < days.length; d++) {
  const day = days[d];
  const forecast = forecastPriceDay(fitPriceModel(days, d), day.type);
  const predicted = day.minutes.map((minutes) => forecast[minutes / 15]);
  const actual = day.kwh.slice();
  regret += settle(planDay(predicted, appliances).placements, actual) - settle(planDay(actual, appliances).placements, actual);
  oracle += settle(planDay(actual, appliances).placements, actual);
  scored += 1;
}

const grosze = (value) => `${new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)} zł`;
console.log(
  `\nPlan na prognozie kosztuje o ${grosze(regret / scored)} dziennie więcej niż plan na opublikowanej krzywej ` +
    `(a ten kosztuje ${grosze(oracle / scored)}), czyli ${grosze((regret / scored) * 365)} w roku.`,
);

if (best.shapeDays !== PRICE_SHAPE_DAYS || best.weight !== PRICE_RECENT_WEIGHT) {
  throw new Error(
    `the search chose ${best.shapeDays} days at weight ${best.weight}, the library says ${PRICE_SHAPE_DAYS} at ${PRICE_RECENT_WEIGHT}`,
  );
}
