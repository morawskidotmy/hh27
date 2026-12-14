import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { calendarFor } from '../src/lib/calendar.js';
import { parseCarbonCsv } from '../src/lib/carbon.js';
import { backgroundYear, planYearFor, planYearForOptions } from '../src/lib/plan-year.js';
import { SLOT_HOURS } from '../src/lib/prices.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from '../src/lib/profile.js';
import { APPLIANCES, loadShape } from '../src/lib/schedule.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { resolveTariffs } from '../src/lib/tariff.js';
import { planYearTradeoff } from '../src/lib/tradeoff.js';

/**
 * The background the plan's fuse is checked against.
 *
 * With the answers alone it is the model's year without the appliances and the
 * car. With a meter it is the household's own year with the cycles the plan
 * moves taken out — at the hours the meter shows the household running them,
 * never below the quietest quarter-hour of the day. These tests build a meter
 * from a known background and known habits, so the answer is known before the
 * code is asked for it: a background the module cannot recover is a background
 * the fuse is not really checking.
 */

const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const carbon = parseCarbonCsv(await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'));
const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const { options, terms } = resolveTariffs(data);
const timeline = profileYear();
const calendar = calendarFor(timeline);

const FLAT = { ...DEFAULT_ANSWERS, appliances: ['washing', 'dishwasher'], car: 'none' };
const HOUSE = {
  ...DEFAULT_ANSWERS,
  building: 'house',
  heating: 'heatPump',
  hotWater: 'heatPump',
  appliances: ['washing', 'dishwasher'],
  car: 'ev',
};

/** The first slot of each local day, so a test can place a cycle at a wall-clock hour. */
const dayStarts = [];
for (let i = 0; i < timeline.slots; i++) if (calendar.minutes[i] === 0) dayStarts.push(i);

/** @param {number} start @param {number} end @param {number} minute */
function slotAtOrAfter(start, end, minute) {
  for (let i = start; i < end; i++) if (calendar.minutes[i] >= minute) return i;
  return end;
}

/**
 * A meter as a household would hand one over: a background it really draws, plus
 * its own cycles at the hours it really runs them. `at` maps an appliance to the
 * wall-clock hour of its start; a cycle past midnight lands in the next day,
 * which is what the car's night does.
 *
 * @param {import('../src/lib/profile.js').Answers} answers
 * @param {number[]} background kWh per slot
 * @param {Record<string, number>} at appliance id → hour of the day
 */
function meterFrom(answers, background, at) {
  const plan = planYearFor({ answers, prices, timeline });
  const measured = background.slice();
  for (const placement of plan.naive.placements) {
    const shape = loadShape(APPLIANCES.find((appliance) => appliance.id === placement.id));
    const start = dayStarts[placement.day];
    const end = dayStarts[placement.day + 1] ?? timeline.slots;
    const first = slotAtOrAfter(start, end, at[placement.id] * 60);
    for (let j = 0; j < shape.length; j++) {
      const index = first + j;
      if (index < timeline.slots) measured[index] += shape[j] * SLOT_HOURS;
    }
  }
  return measured;
}

/** Root-mean-square difference between two years, in kWh per quarter-hour. */
function rmse(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum / a.length);
}

const model = backgroundYear({ answers: FLAT, timeline });
const meter = meterFrom(FLAT, model.kwhPerSlot, { washing: 8, dishwasher: 21 });
const recovered = backgroundYear({ answers: FLAT, timeline, measured: meter });

test('without a meter the background is the model without the cycles', () => {
  const house = profileFor({ ...FLAT, appliances: [], car: 'none' }, timeline);
  assert.equal(model.source, 'model');
  assert.equal(model.hours, null);
  assert.deepEqual(model.kwhPerSlot, house.kwhPerSlot);
  assert.ok(model.kwhPerSlot.every((kwh) => kwh >= 0));
});

test('a meter built from a known background and known hours gives that background back', () => {
  assert.deepEqual(recovered.hours, { washing: '08:00', dishwasher: '21:00' });
  assert.equal(recovered.source, 'meter');
  assert.ok(rmse(recovered.kwhPerSlot, model.kwhPerSlot) < 1e-6, `RMSE ${rmse(recovered.kwhPerSlot, model.kwhPerSlot)}`);

  const annual = (series) => series.reduce((sum, kwh) => sum + kwh, 0);
  assert.ok(Math.abs(annual(recovered.kwhPerSlot) - annual(model.kwhPerSlot)) < 1, 'the year comes back to the kWh');
});

test('the cycles are taken out where the meter shows them, not where the model assumes them', () => {
  // The model runs the wash at 19:00 and the meter at 08:00. A background built
  // from the model's own times would leave a hole at 19:00 and keep the morning
  // peak; the recovered one does neither.
  const morning = recovered.kwhPerSlot;
  const measuredMorning = meter;
  const evening = dayStarts[10] + 19 * 4;
  const atEight = dayStarts[10] + 8 * 4;
  assert.ok(measuredMorning[atEight] > morning[atEight] + 0.4, 'the wash should be gone from 08:00');
  assert.ok(Math.abs(morning[evening] - model.kwhPerSlot[evening]) < 1e-6, 'nothing was taken from the model hour');
});

test('the quietest quarter-hour of the day is a floor the cycles cannot go below', () => {
  // A household whose background is a fraction of the model's but whose cycles
  // are the model's own: the subtraction runs out of activity and has to stop.
  const thin = model.kwhPerSlot.map((kwh) => kwh * 0.05);
  const thinMeter = meterFrom(FLAT, thin, { washing: 8, dishwasher: 21 });
  const { kwhPerSlot } = backgroundYear({ answers: FLAT, timeline, measured: thinMeter });

  let removed = 0;
  for (let i = 0; i < kwhPerSlot.length; i++) {
    assert.ok(kwhPerSlot[i] >= 0, `negative background at slot ${i}`);
    removed += thinMeter[i] - kwhPerSlot[i];
  }
  // Every local day keeps its own quiet level: no slot falls below the calmest
  // quarter-hour that day measured.
  let start = 0;
  for (let i = 1; i <= kwhPerSlot.length; i++) {
    if (i === kwhPerSlot.length || calendar.minutes[i] === 0) {
      let quiet = Infinity;
      for (let j = start; j < i; j++) if (thinMeter[j] < quiet) quiet = thinMeter[j];
      for (let j = start; j < i; j++) assert.ok(kwhPerSlot[j] >= quiet - 1e-9, `slot ${j} fell below the day's floor`);
      start = i;
    }
  }
  const flexible = planYearFor({ answers: FLAT, prices, timeline }).flexibleKwh;
  assert.ok(removed < flexible, `removed ${removed} kWh of ${flexible}: the floor should have stopped it`);
  assert.ok(removed > flexible * 0.5, `removed ${removed} kWh of ${flexible}: too little`);
});

test('a car that charges at night is taken out across midnight', () => {
  const houseModel = backgroundYear({ answers: HOUSE, timeline });
  const houseMeter = meterFrom(HOUSE, houseModel.kwhPerSlot, { washing: 7, dishwasher: 21, ev: 23 });
  const house = backgroundYear({ answers: HOUSE, timeline, measured: houseMeter });

  assert.equal(house.hours.ev, '23:00');
  assert.equal(house.hours.washing, '07:00');
  assert.ok(rmse(house.kwhPerSlot, houseModel.kwhPerSlot) < 1e-6, `RMSE ${rmse(house.kwhPerSlot, houseModel.kwhPerSlot)}`);

  // The charge is 18 kWh; the meter's own peak at 23:00 is the charger, and the
  // background there is the house without it.
  const charge = planYearFor({ answers: HOUSE, prices, timeline }).naive.placements.find(
    (placement) => placement.id === 'ev',
  );
  const night = slotAtOrAfter(dayStarts[charge.day], dayStarts[charge.day + 1] ?? timeline.slots, 23 * 60);
  assert.ok(houseMeter[night] - house.kwhPerSlot[night] > 1.5, 'the charger should be gone from the background');
});

test('the naive arm on the recovered background is the measured year, in energy and in kilograms', () => {
  // The meter runs the wash at 08:00 and the dishwasher at 21:00; the model would
  // run them at 19:00 and 20:00. "Bez planu" has to be the year the meter
  // measured — its peak and its grams — or every saving is measured against a
  // household that does not exist.
  const measured = meterFrom(FLAT, model.kwhPerSlot, { washing: 8, dishwasher: 21 });
  const household = backgroundYear({ answers: FLAT, timeline, measured });
  assert.deepEqual(household.hours, { washing: '08:00', dishwasher: '21:00' });

  const plan = planYearFor({
    answers: FLAT,
    prices,
    timeline,
    carbon,
    background: household.kwhPerSlot,
    naiveTimes: household.hours,
  });

  // Background plus the cycles where the meter runs them is the meter's own year.
  for (let i = 0; i < measured.length; i++) {
    assert.ok(
      Math.abs(plan.naive.kwhPerSlot[i] + household.kwhPerSlot[i] - measured[i]) < 1e-9,
      `slot ${i}: the baseline is not the year the meter measured`,
    );
  }
  const peak = Math.max(...measured.map((kwh) => kwh / SLOT_HOURS));
  assert.ok(Math.abs(plan.naive.peakKw - peak) < 1e-6, `${plan.naive.peakKw} kW against the meter's ${peak} kW`);

  // The kilograms are the meter's own cycles: what it measured above the
  // background it left behind.
  let expectedKg = 0;
  for (let i = 0; i < measured.length; i++) expectedKg += (measured[i] - household.kwhPerSlot[i]) * carbon.values[i];
  expectedKg /= 1000;
  assert.ok(
    Math.abs(plan.naive.carbonKg - expectedKg) < 1e-6,
    `${plan.naive.carbonKg} kg against the meter's own ${expectedKg} kg`,
  );

  // And the model's evening is a different household on the same background: the
  // hours are what makes the difference, not the array.
  const evening = planYearFor({ answers: FLAT, prices, timeline, carbon, background: household.kwhPerSlot });
  assert.ok(
    plan.naive.kwhPerSlot.some((kwh, i) => Math.abs(kwh - evening.naive.kwhPerSlot[i]) > 1e-9),
    'the model evening should not be the meter',
  );
  assert.ok(evening.naive.carbonKg > plan.naive.carbonKg, 'the evening is the dirtier baseline here');
  assert.ok(evening.naive.cost > plan.naive.cost, 'and the dearer one, so the saving is smaller against it');
});

test('every offer and the carbon arm read the same metered hours', () => {
  // The page and the CLI ask for the plan of each offer and for the two ends of
  // the slider; all of them are measured against one baseline, or the rows of
  // one card would be savings against different households.
  const measured = meterFrom(FLAT, model.kwhPerSlot, { washing: 8, dishwasher: 21 });
  const household = backgroundYear({ answers: FLAT, timeline, measured });
  const mine = options.filter((option) => option.operatorName === data.operators.tauron.name);
  const direct = planYearFor({
    answers: FLAT,
    prices,
    timeline,
    background: household.kwhPerSlot,
    naiveTimes: household.hours,
  });

  const { rows } = planYearForOptions({
    answers: FLAT,
    prices,
    options: mine,
    terms,
    timeline,
    background: household.kwhPerSlot,
    naiveTimes: household.hours,
  });
  assert.ok(rows.length > 1);
  for (const row of rows) {
    assert.deepEqual(row.plan.naive.kwhPerSlot, direct.naive.kwhPerSlot, `${row.option.id} has another baseline`);
  }

  const trade = planYearTradeoff({
    answers: FLAT,
    prices,
    carbon,
    timeline,
    background: household.kwhPerSlot,
    naiveTimes: household.hours,
  });
  assert.deepEqual(trade.cheapest.naive.kwhPerSlot, direct.naive.kwhPerSlot, 'the carbon arm drifted from the money arm');
});

test('the fuse reads the background it is given', () => {
  // A flat whose evening really draws 3,5 kW more than the model: the wash and
  // the dishwasher at their usual hours then break the 5,75 kW connection, and
  // the plan, which may move them, does not.
  const heavy = model.kwhPerSlot.map((kwh, i) => {
    const minute = calendar.minutes[i];
    return minute >= 18 * 60 && minute < 21 * 60 ? kwh + 3.5 * SLOT_HOURS : kwh;
  });
  const metered = planYearFor({ answers: FLAT, prices, timeline, background: heavy });
  const plain = planYearFor({ answers: FLAT, prices, timeline });

  assert.equal(plain.naive.capacityViolations, 0, 'the model fits the connection');
  assert.ok(metered.naive.capacityViolations > 0, 'the measured evening should not fit');
  assert.ok(metered.naive.peakKw > metered.fuseKw, `${metered.naive.peakKw} kW against ${metered.fuseKw}`);
  assert.equal(metered.planned.capacityViolations, 0, 'the plan moves the cycles out of the heavy hours');
  assert.ok(metered.planned.peakKw < metered.naive.peakKw, 'the plan should also lower the peak');
});
