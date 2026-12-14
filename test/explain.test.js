import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { auditFor } from '../src/lib/audit.js';
import { parseCarbonCsv } from '../src/lib/carbon.js';
import { describeRow, explainDayPlan } from '../src/lib/explain.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { DEFAULT_ANSWERS, profileYear } from '../src/lib/profile.js';
import { APPLIANCES, NAIVE_TIMES, connectionKw, loadShape, planDay, planFixed } from '../src/lib/schedule.js';
import { slotLabel } from '../src/lib/prices.js';
import { roofedPrices, withRoofBill } from '../src/lib/roofday.js';

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));
const carbon = parseCarbonCsv(await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'));
const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const timeline = profileYear();

const FLAT = { ...DEFAULT_ANSWERS, appliances: ['washing', 'dishwasher'] };
const HOUSE_WITH_CAR = {
  ...DEFAULT_ANSWERS,
  building: 'house',
  heating: 'heatPump',
  hotWater: 'heatPump',
  car: 'ev',
  appliances: ['washing', 'dishwasher'],
};

const WASH_AND_DISHWASHER = APPLIANCES.slice(0, 2);

/** The two households every figure in PLAN.md quotes, with the loads each one runs. */
const CASES = [
  ['flat', FLAT, WASH_AND_DISHWASHER],
  ['house with a car', HOUSE_WITH_CAR, APPLIANCES],
];

/**
 * The same day the page shows, for one household: the background the plan cannot
 * move, the usual evening, the plan, and its explanation. `baselineForDay` in
 * `src/app.js` is the same arithmetic; a test that built a different background
 * would explain a plan nobody sees.
 */
function dayFor(answers, appliances = WASH_AND_DISHWASHER) {
  const audit = auditFor({
    answers,
    data,
    priceYear: prices,
    operatorId: 'tauron',
    currentGroup: 'G11',
    phases: 'singlePhase',
    timeline,
  });
  const fuseKw = connectionKw(answers);
  const flexible = audit.profile.byComponent.appliances + audit.profile.byComponent.car;
  const share = audit.profile.annualKwh > 0 ? Math.max(0, 1 - flexible / audit.profile.annualKwh) : 1;
  const baseline = Array.from({ length: 96 }, (_, slot) => (audit.profile.byHour[Math.floor(slot / 4)] / 365) * share);
  const naive = planFixed(day.prices, NAIVE_TIMES, appliances, { baseline, carbon: day.carbon });
  const planned = planDay(day.prices, appliances, { fuseKw, baseline, carbon: day.carbon });
  const why = explainDayPlan({ naive, planned, prices: day.prices, appliances, fuseKw, baseline, carbon: day.carbon });
  return { audit, fuseKw, baseline, naive, planned, why };
}

/** A sentence without the non-breaking spaces the Polish formatters insert. */
const plain = (sentence) => sentence.replace(/\u00a0/g, ' ');

/** The energy a cycle pays for at `start`, computed from the appliance alone. */
const costAt = (appliance, start, series = day.prices) =>
  loadShape(appliance).reduce((sum, power, j) => sum + power * 0.25 * (series[(start + j) % series.length] / 1000), 0);

test('the rows add up to the plan they explain', () => {
  // The panel sits under a summary that quotes one saving. If the rows summed to
  // anything else, the page would print two answers to the same question.
  for (const [label, answers, appliances] of CASES) {
    const { naive, planned, why } = dayFor(answers, appliances);

    const money = why.rows.reduce((sum, row) => sum + row.saving, 0);
    assert.ok(Math.abs(money - (naive.cost - planned.cost)) < 1e-9, `${label}: rows saved ${money}`);

    const grams = why.rows.reduce((sum, row) => sum + (row.usualCarbonKg - row.carbonKg), 0);
    assert.ok(Math.abs(grams - (naive.carbonKg - planned.carbonKg)) < 1e-9, `${label}: rows emitted ${grams}`);

    // Each row's saving is its own two arms, not the plan's total.
    for (const row of why.rows) {
      assert.ok(Math.abs(row.saving - (row.usualCost - row.cost)) < 1e-12);
      assert.equal(row.price, day.prices[row.startSlot]);
      assert.equal(row.usualPrice, day.prices[row.usualSlot]);
    }
  }
});

test('the alternative each row names is a real start that fits, and the plan beats it', () => {
  for (const [label, answers, appliances] of CASES) {
    const { planned, fuseKw, baseline, why } = dayFor(answers, appliances);

    for (const row of why.rows) {
      if (row.next === null) continue;
      const appliance = appliances.find((candidate) => candidate.id === row.id);

      // The named start costs what the row says it costs.
      assert.ok(Math.abs(costAt(appliance, row.next.slot) - row.next.cost) < 1e-12, `${row.id}: cost at ${slotLabel(row.next.slot)}`);

      // A joint optimum cannot be beaten by moving one cycle: the alternative is
      // never cheaper in złoty, so "drożej" is a fact and not a rounding.
      assert.ok(row.next.cost >= row.cost - 1e-9, `${row.id}: ${row.next.cost} < ${row.cost}`);

      // And it is a start the household could actually take: the background plus
      // every other cycle the plan placed, plus this one, under the connection.
      const usage = new Float64Array(96);
      for (let i = 0; i < 96; i++) usage[i] = baseline[i];
      for (const other of planned.placements) {
        if (other.id === row.id) continue;
        const shape = loadShape(appliances.find((candidate) => candidate.id === other.id));
        for (let j = 0; j < shape.length; j++) usage[(other.startSlot + j) % 96] += shape[j];
      }
      const shape = loadShape(appliance);
      for (let j = 0; j < shape.length; j++) {
        assert.ok(usage[(row.next.slot + j) % 96] + shape[j] <= fuseKw + 1e-9, `${row.id} at ${slotLabel(row.next.slot)} breaks the fuse`);
      }
    }
  }
});

test('the fuse is named when it moves a cycle, and the claim about it is true', () => {
  // The house with a car is the case the panel exists for: the wash's own
  // cheapest hour is 06:00, the car is charging there, and the plan pays 0,02 zł
  // to stand at 06:15 instead.
  const { fuseKw, baseline, planned, why } = dayFor(HOUSE_WITH_CAR, APPLIANCES);
  const wash = why.rows.find((row) => row.id === 'washing');

  assert.equal(fuseKw, 11);
  assert.ok(wash.blocked !== null);
  assert.equal(wash.blocked.slot, 24); // 06:00
  assert.equal(slotLabel(wash.blocked.slot), '06:00');
  assert.ok(wash.blocked.by.includes('Samochód elektryczny'));
  assert.ok(wash.blocked.gap > 0 && wash.blocked.gap < 0.05, `detour ${wash.blocked.gap}`);
  assert.notEqual(wash.startSlot, wash.blocked.slot);

  // What the sentence claims: with the wash at 06:00, the house would draw more
  // than its connection. Recompute it from the appliances, not from the row.
  const usage = new Float64Array(96);
  for (let i = 0; i < 96; i++) usage[i] = baseline[i];
  for (const other of planned.placements) {
    if (other.id === wash.id) continue;
    const shape = loadShape(APPLIANCES.find((candidate) => candidate.id === other.id));
    for (let j = 0; j < shape.length; j++) usage[(other.startSlot + j) % 96] += shape[j];
  }
  const shape = loadShape(APPLIANCES[0]);
  let peakThere = 0;
  for (let j = 0; j < shape.length; j++) peakThere = Math.max(peakThere, usage[(wash.blocked.slot + j) % 96] + shape[j]);
  assert.ok(peakThere > fuseKw, `at 06:00 the house would draw ${peakThere} kW`);

  const sentence = plain(describeRow(wash));
  assert.match(sentence, /Najtańsza godzina w oknie, 06:00, jest zajęta: /);
  assert.match(sentence, /samochód elektryczny/);
  assert.match(sentence, /przyłącze 11 kW/);
  assert.match(sentence, /plan bierze 06:15, 0,02 zł drożej/);
});

test('a tight fuse on a hand-built day, to the grosz', () => {
  // Two one-slot cycles that both want the cheap quarter-hour, under a fuse that
  // fits only one of them. The plan puts the 2 kW load there and pays 0,36 zł
  // for the other instead of 0,09 zł — and the row has to say so.
  const prices = [800, 200, 900, 950];
  const appliances = [
    { id: 'washing', name: 'Pralka', kwh: 0.5, peakKw: 2, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '00:45' },
    { id: 'dishwasher', name: 'Zmywarka', kwh: 0.45, peakKw: 1.8, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '00:45' },
  ];
  const naive = planFixed(prices, { washing: '00:00', dishwasher: '00:15' }, appliances);
  const planned = planDay(prices, appliances, { fuseKw: 3 });
  assert.equal(planned.placements.find((p) => p.id === 'washing').startSlot, 1);
  assert.equal(planned.placements.find((p) => p.id === 'dishwasher').startSlot, 0);

  const why = explainDayPlan({ naive, planned, prices, appliances, fuseKw: 3 });
  const dishwasher = why.rows.find((row) => row.id === 'dishwasher');

  assert.equal(dishwasher.startSlot, 0);
  assert.equal(dishwasher.usualSlot, 1);
  assert.ok(Math.abs(dishwasher.cost - 0.36) < 1e-12);
  assert.ok(Math.abs(dishwasher.usualCost - 0.09) < 1e-12);
  // The plan made this cycle dearer on purpose: the other one gained more.
  assert.ok(dishwasher.saving < 0, `saving ${dishwasher.saving}`);
  assert.equal(dishwasher.blocked.slot, 1);
  assert.deepEqual(dishwasher.blocked.by, ['Pralka']);
  assert.ok(Math.abs(dishwasher.blocked.gap - 0.27) < 1e-12, `gap ${dishwasher.blocked.gap}`);

  assert.equal(
    plain(describeRow(dishwasher)),
    'Cena 800 zł/MWh o 00:00 zamiast 200 zł/MWh o 00:15; cykl kosztuje 0,36 zł zamiast 0,09 zł. ' +
      'Najtańsza godzina w oknie, 00:15, jest zajęta: stoi tam pralka — dom przekroczyłby tam przyłącze 3 kW — ' +
      'więc plan bierze 00:00, 0,27 zł drożej.',
  );
});

test('the slider moves a cycle and the row says what it bought', () => {
  // Cheap is dirty and clean is dear: at 2 zł a kilogram the plan takes the clean
  // quarter-hour, which costs 0,05 zł more than the money-cheapest one.
  const prices = [800, 100, 900, 950];
  const intensity = [400, 900, 100, 150];
  const appliances = [
    { id: 'washing', name: 'Pralka', kwh: 0.5, peakKw: 2, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '00:45' },
  ];
  const naive = planFixed(prices, { washing: '00:00' }, appliances, { carbon: intensity });
  const planned = planDay(prices, appliances, { carbon: intensity, carbonPrice: 2 });
  assert.equal(planned.placements[0].startSlot, 2);

  const why = explainDayPlan({ naive, planned, prices, appliances, carbon: intensity, carbonPrice: 2 });
  const row = why.rows[0];
  assert.equal(row.next.slot, 0);
  assert.ok(row.next.carbonKg > row.carbonKg);
  assert.ok(row.next.cost < row.cost);

  assert.equal(
    plain(describeRow(row)),
    'Cena 900 zł/MWh o 00:30 zamiast 800 zł/MWh o 00:00; cykl kosztuje 0,45 zł zamiast 0,40 zł i emituje 0,05 kg zamiast 0,2 kg. ' +
      'Suwak przesunął ten cykl z 00:00: tam kosztowałby 0,40 zł zamiast 0,45 zł, ale wyemitowałby 0,15 kg więcej.',
  );
});

test('the one feasible hour is described as such, not as a choice', () => {
  // The cheap quarter-hour cannot take the cycle at all, so there is no
  // alternative to name — and the row says that instead of inventing one.
  const prices = [100, 900];
  const baseline = [0, 3];
  const appliances = [
    { id: 'washing', name: 'Pralka', kwh: 0.5, peakKw: 2, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '00:30' },
  ];
  const naive = planFixed(prices, { washing: '00:15' }, appliances, { baseline });
  const planned = planDay(prices, appliances, { fuseKw: 4, baseline });
  assert.equal(planned.placements[0].startSlot, 0);

  const why = explainDayPlan({ naive, planned, prices, appliances, fuseKw: 4, baseline });
  const row = why.rows[0];
  assert.equal(row.next, null);
  assert.equal(row.blocked, null);
  assert.match(plain(describeRow(row)), /To jedyna godzina w oknie, która mieści się pod przyłączem\.$/);
});

test('a cycle the plan leaves where it is says so', () => {
  const prices = [100, 900];
  const appliances = [
    { id: 'washing', name: 'Pralka', kwh: 0.5, peakKw: 2, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '00:30' },
  ];
  const naive = planFixed(prices, { washing: '00:00' }, appliances);
  const planned = planDay(prices, appliances, { fuseKw: 6 });
  const why = explainDayPlan({ naive, planned, prices, appliances, fuseKw: 6 });

  assert.equal(why.rows[0].startSlot, why.rows[0].usualSlot);
  assert.match(plain(describeRow(why.rows[0])), /^O 00:00 plan nie ma nic do zmiany/);
});

test('one row of the bundled day, pinned in Polish', () => {
  const { why } = dayFor(FLAT);
  const wash = why.rows.find((row) => row.id === 'washing');
  assert.equal(plain(describeRow(wash)),
    'Cena 463 zł/MWh o 06:00 zamiast 1 323 zł/MWh o 19:00; cykl kosztuje 0,45 zł zamiast 1,21 zł ' +
      'i emituje 0,63 kg zamiast 0,69 kg. Z pozostałych godzin najtańsza jest 06:15 — 0,02 zł drożej.',
  );
});

test('the explanation refuses what it cannot explain', () => {
  const appliances = [
    { id: 'washing', name: 'Pralka', kwh: 0.5, peakKw: 2, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '00:30' },
  ];
  const naive = planFixed([100, 900], { washing: '00:00' }, appliances);
  const planned = planDay([100, 900], appliances);

  assert.throws(
    () => explainDayPlan({ naive, planned, prices: [100, 900], appliances, baseline: [1] }),
    /1 baseline values for 2 slots/,
  );
  assert.throws(
    () => explainDayPlan({ naive, planned, prices: [100, 900], appliances, carbon: [1] }),
    /1 carbon values for 2 slots/,
  );
  assert.throws(
    () => explainDayPlan({ naive: { ...naive, placements: [] }, planned, prices: [100, 900], appliances }),
    /no usual placement for washing/,
  );
  assert.throws(
    () => explainDayPlan({ naive, planned, prices: [100, 900], appliances: [] }),
    /unknown appliance washing/,
  );
});

test('a roofed plan is explained on the roof, and the rows still add up', () => {
  // A December noon that pays 0,4 kWh a quarter-hour — a 6 kWp roof against a
  // flat — over the bundled day. The plan has to move the cycles into it, and the
  // rows have to say so in the roof's terms rather than in a price's.
  const surplusKwh = new Array(96).fill(0);
  for (let slot = 36; slot < 60; slot++) surplusKwh[slot] = 0.4;
  const baseline = new Array(96).fill(0.3);
  const fuseKw = connectionKw(FLAT);

  const naive = withRoofBill(planFixed(day.prices, NAIVE_TIMES, WASH_AND_DISHWASHER, { baseline }), {
    appliances: WASH_AND_DISHWASHER,
    prices: day.prices,
    surplusKwh,
  });
  const planned = withRoofBill(
    planDay(roofedPrices(day.prices, surplusKwh), WASH_AND_DISHWASHER, { fuseKw, baseline }),
    { appliances: WASH_AND_DISHWASHER, prices: day.prices, surplusKwh },
  );
  const why = explainDayPlan({
    naive,
    planned,
    prices: day.prices,
    appliances: WASH_AND_DISHWASHER,
    fuseKw,
    baseline,
    surplusKwh,
  });

  // The plan moved into the sun, and the arm buys only what the roof leaves.
  assert.ok(planned.placements.every((placement) => placement.startSlot >= 36 && placement.startSlot < 60));
  assert.ok(planned.roofKwh > 0.5, `the roof covers ${planned.roofKwh} kWh`);
  assert.ok(planned.cost < naive.cost);

  // The rows are the plan's saving to the grosz, which is the property the
  // shared surplus could break: each row's cost is its share of what was bought.
  const rows = why.rows.reduce((sum, row) => sum + row.saving, 0);
  assert.ok(Math.abs(rows - (naive.cost - planned.cost)) < 1e-9, `the rows say ${rows}, the plan ${naive.cost - planned.cost}`);

  // Each row names the roof, because a price of zero on the chart is not a tariff.
  for (const row of why.rows) {
    assert.ok(row.roofKwh > 0, `${row.name} does not name the roof`);
    assert.match(plain(describeRow(row)), /^Dach pokrywa .+ kWh/);
  }

  // Without the roof the same day keeps the cycles in the evening, so the move
  // above is the roof's doing and not the price curve's.
  const plainPlan = planDay(day.prices, WASH_AND_DISHWASHER, { fuseKw, baseline });
  assert.ok(plainPlan.placements.some((placement) => placement.startSlot < 36 || placement.startSlot >= 60));
});
