#!/usr/bin/env node
/**
 * Print the curve PSE published for tomorrow, read the way the plan card reads
 * it — including the tariff the card plans on and the plan itself.
 *
 *   npm run tomorrow                        # tomorrow, on the recommended tariff
 *   npm run tomorrow -- --date 2026-12-13   # any published day
 *   npm run tomorrow -- --tariff tauron-g12w
 *
 * The page does this in the browser through `src/lib/tomorrow.js` and
 * `src/lib/daytariff.js`, so this script is the same code path with a terminal
 * in front of it: it proves the two requests, the slot arithmetic, the day's
 * classes, the tariff price and the placement, without a browser and without a
 * screenshot. It exits 1 when the day is not there, which is what makes it
 * usable as a check on a market holiday or before PSE's afternoon publication.
 */

import { readFile } from 'node:fs/promises';

import { auditFor } from '../src/lib/audit.js';
import { calendarFor } from '../src/lib/calendar.js';
import { classCounts, parseCompassCsv } from '../src/lib/compass.js';
import { dayClock } from '../src/lib/dayclock.js';
import { classWindows, dayTariffFor } from '../src/lib/daytariff.js';
import { dailyLoads, dayTypeOf, forecastForDate } from '../src/lib/forecast.js';
import { kwh, money, num } from '../src/lib/format.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from '../src/lib/profile.js';
import { APPLIANCES, NAIVE_TIMES, connectionKw, planDay, planFixed } from '../src/lib/schedule.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { resolveTariffs, tariffName } from '../src/lib/tariff.js';
import {
  DayError,
  compassUrl,
  describeDay,
  readPublishedCompass,
  readPublishedDay,
  slotsInDay,
  tomorrowKey,
  tomorrowUrl,
} from '../src/lib/tomorrow.js';
import { localClock, localDateKey } from '../src/lib/warsaw.js';

const WEEKDAYS = ['niedzielę', 'poniedziałek', 'wtorek', 'środę', 'czwartek', 'piątek', 'sobotę'];
const MONTHS = [
  'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
  'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia',
];

function parseArgs(argv) {
  const args = { date: tomorrowKey(), tariff: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--date') args.date = argv[++i];
    else if (flag === '--tariff') args.tariff = argv[++i];
    else throw new Error(`unknown argument: ${flag}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new Error('--date must be YYYY-MM-DD');
  return args;
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25_000), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function main() {
  const { date, tariff } = parseArgs(process.argv.slice(2));
  console.log(`asking PSE for ${date}\n  price   ${tomorrowUrl(date)}\n  compass ${compassUrl(date)}`);

  let body;
  let compassBody;
  try {
    [body, compassBody] = await Promise.all([getJson(tomorrowUrl(date)), getJson(compassUrl(date))]);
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

  // The compass is what prices the recommended tariff's network, so a day
  // without it is printed without the tariff rather than with an invented class.
  let classes = null;
  try {
    classes = readPublishedCompass(compassBody, date).classes;
  } catch (error) {
    if (!(error instanceof DayError)) throw error;
    console.log(`  kompas: ${error.message} — plan policzy się pod cenę giełdową`);
  }

  const min = Math.min(...day.prices);
  const max = Math.max(...day.prices);
  const mean = day.prices.reduce((sum, value) => sum + value, 0) / day.prices.length;
  const card = describeDay({ kind: 'live', date, now: Date.now() });
  const clock = dayClock(day.startUtc, day.prices.length);

  console.log(`  ${day.prices.length} quarter-hours, ${slotsInDay(date)} in the local day`);
  console.log(`  ${min.toFixed(2)} .. ${max.toFixed(2)} PLN/MWh, mean ${mean.toFixed(2)}`);
  console.log(`  first slot ${localClock(day.startUtc)}, last ${localClock(day.startUtc + (day.prices.length - 1) * 15 * 60_000)}`);
  console.log(`  pobrane ${localDateKey(Date.now())}`);
  console.log(`\n  ${card.heading}`);
  console.log(`  ${card.source}`);
  if (date === tomorrowKey()) console.log(`  ${card.carbonNote}`);

  // The household the page opens on, priced the way the report prices it, so
  // the tariff named here is the one the card would name.
  const [tariffs, carbonText, pricesText, compassText] = await Promise.all([
    readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8').then(JSON.parse),
    readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'),
    readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'),
    readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'),
  ]);
  const terms = resolveTariffs(tariffs).terms;
  const timeline = profileYear();
  const audit = auditFor({
    answers: DEFAULT_ANSWERS,
    data: tariffs,
    operatorId: 'tauron',
    currentGroup: 'G11',
    phases: 'singlePhase',
    prices: parsePriceCsv(pricesText),
    carbon: null,
    compass: parseCompassCsv(compassText),
    priceYear: parsePriceCsv(pricesText),
    timeline,
  });

  const option =
    tariff === null ? audit.best.option : audit.rows.map((row) => row.option).find((entry) => entry.id === tariff);
  if (option === undefined) {
    console.error(`  nie znam taryfy ${tariff}; dostępne: ${audit.rows.map((row) => row.option.id).join(', ')}`);
    process.exitCode = 1;
    return;
  }

  const priced = dayTariffFor({
    option,
    terms,
    day: { startUtc: day.startUtc, prices: day.prices },
    compass: classes,
    compassAt: classes === null ? null : Date.now(),
    recommended: tariff === null,
    clock,
  });

  console.log(`\n  ${tariffName(option)}${tariff === null ? ' (najtańsza w raporcie roku)' : ''}`);
  console.log(`  ${priced.note}`);
  console.log(`  cena ${priced.min.toFixed(2)} .. ${priced.max.toFixed(2)} PLN/MWh${priced.flat ? ' — jedna cena w całej dobie' : ''}`);
  if (classes !== null && option.zoneSource === 'compass') {
    const counts = classCounts({ values: classes });
    console.log(`  kompas ${counts.map((entry) => `${entry.id} ${(entry.share * 100).toFixed(0)}%`).join(' ')}`);
    const windows = classWindows(priced.zones).filter((run) => run.zone === 'S3' || run.zone === 'S4');
    if (windows.length > 0) {
      console.log(
        `  droga sieć ${windows.map((run) => `${run.zone} ${clock.label(run.first)}–${clock.label(run.last + 1)}`).join(', ')}`,
      );
    }
  }

  // The plan as the card builds it: the household's usual times against the
  // search, on the forecast background of this day and under its own fuse.
  const answers = audit.answers;
  const [year, month, dayOfMonth] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, dayOfMonth)).getUTCDay();
  const background = profileFor({ ...answers, appliances: [], car: 'none' }, timeline);
  const forecast = forecastForDate(dailyLoads(background.kwhPerSlot, calendarFor(timeline)), {
    month,
    day: dayOfMonth,
    type: dayTypeOf(weekday, weekday === 0 || weekday === 6),
  });
  const baseline = clock.sample(forecast.kwhPerSlot).map((value) => value / 0.25);
  const appliances = APPLIANCES.filter((appliance) => answers.appliances.includes(appliance.id));
  if (appliances.length === 0) {
    console.log('\n  to gospodarstwo nie ma elastycznych urządzeń — plan nie istnieje');
    return;
  }

  const fuseKw = connectionKw(answers);
  const naive = planFixed(priced.prices, NAIVE_TIMES, appliances, { baseline, clock });
  const searched = planDay(priced.prices, appliances, { fuseKw, baseline, clock });
  const planned = priced.flat && naive.peakKw <= fuseKw + 1e-9 ? naive : searched;

  console.log(
    `\n  ${WEEKDAYS[weekday]} ${dayOfMonth} ${MONTHS[month - 1]}: przyłącze ${num(fuseKw)} kW, ` +
      `tło domu ${kwh(clock.sample(forecast.kwhPerSlot).reduce((sum, value) => sum + value, 0))}`,
  );
  for (const placement of planned.placements) {
    const usual = naive.placements.find((entry) => entry.id === placement.id);
    const moved = usual === undefined || usual.startSlot === placement.startSlot ? '' : ` (zwykle ${clock.label(usual.startSlot)})`;
    console.log(
      `  ${placement.name.padEnd(24)} ${clock.label(placement.startSlot)}${moved.padEnd(18)} ` +
        `${kwh(placement.kwh).padStart(8)}  ${money(placement.cost)}`,
    );
  }
  const saving = naive.cost - planned.cost;
  console.log(
    `  razem ${money(planned.cost)} zamiast ${money(naive.cost)} — ${money(saving)} na dobę` +
      (saving > 0.005 ? '' : ' (ta taryfa niczego nie przesuwa)'),
  );
  console.log(
    `  szczyt ${num(naive.peakKw)} kW bez planu, ${num(planned.peakKw)} kW z planem przy ${num(fuseKw)} kW`,
  );
}

main().catch((error) => {
  console.error(`tomorrow failed: ${error.message}`);
  process.exitCode = 1;
});
