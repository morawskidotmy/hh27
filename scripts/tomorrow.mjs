#!/usr/bin/env node
/**
 * Print the curve PSE published for tomorrow, read the way the plan card reads
 * it — including the tariff the card plans on and the plan itself.
 *
 *   npm run tomorrow                        # tomorrow, on the recommended tariff
 *   npm run tomorrow -- --date 2026-12-13   # any published day
 *   npm run tomorrow -- --tariff tauron-g12w
 *
 * The page does this in the browser through `src/lib/tomorrow.js`,
 * `src/lib/priceforecast.js` and `src/lib/daytariff.js`, so this script is the
 * same code path with a terminal in front of it: it proves the requests, the slot
 * arithmetic, the day's classes, the tariff price and the placement, without a
 * browser and without a screenshot.
 *
 * Before PSE's afternoon publication there is no curve to print, and the script
 * does what the card does: it fetches the last fortnight of published prices and
 * prints the forecast, with the error that forecast scores on the bundled year.
 * It exits 1 only when neither a published day nor a forecast can be made — a
 * market holiday, or no network.
 */

import { readFile } from 'node:fs/promises';

import { auditFor } from '../src/lib/audit.js';
import { calendarAt, calendarFor } from '../src/lib/calendar.js';
import { classCounts, parseCompassCsv } from '../src/lib/compass.js';
import { dayClock } from '../src/lib/dayclock.js';
import { dayTariffFor } from '../src/lib/daytariff.js';
import { dailyLoads, dayTypeOf, forecastForDate } from '../src/lib/forecast.js';
import { describeRoofDay, dayRoofFor, modelSurplusDay, withRoofBill } from '../src/lib/roofday.js';
import { backtest as priceBacktest, fitPriceModel, forecastPriceDay } from '../src/lib/priceforecast.js';
import { kwh, money, num } from '../src/lib/format.js';
import { DEFAULT_ANSWERS, profileFor, profileYear, pvProductionFor } from '../src/lib/profile.js';
import { APPLIANCES, NAIVE_TIMES, connectionKw, planDay, planFixed } from '../src/lib/schedule.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { resolveTariffs, tariffName } from '../src/lib/tariff.js';
import {
  DayError,
  HISTORY_DAYS,
  compassUrl,
  describeDay,
  historyUrl,
  readPriceHistory,
  readPublishedCompass,
  readPublishedDay,
  slotsInDay,
  tomorrowKey,
  tomorrowUrl,
} from '../src/lib/tomorrow.js';
import { localClock, localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

const WEEKDAYS = ['niedzielę', 'poniedziałek', 'wtorek', 'środę', 'czwartek', 'piątek', 'sobotę'];
const MONTHS = [
  'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
  'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia',
];

function parseArgs(argv) {
  const args = { date: tomorrowKey(), tariff: null, pv: 0 };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--date') args.date = argv[++i];
    else if (flag === '--tariff') args.tariff = argv[++i];
    else if (flag === '--pv') args.pv = Number(argv[++i]);
    else throw new Error(`unknown argument: ${flag}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new Error('--date must be YYYY-MM-DD');
  if (!(args.pv >= 0 && args.pv <= 30)) throw new Error('--pv must be 0 to 30 kWp');
  return args;
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25_000), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * The forecast the card would show, or null when it cannot be fitted.
 *
 * `prices` is the bundled year, which is what the forecast's error is measured
 * on — the same measurement the page makes, so the terminal and the card print
 * the same number.
 */
async function forecastDay(date, prices) {
  try {
    const history = readPriceHistory(await getJson(historyUrl(date)), { end: date, days: HISTORY_DAYS });
    const days = dailyLoads(history.values, calendarFor(history));
    const model = fitPriceModel(days, days.length);
    const startUtc = utcFromLocal(date);
    const at = calendarAt(startUtc + 12 * 3_600_000);
    const clock = dayClock(startUtc, slotsInDay(date));
    const forecast = clock.sample(forecastPriceDay(model, dayTypeOf(at.weekday, at.free)));
    const yearDays = dailyLoads(
      prices.values,
      calendarFor({ startUtc: prices.startUtc, stepMinutes: prices.stepMinutes, slots: prices.values.length }),
    );
    const scored = priceBacktest(yearDays, { shapeDays: model.shapeDays });
    return {
      day: { date, startUtc, prices: forecast },
      error: { days: model.shapeDays, share: scored.model.share },
      first: history.first,
    };
  } catch (error) {
    console.log(`  prognoza: ${error.message}`);
    return null;
  }
}

async function main() {
  const { date, tariff, pv } = parseArgs(process.argv.slice(2));
  console.log(`asking PSE for ${date}\n  price   ${tomorrowUrl(date)}\n  compass ${compassUrl(date)}`);

  // Read before the requests: the forecast path needs the bundled price year to
  // print the error it scores, and the report path needs all four.
  const [tariffs, carbonText, pricesText, compassText] = await Promise.all([
    readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8').then(JSON.parse),
    readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'),
    readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'),
    readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'),
  ]);
  const priceYear = parsePriceCsv(pricesText);

  let body;
  let compassBody;
  try {
    [body, compassBody] = await Promise.all([getJson(tomorrowUrl(date)), getJson(compassUrl(date))]);
  } catch (error) {
    console.error(`  nie udało się pobrać: ${error.message}`);
    const card = describeDay({ kind: 'sample', date, now: Date.now(), reason: 'unreachable' });
    console.error(`  ${card.method}`);
    process.exitCode = 1;
    return;
  }

  let day = null;
  let card = null;
  try {
    day = readPublishedDay(body, date);
    card = describeDay({ kind: 'live', date, now: Date.now() });
  } catch (error) {
    if (!(error instanceof DayError)) throw error;
    console.error(`  ${error.message}`);
    if (error.reason === 'unpublished') {
      const made = await forecastDay(date, priceYear);
      if (made !== null) {
        console.log(`  prognoza z ${made.error.days} dób, od ${made.first}`);
        day = made.day;
        card = describeDay({ kind: 'forecast', date, now: Date.now(), error: made.error });
      }
    }
    if (day === null) {
      const reason = error.reason === 'unpublished' ? 'unpublished' : 'invalid';
      console.error(`  ${describeDay({ kind: 'sample', date, now: Date.now(), reason }).method}`);
      process.exitCode = 1;
      return;
    }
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
  const clock = dayClock(day.startUtc, day.prices.length);

  console.log(`  ${day.prices.length} quarter-hours, ${slotsInDay(date)} in the local day`);
  console.log(`  ${min.toFixed(2)} .. ${max.toFixed(2)} PLN/MWh, mean ${mean.toFixed(2)}`);
  console.log(`  first slot ${localClock(day.startUtc)}, last ${localClock(day.startUtc + (day.prices.length - 1) * 15 * 60_000)}`);
  if (card.flag === null) console.log(`  pobrane ${localDateKey(Date.now())}`);
  console.log(`\n  ${card.heading}`);
  console.log(`  ${card.flag === null ? card.provenance : card.flag.text}`);
  console.log(`  ${card.method}`);
  if (date === tomorrowKey()) console.log(`  ${card.carbonNote}`);

  // The household the page opens on, priced the way the report prices it, so
  // the tariff named here is the one the card would name.
  const terms = resolveTariffs(tariffs).terms;
  const timeline = profileYear();
  const answers = { ...DEFAULT_ANSWERS, pvKwp: pv };
  const audit = auditFor({
    answers,
    data: tariffs,
    operatorId: 'tauron',
    currentGroup: 'G11',
    phases: 'singlePhase',
    prices: priceYear,
    carbon: null,
    compass: parseCompassCsv(compassText),
    priceYear,
    timeline,
  });

  const option =
    tariff === null ? audit.best.option : audit.rows.map((row) => row.option).find((entry) => entry.id === tariff);
  if (option === undefined) {
    console.error(`  nie znam taryfy ${tariff}; dostępne: ${audit.rows.map((row) => row.option.id).join(', ')}`);
    process.exitCode = 1;
    return;
  }

  // The household's roof, on the model's own surplus for this month and day type
  // — the same series the year plan spends, so the card and the year agree.
  const house = profileFor({ ...answers, appliances: [], car: 'none' }, timeline);
  const month = Number(date.slice(5, 7));
  const free = calendarAt(utcFromLocal(date) + 12 * 3_600_000).free === 1;
  const roof =
    pv > 0
      ? dayRoofFor({
          productionKwh: pvProductionFor({ date, clock, pvKwp: pv }),
          surplusKwh: clock.sample(
            modelSurplusDay({ surplus: house.pvSurplusKwh, calendar: calendarFor(timeline), month, free }),
          ),
        })
      : null;

  const priced = dayTariffFor({
    option,
    terms,
    day: { startUtc: day.startUtc, prices: day.prices },
    compass: classes,
    clock,
    roof,
  });

  console.log(`\n  ${tariffName(option)}${tariff === null ? ' (najtańsza w raporcie roku)' : ''}`);
  console.log(`  krzywa: ${priced.basis}`);
  console.log(`  cena ${priced.min.toFixed(2)} .. ${priced.max.toFixed(2)} PLN/MWh${priced.flat ? ' — jedna cena w całej dobie' : ''}`);
  if (classes !== null && option.zoneSource === 'compass') {
    const counts = classCounts({ values: classes });
    console.log(`  kompas ${counts.map((entry) => `${entry.id} ${(entry.share * 100).toFixed(0)}%`).join(' ')}`);
  }
  if (priced.window !== null) console.log(`  ${priced.window.text}`);
  const roofLine = describeRoofDay(roof, clock);
  if (roofLine !== null) console.log(`  ${roofLine.text}`);

  // The plan as the card builds it: the household's usual times against the
  // search, on the forecast background of this day and under its own fuse.
  const [year, monthOfDay, dayOfMonth] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, monthOfDay - 1, dayOfMonth)).getUTCDay();
  const forecast = forecastForDate(dailyLoads(house.kwhPerSlot, calendarFor(timeline)), {
    month: monthOfDay,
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
  const surplusKwh = roof !== null && roof.spareKwh > 0 ? roof.surplusKwh : null;
  const billed = (arm) =>
    surplusKwh === null ? arm : withRoofBill(arm, { appliances, prices: priced.tariffPrices, surplusKwh });
  const naive = billed(planFixed(priced.prices, NAIVE_TIMES, appliances, { baseline, clock }));
  const searched = billed(planDay(priced.prices, appliances, { fuseKw, baseline, clock }));
  const planned = priced.flat && naive.peakKw <= fuseKw + 1e-9 ? naive : searched;

  console.log(
    `\n  ${WEEKDAYS[weekday]} ${dayOfMonth} ${MONTHS[monthOfDay - 1]}: przyłącze ${num(fuseKw)} kW, ` +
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
