import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { auditFor, fairnessFor } from '../src/lib/audit.js';
import { tariffName } from '../src/lib/tariff.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from '../src/lib/profile.js';
import { hourlyAveraged } from '../src/lib/prices.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { billFor, dynamicOptionFor, resolveTariffs } from '../src/lib/tariff.js';
import { utcFromLocal } from '../src/lib/warsaw.js';

/**
 * The dynamic contract is the one tariff a household can buy whose price is not
 * printed anywhere: it is an index plus a seller's markup, so the only way to
 * show a number is to replay the index. These tests hold it to four things:
 *
 * - the markup reproduces the seller's own published figure to the grosz, so a
 *   wrong transcription cannot hide inside a plausible bill;
 * - the bill is the index plus the markup, slot by slot, recomputed here from
 *   the CSV rather than from the code under test;
 * - the cennik's minimum price works, and does not touch the bundled year;
 * - the report says how much of the gap is the household's shape rather than the
 *   tariff, and that hourly settlement moves nothing on an hourly profile.
 */

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const priceYear = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const { terms } = resolveTariffs(data);
const YEAR = profileYear();

const audit = auditFor({ answers: DEFAULT_ANSWERS, data, priceYear });
const dynamicRow = audit.rows.find((row) => row.option.indexEnergy !== undefined);

/** The markup the seller publishes, in the unit the invoice uses. */
const published = data.sellers.tauron.dynamic.publishedMarkupGrossPlnPerKwh;

test('the dynamic markup reproduces the seller published figure to the grosz', () => {
  // TAURON publishes one number a household can check: 0,1097 zł/kWh brutto on
  // top of the exchange price. Our chain charges the markup netto and adds
  // excise as its own line, so the two only agree if the transcription is right.
  const { markupPlnPerKwh } = data.sellers.tauron.dynamic;
  const grossOverIndex = (markupPlnPerKwh + terms.excisePlnPerKwh) * (1 + terms.vat);

  assert.equal(Number(grossOverIndex.toFixed(4)), published);
  assert.equal(Number((markupPlnPerKwh * 100).toFixed(2)), 8.42, '8,42 gr/kWh netto ponad akcyzą');
});

test('a dynamic bill is the index plus the markup, slot by slot', () => {
  const option = dynamicOptionFor(data, { operatorId: 'tauron', group: 'G11' });
  const timeline = { startUtc: utcFromLocal('2025-01-01'), stepMinutes: 15 };
  const index = [100, -200, 400, 0];
  const kwhPerSlot = [1, 2, 3, 4];

  const bill = billFor(kwhPerSlot, timeline, option, terms, { index });

  // 1 × 0,1 + 2 × (−0,2) + 3 × 0,4 + 4 × 0 = 0,9 zł of index, then 10 kWh of
  // markup on top of it.
  assert.ok(Math.abs(bill.indexCost - 0.9) < 1e-12, `index cost ${bill.indexCost}`);
  assert.ok(Math.abs(bill.energy - (0.9 + 10 * option.indexEnergy.markupPlnPerKwh)) < 1e-12);
  assert.equal(bill.kwh, 10);
  assert.equal(bill.kwhAtNegativePrice, 2, 'only the negative quarter-hour counts');
  assert.equal(bill.floorExtra, 0);

  // The network side is the group the option is paired with, unchanged.
  assert.ok(Math.abs(bill.distribution - 10 * option.distributionPlnPerKwh.calodobowa) < 1e-12);
  assert.deepEqual(Object.keys(bill.kwhByZone), ['calodobowa']);
});

test('the cennik minimum price lifts a settlement period, and only that period', () => {
  const option = dynamicOptionFor(data, { operatorId: 'tauron', group: 'G11' });
  const timeline = { startUtc: utcFromLocal('2025-01-01'), stepMinutes: 15 };
  const kwhPerSlot = [1, 1, 1, 1];
  const floor = option.indexEnergy.floorPlnPerKwh;

  // A quarter-hour priced at −1 000 zł/MWh leaves the period's average far below
  // the floor, so the cennik bills the floor for the whole kilowatt-hour.
  const negative = billFor(kwhPerSlot, timeline, option, terms, { index: [-1000, -1000, -1000, -1000] });
  assert.ok(negative.floorExtra > 0, 'the floor has to bind');
  assert.ok(Math.abs(negative.energy - 4 * floor) < 1e-12, `energy ${negative.energy} is the floor, not the index`);

  // A month that averages above the floor is untouched, which is every month of
  // the bundled year: the floor is a clause, not a term of the bill.
  const positive = billFor(kwhPerSlot, timeline, option, terms, { index: [100, 100, 100, 100] });
  assert.equal(positive.floorExtra, 0);
  assert.equal(audit.dynamic.floorExtra, 0);
});

test('the dynamic row is the bundled index replayed, not a figure of its own', () => {
  assert.ok(dynamicRow, 'the report carries a dynamic row when it has the index year');

  const profile = profileFor(DEFAULT_ANSWERS, YEAR).kwhPerSlot;
  let energy = 0;
  for (let i = 0; i < profile.length; i++) {
    energy += profile[i] * (priceYear.values[i] / 1000 + dynamicRow.option.indexEnergy.markupPlnPerKwh);
  }

  assert.ok(Math.abs(dynamicRow.bill.energy - energy) < 1e-9, `${dynamicRow.bill.energy} against ${energy}`);
  assert.equal(dynamicRow.option.networkGroup, 'G11');
  assert.equal(tariffName(dynamicRow.option), 'Ceny Dynamiczne · sieć G11');
});

test('at unchanged habits the dynamic contract is dearer, and the report says by how much', () => {
  // The figure the planner has to win back. `PLAN.md` and `docs/research/DATA.md`
  // quote it, so it is pinned here: 288,20 zł on the flat of four.
  assert.equal(dynamicRow.bill.gross.toFixed(2), '3624.64');
  assert.equal(dynamicRow.delta.toFixed(2), '288.20');
  assert.equal(audit.best.option.group, 'G12w', 'the dynamic row does not become the recommendation at unchanged habits');

  // The reason is the shape, and the audit states it: this household buys at
  // 494 zł/MWh while the year averages 442.
  assert.equal(audit.dynamic.averageIndexPlnPerMwh.toFixed(2), '494.16');
  assert.equal(audit.dynamic.yearAveragePlnPerMwh.toFixed(2), '441.87');
  assert.ok(audit.dynamic.averageIndexPlnPerMwh > audit.dynamic.yearAveragePlnPerMwh);

  // 4,2% of the year's kilowatt-hours were taken while the exchange was negative.
  assert.ok(Math.abs(audit.dynamic.kwhAtNegativePrice - 120.0) < 0.1, `${audit.dynamic.kwhAtNegativePrice} kWh`);
  assert.ok(audit.dynamic.kwhAtNegativePrice < audit.annualKwh);
});

test('an hourly profile bills the same under hourly settlement, and a spiky one does not', () => {
  // The generated profile is four equal quarter-hours, so TAURON's hourly
  // settlement cannot move the figure. That is why the report may say so.
  assert.ok(Math.abs(audit.dynamic.resolutionDiff) < 1e-9, `${audit.dynamic.resolutionDiff} zł`);
  assert.ok(Math.abs(audit.dynamic.hourlyGross - dynamicRow.bill.gross) < 1e-9);

  // A profile that moves inside the hour is a different bill, which is the
  // reason the statement above is about this profile and not about the contract.
  // Hourly settlement averages the quarter-hours of an hour, so it hides a spike
  // for the household that used it and spreads it to the household that did not.
  const option = dynamicOptionFor(data, { operatorId: 'tauron', group: 'G11' });
  const timeline = { startUtc: YEAR.startUtc, stepMinutes: 15 };
  const index = [900, 100, 100, 100];
  const markup = option.indexEnergy.markupPlnPerKwh;
  const spendIn = (slot) => Array.from({ length: 4 }, (_, i) => (i === slot ? 1 : 0));

  const onSpike = billFor(spendIn(0), timeline, option, terms, { index });
  const onSpikeHourly = billFor(spendIn(0), timeline, option, terms, { index: hourlyAveraged(index) });
  const offSpike = billFor(spendIn(1), timeline, option, terms, { index });
  const offSpikeHourly = billFor(spendIn(1), timeline, option, terms, { index: hourlyAveraged(index) });

  assert.ok(Math.abs(onSpike.energy - (0.9 + markup)) < 1e-12);
  assert.ok(Math.abs(onSpikeHourly.energy - (0.3 + markup)) < 1e-12, 'the hour averages to 300 zł/MWh');
  assert.ok(Math.abs(offSpike.energy - (0.1 + markup)) < 1e-12);
  assert.ok(Math.abs(offSpikeHourly.energy - (0.3 + markup)) < 1e-12);
  assert.ok(onSpikeHourly.energy < onSpike.energy, 'averaging helps the household that paid the spike');
  assert.ok(offSpikeHourly.energy > offSpike.energy, 'and costs the one that did not');
});

test('hourlyAveraged keeps the series length and averages each run of four', () => {
  const averaged = hourlyAveraged([0, 100, 200, 300, -400, 0, 0, 0]);

  assert.equal(averaged.length, 8);
  assert.deepEqual(averaged, [150, 150, 150, 150, -100, -100, -100, -100]);
  assert.throws(() => hourlyAveraged([1, 2, 3]), /whole hours/);
});

test('a dynamic option without its index series, or with the wrong one, is refused', () => {
  const option = dynamicOptionFor(data, { operatorId: 'tauron', group: 'G11' });
  const slots = 4;
  const timeline = { startUtc: YEAR.startUtc, stepMinutes: 15 };
  const kwhPerSlot = new Array(slots).fill(1);

  assert.throws(() => billFor(kwhPerSlot, timeline, option, terms), /needs its index series/);
  assert.throws(() => billFor(kwhPerSlot, timeline, option, terms, { index: [1, 2] }), /index values for 4 slots/);
});

test('the dynamic option keeps the network group it is billed on', () => {
  const onG12w = dynamicOptionFor(data, { operatorId: 'tauron', group: 'G12w' });
  const g12w = data.operators.tauron.groups.G12w;

  assert.equal(onG12w.id, 'tauron-dynamic-g12w');
  assert.equal(onG12w.networkGroup, 'G12w');
  assert.deepEqual(onG12w.distributionPlnPerKwh, g12w.distributionPlnPerKwh);
  assert.deepEqual(onG12w.standingPlnPerMonth, g12w.standingPlnPerMonth);
  assert.equal(onG12w.schedule, g12w.schedule, 'the zones are the operator schedule, not a dynamic one');

  assert.throws(() => dynamicOptionFor(data, { operatorId: 'tauron', group: 'G13' }), /nie ma grupy G13/);
});

test('a seller without a transcribed dynamic cennik is not priced at all', () => {
  assert.equal(dynamicOptionFor(data, { operatorId: 'pge', group: 'G11' }), null);

  const pge = auditFor({ answers: DEFAULT_ANSWERS, data, priceYear, operatorId: 'pge' });
  assert.equal(pge.dynamic, null);
  assert.equal(pge.rows.length, 3, 'no dynamic row without a markup we can verify');
});

test('without an index year the report leaves the dynamic row out rather than guess', () => {
  const plain = auditFor({ answers: DEFAULT_ANSWERS, data });

  assert.equal(plain.dynamic, null);
  assert.equal(plain.rows.length, 3);
  assert.equal(plain.rows.some((row) => row.option.indexEnergy !== undefined), false);
  assert.equal(fairnessFor({ data }).rows.length, 3);
});

test('the fairness panel carries the dynamic row, and it is the one that hurts everybody', () => {
  const fairness = fairnessFor({ data, priceYear });
  const row = fairness.rows.find((entry) => entry.option.indexEnergy !== undefined);

  assert.ok(row, 'the panel prices the dynamic contract too');
  assert.equal(fairness.rows.length, 4);
  assert.equal(row.better + row.worse + row.same, fairness.panelSize);
  assert.equal(row.worse, fairness.panelSize, 'at unchanged habits the dynamic contract is dearer for every household');
  assert.equal(row.better, 0);

  for (let i = 1; i < row.hurts.length; i++) {
    assert.ok(row.hurts[i - 1].extra >= row.hurts[i].extra, 'dearest first');
  }
});

test('a price year that does not start on the profile timeline is refused', () => {
  const shifted = { startUtc: priceYear.startUtc + 86_400_000, values: priceYear.values };

  assert.throws(() => auditFor({ answers: DEFAULT_ANSWERS, data, priceYear: shifted }), /profile timeline/);
  assert.throws(() => fairnessFor({ data, priceYear: shifted }), /profile timeline/);
});
