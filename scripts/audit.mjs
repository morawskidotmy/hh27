#!/usr/bin/env node
/**
 * What one household pays in a year under every tariff we bundle.
 *
 * This is the audit engine with the smallest possible input: the eight answers
 * from the questionnaire, turned into a year of quarter-hours by
 * `src/lib/profile.js`, and then billed under every tariff in
 * `src/data/tariffs.json`. It prints the same ranking, headline and fairness
 * view the report screen shows, so a number can be checked from a terminal
 * before a screen is trusted with it, and so the numbers in `PLAN.md` and
 * `docs/research/DATA.md` §4 stay reproducible.
 *
 *   node scripts/audit.mjs
 *   node scripts/audit.mjs --people 4 --building house --heating heatPump --hot-water heatPump --car ev --pv 6
 *   node scripts/audit.mjs --kwh 6000            # the same shape, scaled to 6 000 kWh
 *   node scripts/audit.mjs --phases three        # a three-phase installation
 *   node scripts/audit.mjs --operator pge        # the other distribution operator
 *
 * Every figure is "at unchanged consumption": the household keeps the habits
 * the profile describes, so a zone tariff is only cheaper if those habits
 * happen to fall in its cheap hours. Moving the load is the next step, not this
 * one, and the report screen says so.
 */

import { readFile } from 'node:fs/promises';

import { FAIRNESS_PANEL, auditFor, fairnessFor, tariffName } from '../src/lib/audit.js';
import { parseCarbonCsv } from '../src/lib/carbon.js';
import { DEFAULT_ANSWERS, describeAnswers, normalizeAnswers, profileFor, profileYear } from '../src/lib/profile.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { billFor, dynamicOptionFor, resolveTariffs } from '../src/lib/tariff.js';
import { localDateKey } from '../src/lib/warsaw.js';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};

const phases = flag('phases', 'single');
if (phases !== 'single' && phases !== 'three') {
  console.error('--phases needs "single" or "three"');
  process.exit(1);
}
const phaseKey = phases === 'three' ? 'threePhase' : 'singlePhase';

const appliances = flag('appliances', null);
const answers = normalizeAnswers({
  people: Number(flag('people', DEFAULT_ANSWERS.people)),
  building: flag('building', DEFAULT_ANSWERS.building),
  heating: flag('heating', DEFAULT_ANSWERS.heating),
  hotWater: flag('hot-water', DEFAULT_ANSWERS.hotWater),
  cooking: flag('cooking', DEFAULT_ANSWERS.cooking),
  appliances: appliances === null ? DEFAULT_ANSWERS.appliances : appliances.split(',').map((id) => id.trim()).filter(Boolean),
  car: flag('car', DEFAULT_ANSWERS.car),
  pvKwp: Number(flag('pv', DEFAULT_ANSWERS.pvKwp)),
});

/** The operator whose tariffs are the household's real choice; the default is TAURON. */
const operator = flag('operator', 'tauron');

const scale = flag('kwh', null);
const targetKwh = scale === null ? null : Number(scale);
if (targetKwh !== null && (!Number.isFinite(targetKwh) || targetKwh <= 0)) {
  console.error('--kwh needs a positive number');
  process.exit(1);
}

/** Polish number with two decimals and a normal space as the separator. */
const plnFormat = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
const pln = (value) => plnFormat.format(value).replace(/\u00a0/g, ' ');
const cell = (value, width) => pln(value).padStart(width);
const whole = (value) => new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0, useGrouping: 'always' }).format(value).replace(/\u00a0/g, ' ');

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
if (data.operators[operator] === undefined) {
  console.error(`--operator needs one of: ${Object.keys(data.operators).join(', ')}`);
  process.exit(1);
}

const carbon = parseCarbonCsv(await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'));
const priceYear = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const { options, terms } = resolveTariffs(data);

const timeline = profileYear();
const audit = auditFor({ answers, data, carbon, priceYear, operatorId: operator, phases: phaseKey, targetKwh });
const fairness = fairnessFor({ data, priceYear, operatorId: operator, phases: phaseKey });
const profile = profileFor(answers, timeline);

const months = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];

console.log(`Taryfy ${data.validFrom.slice(0, 4)}, grupy G, instalacja ${phases === 'three' ? 'trójfazowa' : 'jednofazowa'}.`);
console.log(describeAnswers(answers));

const deviation = audit.annualKwh / profile.referenceKwh - 1;
console.log(
  `Zużycie: ${whole(audit.annualKwh)} kWh z licznika` +
    (profile.pvUsedKwh > 0 ? ` (${whole(profile.consumptionKwh)} kWh zużycia, ${whole(profile.pvUsedKwh)} kWh z paneli)` : '') +
    (targetKwh !== null ? ' — profil przeskalowany' : '') +
    `. Typowo dla tej wielkości domu: ${whole(profile.referenceKwh)} kWh (${deviation >= 0 ? '+' : '−'}${Math.abs(deviation * 100).toFixed(0)}%).`,
);
console.log(
  `Szczyt doby o ${String(profile.peakHour).padStart(2, '0')}:00; zima/lato ${profile.winterSummerRatio.toFixed(1)}×. ` +
    `Profil: ${whole(timeline.slots)} kwadransów roku ${localDateKey(timeline.startUtc).slice(0, 4)}.`,
);
console.log('Wszystko brutto, z VAT i akcyzą, przy niezmienionym zużyciu. Kolejność: od najtańszej taryfy.\n');

// The table lists both operators and, for the household's own one, the dynamic
// contract: one is a choice, the other is context, and the two lines under it
// say which is which.
const dynamic = dynamicOptionFor(data, { operatorId: operator, group: audit.currentGroup });
const rows = [...options, ...(dynamic === null ? [] : [dynamic])]
  .map((option) => ({
    option,
    bill: billFor(audit.kwhPerSlot, timeline, option, terms, {
      phases: phaseKey,
      ...(option.indexEnergy === undefined ? {} : { index: priceYear.values }),
    }),
  }))
  .sort((a, b) => a.bill.gross - b.bill.gross);

const header = ['Taryfa', 'Energia', 'Sieć', 'Opłaty', 'Stałe', 'Brutto', 'Strefy / indeks'];
console.log(
  `${header[0].padEnd(34)}${header[1].padStart(9)}${header[2].padStart(9)}${header[3].padStart(8)}` +
    `${header[4].padStart(9)}${header[5].padStart(11)}  ${header[6]}`,
);

for (const { option, bill } of rows) {
  const name = `${option.sellerName.split(' ')[0]} ${tariffName(option)}`;
  const detail =
    option.indexEnergy === undefined
      ? Object.entries(bill.kwhByZone)
          .map(([zone, kwh]) => `${zone} ${Math.round((kwh / bill.kwh) * 100)}%`)
          .join(', ')
      : `indeks ${whole((bill.indexCost / bill.kwh) * 1000)} zł/MWh`;
  const fixed = (bill.standing + bill.capacity + bill.subscription) * (1 + terms.vat);
  console.log(
    name.padEnd(34) +
      cell(bill.energy * (1 + terms.vat), 9) +
      cell(bill.distribution * (1 + terms.vat), 9) +
      cell((bill.levies + bill.excise) * (1 + terms.vat), 8) +
      cell(fixed, 9) +
      cell(bill.gross, 11) +
      `  ${detail}`,
  );
}

const cheapest = rows[0];
const dearest = rows[rows.length - 1];
console.log(`\n${audit.headline}`);
console.log(audit.subline);
console.log(
  `Wszystkie taryfy: najtaniej ${cheapest.option.sellerName} ${tariffName(cheapest.option)} — ${pln(cheapest.bill.gross)} zł/rok, ` +
    `najdrożej ${dearest.option.sellerName} ${tariffName(dearest.option)} — ${pln(dearest.bill.gross)} zł. ` +
    `Różnica ${pln(dearest.bill.gross - cheapest.bill.gross)} zł, ale operatora nie da się wybrać.`,
);

if (audit.dynamic !== null) {
  const d = audit.dynamic;
  const row = audit.rows.find((entry) => entry.option.indexEnergy !== undefined);
  console.log(
    `\nUmowa z ceną dynamiczną (${d.indexLabel} + ${pln(d.markupPlnPerKwh * 100)} gr/kWh netto, sieć ${d.option.networkGroup}): ` +
      `${pln(d.bill.gross)} zł, czyli ${row.delta >= 0 ? '+' : '−'}${pln(Math.abs(row.delta))} zł wobec ${audit.currentGroup}, przy niezmienionych nawykach.`,
  );
  console.log(
    `  Twoje kWh kupiłbyś na giełdzie po ${whole(d.averageIndexPlnPerMwh)} zł/MWh, rok 2025 średnio po ${whole(d.yearAveragePlnPerMwh)} zł/MWh; ` +
      `${whole(d.kwhAtNegativePrice)} kWh (${((d.kwhAtNegativePrice / d.bill.kwh) * 100).toFixed(1).replace('.', ',')}%) przy cenie ujemnej. ` +
      `Rozliczenie godzinowe zamiast kwadransowego: ${pln(Math.abs(d.resolutionDiff) < 0.005 ? 0 : d.resolutionDiff)} zł.`,
  );
}

// Who a tariff would hurt: the report screen shows the same panel.
console.log(`\nKomu taryfa szkodzi (panel ${fairness.panelSize} gospodarstw, przy niezmienionym zużyciu):`);
for (const row of fairness.rows) {
  const name = tariffName(row.option);
  const verdict =
    row.worse === 0
      ? `nikomu nie szkodzi, ${row.better} z ${fairness.panelSize} płaci mniej`
      : `${row.better} z ${fairness.panelSize} płaci mniej, ${row.worse} więcej: ` +
        row.hurts.map((hurt) => `${hurt.name} +${pln(hurt.extra)} zł`).join(', ');
  console.log(`  ${name.padEnd(32)}${verdict}`);
}

if (audit.co2 !== null) {
  console.log(
    `\nCO₂: ${whole(audit.co2.kg)} kg w roku, ${whole(audit.co2.gPerKwh)} g CO₂eq/kWh — szacunek: ` +
      'średnia krajowego miksu w każdym kwadransie, nie emisja krańcowa.',
  );
}

// The check a reader can make by hand: a one-zone tariff has no shape in it, so
// any 1 800 kWh year gives the same bill whichever profile produced it.
// `docs/research/DATA.md` §4 lists the published annual bills to compare with.
const check = profileFor({ ...answers, pvKwp: 0, car: 'none', heating: 'district', hotWater: 'district' }, timeline);
const checkFactor = 1800 / check.consumptionKwh;
const checkSlots = check.kwhPerSlot.map((value) => value * checkFactor);
console.log('\nKontrola: 1 800 kWh, bez abonamentu (publikowane w docs/research/DATA.md §4)');
for (const entry of options.filter((candidate) => candidate.group === 'G11')) {
  for (const [key, label] of [
    ['singlePhase', '1-faz'],
    ['threePhase', '3-faz'],
  ]) {
    const bill = billFor(checkSlots, timeline, entry, terms, { phases: key });
    const figure = bill.gross - bill.subscription * (1 + terms.vat);
    console.log(`  ${entry.sellerName.padEnd(16)} ${entry.group}  ${label}  ${pln(figure).padStart(9)} zł`);
  }
}

// The monthly shape, because a winter-heavy household is the one a two-zone
// tariff rewards differently from a flat of four.
console.log('\nZużycie w miesiącach (kWh, z licznika):');
const monthly = profile.byMonth.map((value) => value * (audit.annualKwh / profile.annualKwh));
console.log(months.map((month, i) => `${month.slice(0, 3)} ${whole(monthly[i])}`).join('  '));
