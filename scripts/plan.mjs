#!/usr/bin/env node
/**
 * What moving the flexible loads is worth over a whole year.
 *
 * The audit prices a household at unchanged habits. This script answers the next
 * question: keep the tariff, move the wash, the dishwasher and the car, and what
 * changes? It runs every one of the 365 bundled days through
 * `src/lib/schedule.js` — with the household's own connection as a hard cap and
 * every cycle under its deadline — and bills the two arms with the same engine
 * the report uses.
 *
 *   npm run plan
 *   npm run plan -- --building house --heating heatPump --hot-water heatPump --car ev
 *   npm run plan -- --fuse 9            # a smaller connection than the answers imply
 *
 * The number to read first is the last one: the plan's saving on the dynamic
 * contract against the premium that contract costs at unchanged habits. It is
 * the honest form of the product's claim — moving load is worth something, and
 * this is how much of the dynamic price it pays for.
 */

import { readFile } from 'node:fs/promises';

import { auditFor } from '../src/lib/audit.js';
import { tariffName } from '../src/lib/tariff.js';
import { parseCarbonCsv } from '../src/lib/carbon.js';
import { parseCompassCsv } from '../src/lib/compass.js';
import { MeterError, parseMeterCsv } from '../src/lib/meter.js';
import { afterPlanFor, backgroundYear, describeAfterPlan, flexibleLoads, planYearForOptions } from '../src/lib/plan-year.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { describeAnswers, profileYear } from '../src/lib/profile.js';
import { connectionKw } from '../src/lib/schedule.js';
import { marginalPricesFor, resolveTariffs } from '../src/lib/tariff.js';
import { planYearTradeoff } from '../src/lib/tradeoff.js';
import { localDateKey } from '../src/lib/warsaw.js';
import { answersFromArgs, pln, whole } from './lib/answers.mjs';

const { answers, operator, phases, targetKwh, fuseKw } = answersFromArgs(process.argv.slice(2));

// A meter export replaces the model's year and its background, as it does in
// the page: the plan's fuse is then checked against the house the household
// measured, with the cycles the plan moves taken out of it.
const meterAt = process.argv.indexOf('--meter');
let meter = null;
if (meterAt !== -1) {
  const path = process.argv[meterAt + 1];
  if (path === undefined) {
    console.error('--meter needs a path to a CSV export');
    process.exit(1);
  }
  try {
    meter = parseMeterCsv(await readFile(path, 'utf8'));
  } catch (error) {
    console.error(
      error instanceof MeterError
        ? `Nie mogę wczytać pliku: ${error.message}`
        : `Nie mogę otworzyć pliku ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
if (data.operators[operator] === undefined) {
  console.error(`--operator needs one of: ${Object.keys(data.operators).join(', ')}`);
  process.exit(1);
}

const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const carbon = parseCarbonCsv(await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'));
const compass = parseCompassCsv(await readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'));
const timeline = profileYear();
const { options, terms } = resolveTariffs(data);

/** A power in kW with a Polish comma and no trailing zeros: 5,75 / 11. */
const kw = (value) => value.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');

/** A mass in kg: a year's cycles are hundreds, a day's are single digits. */
const kg = (value) => `${value >= 100 ? whole(value) : value.toFixed(1).replace('.', ',')} kg`;

const audit = auditFor({ answers, data, priceYear: prices, compass, operatorId: operator, currentGroup: 'G11', phases, timeline, meter });
const mine = audit.rows.map((row) => row.option);
// The background the fuse is checked against: the model's, or the household's
// own year with the cycles taken out at the hours the meter shows them.
const { kwhPerSlot: background, surplus, hours, loads } = backgroundYear({
  answers,
  timeline,
  measured: audit.measuredYear === null ? null : audit.measuredYear.kwhPerSlot,
});
// Every tariff is planned on its own marginal price, so each row is the best that
// offer can do rather than the same plan read against a different bill. The
// household's usual hours come with the background, so a metered plan is measured
// against the year the meter measured rather than the model's evening.
const { rows } = planYearForOptions({ answers, prices, options: mine, terms, timeline, phases, compass, fuseKw, background, naiveTimes: hours, surplus, loads });
const current = rows.find((row) => row.option.group === audit.currentGroup && row.option.indexEnergy === undefined) ?? rows[0];
const plan = current.plan;
const objective = marginalPricesFor(current.option, terms, timeline, { index: prices.values, compass });
const trade = planYearTradeoff({ answers, prices, carbon, timeline, fuseKw, objective, background, naiveTimes: hours, surplus, loads });
const totalCycles = plan.loads.reduce((sum, load) => sum + load.cycles, 0);

console.log(`Plan na rok ${localDateKey(timeline.startUtc).slice(0, 4)}, ceny PSE co kwadrans, ${plan.days} dni.`);
console.log(describeAnswers(answers));
console.log(
  `Elastyczne: ${plan.loads.map((load) => `${load.cycles} × ${load.id === 'ev' ? 'auto' : load.id === 'washing' ? 'pralka' : 'zmywarka'}`).join(', ')} — ` +
    `${whole(plan.flexibleKwh)} kWh z ${whole(audit.annualKwh)} kWh roku.`,
);
if (audit.measuredYear !== null) {
  // The counts come from the meter, not from the questionnaire's budgets: a
  // household that washes twice as often moves twice the energy.
  const answersKwh = Math.round(flexibleLoads(answers).reduce((sum, load) => sum + load.kwh, 0));
  console.log(
    `Cykle z licznika: ${whole(plan.flexibleKwh)} kWh` +
      (Math.abs(answersKwh - Math.round(plan.flexibleKwh)) < 5 ? ', tyle samo co z odpowiedzi.' : `, a z odpowiedzi byłoby ${whole(answersKwh)} kWh.`),
  );
}
console.log(
  `Przyłącze ${kw(plan.fuseKw)} kW ` +
    (fuseKw === null ? `(z odpowiedzi: ${answers.car !== 'none' ? 'auto wymaga 11 kW' : answers.building === 'house' ? 'dom, 3×16 A' : 'mieszkanie, 1×25 A'})` : '(z --fuse)') +
    '.',
);
if (targetKwh !== null) console.log('Uwaga: --kwh skaluje rachunek w audycie, ale plan liczy cykle z odpowiedzi.');
const names = { washing: 'pralka', dishwasher: 'zmywarka', ev: 'auto' };
const usual = Object.entries(hours ?? {})
  .map(([id, at]) => `${names[id] ?? id} zwykle o ${at}`)
  .join(', ');
console.log(
  audit.measuredYear === null
    ? 'Tło domu: model z odpowiedzi — bez pralki, zmywarki i auta.'
    : usual === ''
      ? 'Tło domu: Twój licznik bez zmian — bez pralki, zmywarki i auta nie ma czego odejmować.'
      : `Tło domu: Twój licznik bez cykli, które plan przenosi — ${usual}, nigdy poniżej najcichszego kwadransa doby.`,
);

const violations = (arm) =>
  `${whole(arm.kwh)} kWh, szczyt ${kw(arm.peakKw)} kW, ` +
  (arm.capacityViolations === 0 ? 'bez przekroczenia przyłącza' : `${arm.capacityViolations} kwadransów ponad przyłączem`) +
  (arm.deadlineViolations === 0 ? ', wszystkie cykle w oknie' : `, ${arm.deadlineViolations} cykli po terminie`);

console.log(`\nBez planu: ${violations(plan.naive)}.`);
console.log(`Z planem:  ${violations(plan.planned)}.`);
if (plan.planned.roofKwh >= 0.5) {
  console.log(
    `Dach: produkcja z paneli pokrywa ${whole(plan.planned.roofKwh)} z ${whole(plan.planned.kwh)} kWh cykli ` +
      'w godzinach planu — tych kilowatogodzin nie kupujesz.',
  );
}
if (plan.infeasibleDays > 0) console.log(`Dni bez wykonalnego planu: ${plan.infeasibleDays}.`);

// The second objective: the same cycles, counted in grams of the day's mix. The
// carbon arm is the one that carries the year, and its baseline is the same
// household the money above is measured against — the model's evening, or the
// hours a meter shows.
const carbonPlan = trade.cheapest;
if (carbonPlan.naive.carbonKg !== null) {
  const savedKg = carbonPlan.naive.carbonKg - carbonPlan.planned.carbonKg;
  const share = carbonPlan.naive.carbonKg > 0 ? (savedKg / carbonPlan.naive.carbonKg) * 100 : 0;
  const baseline = usual === '' ? 'wieczorem' : 'o zwykłych godzinach';
  console.log(
    `Emisja cykli (szacunek z miksu wytwórczego): ${kg(carbonPlan.naive.carbonKg)} ${baseline}, ` +
      `${kg(carbonPlan.planned.carbonKg)} z planem — ${kg(savedKg)} mniej, ${whole(share)}%.`,
  );
}

console.log('\nRachunek za same elastyczne obciążenia, brutto (z VAT i akcyzą), każda taryfa z własnym planem:');
console.log(`${'Taryfa'.padEnd(34)}${'Bez planu'.padStart(11)}${'Z planem'.padStart(11)}${'Różnica'.padStart(11)}`);
for (const row of [...rows].sort((a, b) => a.planned - b.planned)) {
  const name = `${tariffName(row.option)}${row.option.indexEnergy === undefined ? '' : ''}`;
  const saving = Math.abs(row.saving) < 0.005 ? 0 : row.saving;
  console.log(name.padEnd(38) + pln(row.naive).padStart(11) + pln(row.planned).padStart(11) + pln(saving).padStart(11));
}

const dynamic = rows.find(
  (row) => row.option.indexEnergy !== undefined && row.option.networkGroup === audit.currentGroup,
);

// The whole bill, not just the flexible part: the audit prices the household at
// unchanged habits, and the plan's saving on the same tariff is exactly what
// that bill falls by, because the rest of the house does not move. `--kwh`
// scales the audit's bill and not the plan's cycles, so the two would describe
// different households and the ranking is left out rather than approximated.
const bills =
  targetKwh === null ? Object.fromEntries(audit.rows.map((row) => [row.option.id, row.bill.gross])) : null;
const afterPlan = bills === null ? null : afterPlanFor({ rows, bills });

if (afterPlan === null) {
  console.log('\nRachunek po planie pomijam: --kwh skaluje rachunek, a plan liczy cykle z odpowiedzi.');
} else {
  console.log('\nCały rachunek gospodarstwa po planie (audyt minus oszczędność na tej taryfie):');
  for (const row of afterPlan) {
    console.log(`${tariffName(row.option).padEnd(34)}${pln(row.before).padStart(11)} → ${pln(row.after).padStart(11)}`);
  }
  console.log(`\n${describeAfterPlan({ afterPlan, current: current.option })}`);
}

if (trade.savedKg > 0.005) {
  console.log(
    `\nSuwak złoty/CO₂: przy ${pln(trade.carbonPrice)} zł/kg plan idzie za emisją. To ${kg(trade.savedKg)} mniej ` +
      `niż plan najtańszy i ${pln(trade.extraCost)} zł więcej w cenie energii, a ${trade.cyclesMoved} z ${totalCycles} cykli wypada w innych kwadransach. ` +
      'Różnica jest mała, bo tanie godziny są zwykle też czyste.',
  );
}

if (dynamic !== undefined && audit.dynamic !== null) {
  const premium = audit.dynamic.bill.gross - audit.current.bill.gross;
  const covered = premium > 0 ? (dynamic.saving / premium) * 100 : 0;
  console.log(
    `\nUmowa dynamiczna kosztuje ${pln(premium)} zł więcej niż ${audit.currentGroup} przy niezmienionych nawykach. ` +
      `Plan jest na niej wart ${pln(dynamic.saving)} zł, czyli ${covered.toFixed(0).replace('.', ',')}% tej różnicy.`,
  );
  const after = premium - dynamic.saving;
  console.log(
    after > 0
      ? `Po przesunięciu umowa dynamiczna jest więc wciąż o ${pln(after)} zł droższa od ${audit.currentGroup}: ` +
          'samo pranie i zmywarka nie płacą za tę umowę w tym gospodarstwie.'
      : `Po przesunięciu umowa dynamiczna jest o ${pln(-after)} zł tańsza od ${audit.currentGroup}.`,
  );
}

// The compass row, twice: the plan that follows the classes PSE published, and
// the plan that only follows the exchange. The difference is what the compass is
// worth to a household that plans for it.
const g14 = rows.find((row) => row.option.zoneSource === 'compass');
if (g14 !== undefined) {
  const gain = g14.saving - g14.savingOnExchange;
  console.log(
    `\nNa sieci G14dynamic (kompas PSE) plan ułożony pod jej klasy jest wart ${pln(g14.saving)} zł, ` +
      `o ${pln(gain)} zł więcej niż plan ułożony pod samą cenę giełdową (${pln(g14.savingOnExchange)} zł). ` +
      (gain > 0.005
        ? 'Kompas przenosi część kosztu sieci z godziny na godzinę, więc plan, który go czyta, unika klas S3 i S4.'
        : 'W tym gospodarstwie kompas nie zmienia planu: cena giełdowa już wypycha cykle z godzin S3.'),
  );
}

// Where the cycles land, as hours of the day: the evidence that the plan moves
// load rather than renaming it.
const hourOf = (index) => {
  const dayStart = Math.floor(index / 96) * 96;
  return Math.min(23, Math.floor(((index - dayStart) * 15) / 60));
};
const hist = (arm) => {
  const hours = new Array(24).fill(0);
  for (let i = 0; i < arm.kwhPerSlot.length; i++) if (arm.kwhPerSlot[i] > 0) hours[hourOf(i)] += arm.kwhPerSlot[i];
  return hours;
};
const naiveHours = hist(plan.naive);
const plannedHours = hist(plan.planned);
console.log('\nKiedy płynie prąd z elastycznych obciążeń (kWh w roku, według godziny):');
console.log('godz.  ' + Array.from({ length: 24 }, (_, hour) => String(hour).padStart(5)).join(''));
console.log('bez    ' + naiveHours.map((value) => whole(value).padStart(5)).join(''));
console.log('plan   ' + plannedHours.map((value) => whole(value).padStart(5)).join(''));
