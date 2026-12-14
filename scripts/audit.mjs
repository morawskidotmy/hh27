#!/usr/bin/env node
/**
 * What one household pays in a year under every tariff we bundle.
 *
 * This is the audit engine with the smallest possible input: a stated household
 * shape rather than a questionnaire (that arrives in phase 2 of `PLAN.md`). It
 * exists so the numbers in `src/data/tariffs.json` and `src/lib/tariff.js` can
 * be looked at and checked against the published annual bills in
 * `docs/research/DATA.md`, before a screen is built on top of them.
 *
 *   node scripts/audit.mjs                 # 2 000 kWh, single-phase
 *   node scripts/audit.mjs --kwh 6000      # the house with a heat pump
 *   node scripts/audit.mjs --phases three  # three-phase installation
 *
 * The shape is two 24-hour weight tables, one for a working day and one for a
 * weekend: the evening peak and the overnight trough of a family of four with
 * no heat pump. The weights are a stated assumption, not a measurement.
 */

import { readFile } from 'node:fs/promises';

import { billFor, resolveTariffs } from '../src/lib/tariff.js';
import { isNonWorkingDay } from '../src/lib/holidays.js';
import { localClock, localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

const STEP_MINUTES = 15;
const MINUTE = 60_000;

/** The year whose weekdays and holidays the profile is shaped on. */
const PROFILE_YEAR = 2025;

/** Relative load by local hour, working day. */
const WORKDAY = [
  0.45, 0.35, 0.32, 0.32, 0.38, 0.55, 0.95, 1.3, 1.05, 0.85, 0.8, 0.85, 0.95, 0.9, 0.85, 0.9,
  1.05, 1.35, 1.6, 1.75, 1.65, 1.4, 1.0, 0.65,
];

/** Relative load by local hour, Saturday, Sunday or a statutory holiday. */
const WEEKEND = [
  0.5, 0.4, 0.35, 0.33, 0.36, 0.45, 0.65, 0.85, 1.05, 1.2, 1.3, 1.35, 1.4, 1.35, 1.25, 1.15,
  1.15, 1.25, 1.45, 1.6, 1.55, 1.35, 1.0, 0.7,
];

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};

const annualKwh = Number(flag('kwh', '2000'));
const phases = flag('phases', 'single');
if (!Number.isFinite(annualKwh) || annualKwh <= 0) {
  console.error('--kwh needs a positive number');
  process.exit(1);
}
if (phases !== 'single' && phases !== 'three') {
  console.error('--phases needs "single" or "three"');
  process.exit(1);
}
const phaseKey = phases === 'three' ? 'threePhase' : 'singlePhase';

/** The bundled profile year, quarter-hour by quarter-hour. */
const slots = 365 * 96;
const timeline = { startUtc: utcFromLocal(`${PROFILE_YEAR}-01-01`), stepMinutes: STEP_MINUTES };

/**
 * A year of consumption with the stated shape, scaled to `totalKwh`.
 * @param {number} totalKwh
 * @returns {number[]}
 */
function shapeProfile(totalKwh) {
  const kwh = new Array(slots);
  let weightSum = 0;

  for (let i = 0; i < slots; i++) {
    const instant = timeline.startUtc + i * STEP_MINUTES * MINUTE;
    const hour = Number(localClock(instant).slice(0, 2));
    const weight = isNonWorkingDay(localDateKey(instant)) ? WEEKEND[hour] : WORKDAY[hour];
    kwh[i] = weight;
    weightSum += weight;
  }

  const scale = totalKwh / weightSum;
  return kwh.map((weight) => weight * scale);
}

/** Polish number with two decimals and a normal space as the separator. */
const plnFormat = new Intl.NumberFormat('pl-PL', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const pln = (value) => plnFormat.format(value).replace(/\u00a0/g, ' ');
const cell = (value, width) => pln(value).padStart(width);

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const { options, terms } = resolveTariffs(data);

const profile = shapeProfile(annualKwh);
const rows = options
  .map((option) => ({ option, bill: billFor(profile, timeline, option, terms, { phases: phaseKey }) }))
  .sort((a, b) => a.bill.gross - b.bill.gross);

const cheapest = rows[0];
const dearest = rows[rows.length - 1];

console.log(
  `Taryfy ${data.validFrom.slice(0, 4)}, grupy G, instalacja ${phases === 'three' ? 'trójfazowa' : 'jednofazowa'}.`,
);
console.log(
  `Profil: ${annualKwh} kWh w ${PROFILE_YEAR}, kształt wieczorny (stały założony, nie pomiar).`,
);
console.log('Wszystko brutto, z VAT i akcyzą. Kolejność: od najtańszej taryfy.\n');

const header = ['Taryfa', 'Energia', 'Sieć', 'Opłaty', 'Stałe', 'Brutto', 'kWh w strefach'];
console.log(
  `${header[0].padEnd(22)}${header[1].padStart(9)}${header[2].padStart(9)}${header[3].padStart(8)}` +
    `${header[4].padStart(9)}${header[5].padStart(11)}  ${header[6]}`,
);

for (const { option, bill } of rows) {
  const name = `${option.sellerName.split(' ')[0]} ${option.group}${option.groupName ? ` ${option.groupName}` : ''}`;
  const zones = Object.entries(bill.kwhByZone)
    .map(([zone, kwh]) => `${zone} ${Math.round((kwh / bill.kwh) * 100)}%`)
    .join(', ');
  const fixed = (bill.standing + bill.capacity + bill.subscription) * (1 + terms.vat);
  console.log(
    name.padEnd(22) +
      cell(bill.energy * (1 + terms.vat), 9) +
      cell(bill.distribution * (1 + terms.vat), 9) +
      cell((bill.levies + bill.excise) * (1 + terms.vat), 8) +
      cell(fixed, 9) +
      cell(bill.gross, 11) +
      `  ${zones}`,
  );
}

const gap = dearest.bill.gross - cheapest.bill.gross;
console.log(
  `\nNajtaniej: ${cheapest.option.sellerName} ${cheapest.option.group} — ${pln(cheapest.bill.gross)} zł/rok. ` +
    `Najdrożej: ${dearest.option.sellerName} ${dearest.option.group} — ${pln(dearest.bill.gross)} zł. ` +
    `Różnica ${pln(gap)} zł przy niezmienionym zużyciu.`,
);

// The check a reader can make by hand: a one-zone tariff has no shape in it, so
// any 1 800 kWh year gives the same bill whichever profile produced it.
// `docs/research/DATA.md` §4 lists the published annual bills to compare with,
// three of which are the four figures below.
const check = shapeProfile(1800);
console.log('\nKontrola: 1 800 kWh, bez abonamentu (publikowane w docs/research/DATA.md §4)');
for (const entry of options.filter((candidate) => candidate.group === 'G11')) {
  for (const [key, label] of [
    ['singlePhase', '1-faz'],
    ['threePhase', '3-faz'],
  ]) {
    const bill = billFor(check, timeline, entry, terms, { phases: key });
    const figure = bill.gross - bill.subscription * (1 + terms.vat);
    console.log(`  ${entry.sellerName.padEnd(16)} ${entry.group}  ${label}  ${pln(figure).padStart(9)} zł`);
  }
}
