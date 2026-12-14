import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { auditFor } from '../src/lib/audit.js';
import { billPlanYear, flexibleLoads, planYearFor } from '../src/lib/plan-year.js';
import { DEFAULT_ANSWERS, profileYear } from '../src/lib/profile.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { dynamicOptionFor, resolveTariffs } from '../src/lib/tariff.js';

/**
 * The plan's claim is a year, not a day: 365 bundled days of real prices, every
 * wash and every charge placed under a deadline and a shared fuse. These tests
 * run the whole year and check the two things that would make the product wrong —
 * a placement outside its window, and a connection drawn past its fuse — plus the
 * money the year is worth, which `PLAN.md` quotes.
 */

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const timeline = profileYear();
const { options, terms } = resolveTariffs(data);

const HOUSE_WITH_CAR = { ...DEFAULT_ANSWERS, building: 'house', heating: 'heatPump', hotWater: 'heatPump', car: 'ev' };

const flat = planYearFor({ answers: DEFAULT_ANSWERS, prices, timeline });
const house = planYearFor({ answers: HOUSE_WITH_CAR, prices, timeline });

/** The candidate tariffs of one operator, plus its dynamic contract. */
function optionsFor(operatorId) {
  const operatorName = data.operators[operatorId].name;
  const mine = options.filter((option) => option.operatorName === operatorName);
  const dynamic = dynamicOptionFor(data, { operatorId, group: 'G11' });
  return [...mine, dynamic];
}

test('the year covers 365 local days, whatever the clock does', () => {
  assert.equal(flat.days, 365);
  assert.equal(house.days, 365);
  // 35 040 quarter-hours over 365 days: 92 slots on the spring day and 100 on
  // the autumn one are still one day each.
  assert.equal(flat.naive.kwhPerSlot.length, 35_040);
});

test('every planned cycle in the year finishes inside its window', () => {
  for (const plan of [flat, house]) {
    assert.equal(plan.planned.deadlineViolations, 0, 'a cycle overran its deadline');
    assert.equal(plan.infeasibleDays, 0, 'a day had no feasible placement');
  }
});

test('the plan never draws more than the household connection, on any of 365 days', () => {
  assert.equal(flat.planned.capacityViolations, 0);
  assert.equal(house.planned.capacityViolations, 0);
  assert.ok(flat.planned.peakKw <= flat.fuseKw + 1e-9, `flat peaks at ${flat.planned.peakKw} kW`);
  assert.ok(house.planned.peakKw <= house.fuseKw + 1e-9, `house peaks at ${house.planned.peakKw} kW`);
});

test('the usual evening breaks the house connection, and the plan is why that matters', () => {
  // The heat-pump house draws about 2 kW in the evening, and the car, the wash
  // and the dishwasher run on top of it at the times a household really uses.
  assert.ok(house.naive.capacityViolations > 0, 'the status quo should exceed the fuse somewhere');
  assert.ok(house.naive.peakKw > house.fuseKw, `naive peak ${house.naive.peakKw} kW`);
  assert.ok(house.planned.peakKw < house.naive.peakKw, 'the plan should also lower the peak');
  // A flat without a car has nothing to stack: its evening fits 5.75 kW.
  assert.equal(flat.naive.capacityViolations, 0);
});

test('both arms move the same energy, so the difference is timing alone', () => {
  for (const plan of [flat, house]) {
    assert.ok(Math.abs(plan.naive.kwh - plan.planned.kwh) < 1e-6, `${plan.naive.kwh} against ${plan.planned.kwh}`);
    assert.ok(Math.abs(plan.planned.kwh - plan.flexibleKwh) / plan.flexibleKwh < 0.02, 'within a cycle or two of the budget');
  }
});

test('the cycles come from the household, not from a fixed list', () => {
  const one = flexibleLoads({ ...DEFAULT_ANSWERS, people: 1, appliances: ['washing'] });
  assert.deepEqual(one.map((load) => load.id), ['washing']);
  assert.equal(one[0].cycles, 61, '55 kWh a year at 0.9 kWh a wash');

  const none = flexibleLoads({ ...DEFAULT_ANSWERS, appliances: [], car: 'none' });
  assert.deepEqual(none, []);

  const withCar = flexibleLoads(HOUSE_WITH_CAR);
  assert.deepEqual(withCar.map((load) => load.id), ['washing', 'dishwasher', 'ev']);
  assert.equal(withCar[2].cycles, 120, '2 160 kWh a year at 18 kWh a charge');
});

test('a flat tariff makes the plan worth nothing, which is the point of a zone tariff', () => {
  const rows = billPlanYear({ plan: flat, options: optionsFor('tauron'), terms, timeline, index: prices.values });
  const g11 = rows.find((row) => row.option.group === 'G11');
  assert.ok(g11, 'G11 should be priced');
  assert.ok(Math.abs(g11.saving) < 0.01, `G11 pays the same whatever the hour, got ${g11.saving}`);
});

test('the flat of four saves 205 zł a year on the dynamic contract, 71% of its premium', () => {
  const rows = billPlanYear({ plan: flat, options: optionsFor('tauron'), terms, timeline, index: prices.values });
  const dynamic = rows.find((row) => row.option.indexEnergy !== undefined);
  assert.ok(dynamic, 'the dynamic contract should be priced');
  assert.equal(dynamic.saving.toFixed(2), '205.07', 'PLAN.md quotes this figure');

  // The report's own gap: what the dynamic contract costs at unchanged habits.
  const audit = auditFor({ answers: DEFAULT_ANSWERS, data, priceYear: prices, operatorId: 'tauron', currentGroup: 'G11' });
  const gap = audit.dynamic.bill.gross - audit.current.bill.gross;
  assert.equal(gap.toFixed(2), '288.20', 'PLAN.md quotes the premium');
  assert.ok(dynamic.saving < gap, 'moving the wash does not pay for the contract by itself');
  const covered = dynamic.saving / gap;
  assert.ok(covered > 0.7 && covered < 0.72, `${(covered * 100).toFixed(1)}% of the premium`);
});

test('the house with a car saves four figures on a zone tariff', () => {
  const rows = billPlanYear({ plan: house, options: optionsFor('tauron'), terms, timeline, index: prices.values });
  const g12w = rows.find((row) => row.option.group === 'G12w');
  const dynamic = rows.find((row) => row.option.indexEnergy !== undefined);
  assert.ok(g12w.saving > 900, `G12w should be worth ${g12w.saving.toFixed(2)}`);
  assert.ok(dynamic.saving > 900, `the dynamic contract should be worth ${dynamic.saving.toFixed(2)}`);
  // Even with the plan, the regulated zone tariff stays cheaper for this house.
  assert.ok(g12w.planned < dynamic.planned, 'the dynamic contract does not win even with the plan');
});

test('the closest panel household still does not pay for the dynamic contract', () => {
  // The five-person flat that cooks on gas is the one the plan nearly rescues:
  // its saving falls 3 grosze short of the premium. If a change flips it, the
  // sentence in PLAN.md and DECISIONS.md is wrong, not the code.
  const gas = { ...DEFAULT_ANSWERS, people: 5, cooking: 'gas' };
  const plan = planYearFor({ answers: gas, prices, timeline });
  const rows = billPlanYear({ plan, options: optionsFor('tauron'), terms, timeline, index: prices.values });
  const dynamic = rows.find((row) => row.option.indexEnergy !== undefined);
  const audit = auditFor({ answers: gas, data, priceYear: prices, operatorId: 'tauron', currentGroup: 'G11' });
  const premium = audit.dynamic.bill.gross - audit.current.bill.gross;

  assert.ok(dynamic.saving < premium, `the plan flipped the contract: ${dynamic.saving} against ${premium}`);
  assert.ok(premium - dynamic.saving < 0.05, `${(premium - dynamic.saving).toFixed(2)} zł short`);
});

test('a smaller fuse costs money and is still never broken', () => {
  const tight = planYearFor({ answers: DEFAULT_ANSWERS, prices, timeline, fuseKw: 3.7 });
  assert.equal(tight.planned.capacityViolations, 0);
  assert.equal(tight.planned.deadlineViolations, 0);
  assert.equal(tight.infeasibleDays, 0, '3.7 kW still fits a wash and a dishwasher one at a time');

  const roomy = billPlanYear({ plan: flat, options: optionsFor('tauron'), terms, timeline, index: prices.values });
  const squeezed = billPlanYear({ plan: tight, options: optionsFor('tauron'), terms, timeline, index: prices.values });
  const byGroup = (rows) => rows.find((row) => row.option.indexEnergy !== undefined).saving;
  assert.ok(byGroup(squeezed) <= byGroup(roomy) + 1e-9, 'a tighter connection can only cost more');
});
