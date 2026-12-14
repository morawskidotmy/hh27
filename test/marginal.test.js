import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { auditFor } from '../src/lib/audit.js';
import { parseCompassCsv } from '../src/lib/compass.js';
import { describePlanYear, planYearFor, planYearForOptions } from '../src/lib/plan-year.js';
import { DEFAULT_ANSWERS, profileYear } from '../src/lib/profile.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { billFor, g14OptionFor, marginalPricesFor, resolveTariffs, zonesFor } from '../src/lib/tariff.js';

/**
 * A plan should minimise the bill the household actually pays, and that bill is
 * not the exchange price: a zone tariff charges its own energy price and its own
 * network charge per zone, and G14dynamic charges the class PSE published for the
 * hour. These tests pin the marginal price of each tariff against the numbers in
 * `src/data/tariffs.json` (not against the module that produces it), and pin the
 * claim the whole change rests on — that each row of the plan table is the
 * cheapest that offer can be.
 */

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const compass = parseCompassCsv(await readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'));
const timeline = profileYear();
const { options, terms } = resolveTariffs(data);
const slots = prices.values.length;

const HOUSE_WITH_CAR = { ...DEFAULT_ANSWERS, building: 'house', heating: 'heatPump', hotWater: 'heatPump', car: 'ev' };
const tauron = options.filter((option) => option.operatorName === data.operators.tauron.name);
const g11 = tauron.find((option) => option.group === 'G11');
const g12w = tauron.find((option) => option.group === 'G12w');
const dynamicG11 = options.find((option) => option.id === 'tauron-dynamic-g11') ?? null;
const g14 = g14OptionFor(data, { operatorId: 'tauron' });

/** The levies and excise every kilowatt-hour carries, from the tariff file. */
const perKwh = Object.values(data.leviesPlnPerKwh).reduce((sum, rate) => sum + rate, 0) + data.excisePlnPerKwh;

/** The two arms of one option, billed from the plan the table returns. */
function rowsFor(answers) {
  const { rows } = planYearForOptions({
    answers,
    prices,
    options: [...tauron, dynamicG11, g14].filter((option) => option !== null),
    terms,
    timeline,
    compass,
  });
  return rows;
}

test('the marginal price of a flat group is the same in every quarter-hour', () => {
  const energy = data.sellers.tauron.groups.G11.energyPlnPerKwh.calodobowa;
  const network = data.operators.tauron.groups.G11.distributionPlnPerKwh.calodobowa;
  const expected = (energy + network + perKwh) * 1000;

  const series = marginalPricesFor(g11, terms, timeline, { index: prices.values });
  assert.equal(series.length, slots);
  assert.equal(new Set(series).size, 1, 'G11 has one price for the whole year');
  assert.equal(series[0].toFixed(4), expected.toFixed(4));
  assert.equal(series[0].toFixed(2), '791.90', 'PLAN.md quotes the marginal price of G11');
});

test('a zone tariff prices its own zones, not the exchange', () => {
  const sale = data.sellers.tauron.groups.G12w.energyPlnPerKwh;
  const network = data.operators.tauron.groups.G12w.distributionPlnPerKwh;
  const peak = (sale.szczytowa + network.szczytowa + perKwh) * 1000;
  const offPeak = (sale.pozaszczytowa + network.pozaszczytowa + perKwh) * 1000;

  const series = marginalPricesFor(g12w, terms, timeline, { index: prices.values });
  assert.deepEqual([...new Set(series)].sort((a, b) => a - b).map((value) => value.toFixed(2)), [
    offPeak.toFixed(2),
    peak.toFixed(2),
  ]);
  assert.equal(peak.toFixed(2), '1000.30');
  assert.equal(offPeak.toFixed(2), '512.70');

  // The zones are the operator's clock, and the weekend is what makes them
  // interesting: 2025-01-03 was a Friday and 2025-01-04 a Saturday.
  const zones = zonesFor(g12w, timeline, slots);
  const noon = 12 * 4;
  assert.equal(zones[2 * 96 + noon], 'szczytowa', 'a Friday noon is the peak');
  assert.equal(zones[3 * 96 + noon], 'pozaszczytowa', 'a Saturday noon is off-peak');
  assert.equal(zones[4 * 96 + noon], 'pozaszczytowa', 'and so is a Sunday noon');
});

test('a dynamic contract adds its markup and the class of the hour to the exchange', () => {
  const markup = data.sellers.tauron.dynamic.markupPlnPerKwh * 1000;
  const series = marginalPricesFor(g14, terms, timeline, { index: prices.values, compass });
  const classes = zonesFor(g14, timeline, slots, compass);
  const rates = data.operators.tauron.groups.G14dynamic.distributionPlnPerKwh;

  // Two slots, checked from the three numbers that make them up.
  for (const slot of [0, 1_000, 20_000]) {
    const expected = prices.values[slot] + markup + rates[classes[slot]] * 1000 + perKwh * 1000;
    assert.equal(series[slot].toFixed(6), expected.toFixed(6), `slot ${slot} is class ${classes[slot]}`);
  }
  // The class really does move the price: S3 costs four times S1's network rate.
  assert.ok(rates.S3 / rates.S1 > 17, 'S3 should dwarf S1 on the network side');
});

test('a tariff that charges one price all year keeps the exchange-priced plan', () => {
  const rows = rowsFor(DEFAULT_ANSWERS);
  const row = rows.find((candidate) => candidate.option.id === g11.id);
  const exchange = planYearFor({ answers: DEFAULT_ANSWERS, prices, timeline });

  assert.equal(row.objective, null, 'a flat objective is no objective');
  assert.deepEqual(
    row.plan.planned.placements.map((placement) => [placement.day, placement.id, placement.startSlot]),
    exchange.planned.placements.map((placement) => [placement.day, placement.id, placement.startSlot]),
  );
  assert.equal(row.savingOnExchange.toFixed(2), row.saving.toFixed(2));
});

test('every tariff is planned on its own price, and no row can beat its own plan', () => {
  for (const answers of [DEFAULT_ANSWERS, HOUSE_WITH_CAR]) {
    const rows = rowsFor(answers);
    const exchange = planYearFor({ answers, prices, timeline });

    for (const row of rows) {
      const zones = zonesFor(row.option, timeline, slots, compass);
      const settings = { zones, ...(row.option.indexEnergy === undefined ? {} : { index: prices.values }) };
      const onExchange = billFor(exchange.planned.kwhPerSlot, timeline, row.option, terms, settings).gross;
      const own = billFor(row.plan.planned.kwhPerSlot, timeline, row.option, terms, settings).gross;

      assert.ok(own <= onExchange + 1e-6, `${row.option.id}: own plan ${own} against ${onExchange}`);
      assert.equal(own.toFixed(2), row.planned.toFixed(2), `${row.option.id}: the row bills the plan it solved`);
      assert.equal(row.naive.toFixed(2), billFor(row.plan.naive.kwhPerSlot, timeline, row.option, terms, settings).gross.toFixed(2));
    }
  }
});

test('a G12w plan is worth three times what the exchange-priced plan is worth on it', () => {
  const rows = rowsFor(DEFAULT_ANSWERS);
  const row = rows.find((candidate) => candidate.option.id === g12w.id);

  assert.equal(row.saving.toFixed(2), '156.65', 'PLAN.md quotes this figure');
  assert.equal(row.savingOnExchange.toFixed(2), '57.08', 'the number this iteration replaced');
  assert.ok(row.saving > row.savingOnExchange * 2.5);

  // Why: the exchange-priced plan runs the cycles at noon, which G12w charges at
  // its peak rate. The plan that reads the tariff leaves the peak zone.
  const zones = zonesFor(g12w, timeline, slots);
  const inZone = (kwhPerSlot) => {
    const totals = {};
    for (let i = 0; i < slots; i++) totals[zones[i]] = (totals[zones[i]] ?? 0) + kwhPerSlot[i];
    return totals;
  };
  const exchange = planYearFor({ answers: DEFAULT_ANSWERS, prices, timeline });
  const own = inZone(row.plan.planned.kwhPerSlot);
  const other = inZone(exchange.planned.kwhPerSlot);
  assert.ok(own.szczytowa < other.szczytowa, `${own.szczytowa} kWh on the peak against ${other.szczytowa}`);
});

test('the compass row is planned on the compass, and the classes barely move it', () => {
  const rows = rowsFor(DEFAULT_ANSWERS);
  const row = rows.find((candidate) => candidate.option.zoneSource === 'compass');
  assert.ok(row, 'TAURON has a G14dynamic row');

  // The plan that reads the classes is worth a little more than the plan that only
  // reads the exchange, and it leaves the S3 hours entirely.
  assert.equal(row.saving.toFixed(2), '260.93');
  assert.equal(row.savingOnExchange.toFixed(2), '258.43');
  assert.ok(row.saving > row.savingOnExchange, 'following the compass cannot be worth less than ignoring it');

  const classes = zonesFor(g14, timeline, slots, compass);
  const kwhIn = (kwhPerSlot, wanted) => {
    let kwh = 0;
    for (let i = 0; i < slots; i++) if (classes[i] === wanted) kwh += kwhPerSlot[i];
    return kwh;
  };
  assert.equal(kwhIn(row.plan.planned.kwhPerSlot, 'S3').toFixed(6), '0.000000');
});

test('a plan objective of the wrong length is refused rather than ignored', () => {
  assert.throws(
    () => planYearFor({ answers: DEFAULT_ANSWERS, prices, timeline, objective: new Array(96).fill(500) }),
    /96 objective values for 35040 prices/,
  );
});

test('the card says what each offer\'s own plan is worth, in one sentence', () => {
  const audit = auditFor({
    answers: DEFAULT_ANSWERS,
    data,
    priceYear: prices,
    compass,
    operatorId: 'tauron',
    currentGroup: 'G11',
    timeline,
  });
  const { rows } = planYearForOptions({
    answers: DEFAULT_ANSWERS,
    prices,
    options: audit.rows.map((row) => row.option),
    terms,
    timeline,
    compass,
  });
  const current = rows.find((row) => row.option.id === audit.rows.find((row) => row.isCurrent).option.id);
  const premium = audit.dynamic.bill.gross - audit.current.bill.gross;

  const text = describePlanYear({ plan: current.plan, rows, current, premium });
  assert.match(text, /380 kWh w 244 praniach i 160 cyklach zmywarki/);
  assert.match(text, /Na umowie dynamicznej jest wart 205,07\szł, czyli 71% z 288,20\szł/);
  assert.match(text, /po planie zostaje jeszcze 83,13\szł różnicy/);
  assert.match(text, /Każda taryfa ma własny plan: na sieci G14dynamic 260,93\szł \(o 2,51\szł więcej niż plan ułożony pod cenę giełdową\), na G12w 156,65\szł \(o 99,57\szł więcej/);
  assert.match(text, /a na G11 nic — jedna strefa to jedna cena/);
});

test('a household already on a zone tariff reads what its own plan gains', () => {
  const audit = auditFor({
    answers: DEFAULT_ANSWERS,
    data,
    priceYear: prices,
    compass,
    operatorId: 'tauron',
    currentGroup: 'G12w',
    timeline,
  });
  const { rows } = planYearForOptions({
    answers: DEFAULT_ANSWERS,
    prices,
    options: audit.rows.map((row) => row.option),
    terms,
    timeline,
    compass,
  });
  const current = rows.find((row) => row.option.id === audit.rows.find((row) => row.isCurrent).option.id);
  const text = describePlanYear({
    plan: current.plan,
    rows,
    current,
    premium: audit.dynamic.bill.gross - audit.current.bill.gross,
  });

  // On G12w the plan pays for the dynamic contract instead of falling short of
  // it, and the sentence says so rather than printing a negative gap.
  assert.match(text, /po planie umowa dynamiczna jest o [\d,]+\szł tańsza/);
  assert.doesNotMatch(text, /a na G11 nic/, 'the household is not on G11');
  assert.doesNotMatch(text, /kosztuje -/, 'a plan cannot cost a negative amount');
});

test('the card names the meter when the baseline is the household\'s own week', () => {
  const rows = rowsFor(DEFAULT_ANSWERS);
  const current = rows.find((row) => row.option.id === g11.id);
  const trade = {
    cheapest: { naive: { carbonKg: 272 }, planned: { carbonKg: 204 } },
    savedKg: 6.33,
    extraCost: 4.92,
  };

  const metered = describePlanYear({
    plan: current.plan,
    rows,
    current,
    premium: 288.2,
    trade,
    metered: true,
    naiveHours: { washing: '07:00', dishwasher: '20:00' },
  });
  assert.match(metered, /Bez planu kładę cykle tam, gdzie pokazuje je Twój licznik: pralka o 07:00, zmywarka o 20:00\./);
  assert.match(metered, /spada z 272 kg o zwykłych godzinach do 204 kg/);
  assert.doesNotMatch(metered, /wieczorem/, 'a metered household does not necessarily run its wash in the evening');

  const model = describePlanYear({ plan: current.plan, rows, current, premium: 288.2, trade });
  assert.match(model, /spada z 272 kg wieczorem do 204 kg/);
  assert.doesNotMatch(model, /Twój licznik/);
});

test('the carbon sentence never prices a plan below zero', () => {
  const rows = rowsFor(DEFAULT_ANSWERS);
  const current = rows.find((row) => row.option.id === g11.id);
  const stub = (extraCost) => ({
    cheapest: { naive: { carbonKg: 272 }, planned: { carbonKg: 204 } },
    savedKg: 6.33,
    extraCost,
  });

  assert.match(describePlanYear({ plan: current.plan, rows, current, premium: 288.2, trade: stub(4.92) }), /i kosztuje 4,92\szł/);
  assert.match(
    describePlanYear({ plan: current.plan, rows, current, premium: 288.2, trade: stub(-0.36) }),
    /i jest o 0,36\szł tańszy w cenie energii/,
  );
  assert.match(
    describePlanYear({ plan: current.plan, rows, current, premium: 288.2, trade: stub(0) }),
    /i nic nie kosztuje w cenie energii/,
  );
});
