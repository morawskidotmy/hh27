import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  DEFAULT_ANSWERS,
  QUESTIONS,
  describeAnswers,
  describeHousehold,
  dwellingArea,
  normalizeAnswers,
  profileFor,
  profileYear,
  referenceKwh,
} from '../src/lib/profile.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { billFor, resolveTariffs } from '../src/lib/tariff.js';

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const { options, terms } = resolveTariffs(data);

const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const YEAR = profileYear();

/** The household the reference describes: no electric heat or water, no car, no PV. */
const reference = (overrides = {}) => ({ ...DEFAULT_ANSWERS, ...overrides });

const billOf = (option, profile) => billFor(profile.kwhPerSlot, YEAR, option, terms);

const byId = (id) => {
  const found = options.find((candidate) => candidate.id === id);
  assert.ok(found, `no tariff ${id}`);
  return found;
};

test('the questionnaire asks eight questions and accepts every option it offers', () => {
  assert.equal(QUESTIONS.length, 8, 'docs/CONCEPT.md promises eight questions');
  assert.deepEqual(
    QUESTIONS.map((question) => question.id),
    ['people', 'building', 'heating', 'hotWater', 'cooking', 'appliances', 'car', 'pvKwp'],
  );

  for (const question of QUESTIONS) {
    assert.ok(question.options.length > 0, `${question.id} offers nothing`);
    assert.ok(question.label.endsWith('?') || question.id === 'pvKwp', `${question.id} has no Polish label`);

    for (const option of question.options) {
      // A multi-select is one answer with several values; pick it alone.
      const answer = { ...DEFAULT_ANSWERS, [question.id]: question.kind === 'multi' ? [option.value] : option.value };
      assert.doesNotThrow(() => normalizeAnswers(answer), `${question.id} = ${option.value}`);
    }
  }
});

test('every household size lands within 15% of the published consumption for its size', () => {
  // The reference is GUS's 2024 survey, 2 000 kWh as the median household at 2.3
  // persons, and 25.1 kWh per m² in a house against 35.8 in a city flat. The
  // model is built from appliance budgets, so this is a real check on them: a
  // budget that is doubled, dropped or mis-scaled leaves the band.
  for (const building of ['flat', 'house']) {
    for (let people = 1; people <= 5; people++) {
      const answers = reference({ people, building });
      const profile = profileFor(answers);
      const expected = referenceKwh(answers);
      const error = profile.consumptionKwh / expected - 1;

      assert.ok(
        Math.abs(error) <= 0.15,
        `${people} people in a ${building}: ${profile.consumptionKwh.toFixed(0)} kWh against ${expected} (${(error * 100).toFixed(1)}%)`,
      );
    }
  }
});

test('the generated year is 35 040 quarter-hours on the bundled timeline', () => {
  assert.equal(YEAR.slots, 365 * 96);
  assert.equal(YEAR.startUtc, prices.startUtc, 'slot 0 must be the same quarter-hour as the price file');
  assert.equal(YEAR.slots, prices.values.length);

  const profile = profileFor(DEFAULT_ANSWERS);
  assert.equal(profile.kwhPerSlot.length, prices.values.length);

  let sum = 0;
  for (const value of profile.kwhPerSlot) {
    assert.ok(Number.isFinite(value) && value >= 0, `slot holds ${value}`);
    sum += value;
  }
  assert.ok(Math.abs(sum - profile.annualKwh) < 1e-6, 'the annual total is the sum of the slots');
  assert.ok(Math.abs(profile.annualKwh - 2880) < 1, 'a family of four in a flat, from the budgets');
});

test('a heat pump makes winter more than twice as heavy as summer', () => {
  const pump = profileFor(reference({ building: 'house', heating: 'heatPump', hotWater: 'heatPump' }));
  assert.ok(pump.winterSummerRatio > 2, `heat pump ratio ${pump.winterSummerRatio.toFixed(2)}`);

  const resistance = profileFor(reference({ building: 'house', heating: 'electric' }));
  assert.ok(
    resistance.winterSummerRatio > pump.winterSummerRatio,
    'resistance heating follows the season even more closely than a heat pump',
  );

  const flat = profileFor(reference());
  assert.ok(flat.winterSummerRatio < 1.5, `a flat without electric heating: ${flat.winterSummerRatio.toFixed(2)}`);
  assert.ok(flat.winterSummerRatio > 1, 'lighting still makes winter the heavier half');
});

test('a household without a heat pump peaks in the evening and is quiet at night', () => {
  const profile = profileFor(DEFAULT_ANSWERS);
  assert.ok(profile.peakHour >= 17 && profile.peakHour <= 21, `peak at ${profile.peakHour}:00`);

  const mean = profile.annualKwh / 24;
  for (const hour of [1, 2, 3, 4]) {
    assert.ok(profile.byHour[hour] < mean * 0.5, `hour ${hour} uses ${profile.byHour[hour].toFixed(0)} kWh`);
  }
  assert.ok(profile.byHour[20] > mean * 1.6, 'the evening is where the money is');
});

test('the heating, water and cooking answers move the total the way the physics says', () => {
  const base = profileFor(reference()).consumptionKwh;
  const gas = profileFor(reference({ heating: 'gas', hotWater: 'gas' })).consumptionKwh;
  assert.equal(gas, base, 'a gas boiler adds nothing to the electricity bill');

  const water = profileFor(reference({ hotWater: 'electric' })).consumptionKwh - base;
  assert.ok(water > 2000 && water < 3300, `an electric boiler for four adds ${water.toFixed(0)} kWh`);

  const pumpWater = profileFor(reference({ hotWater: 'heatPump' })).consumptionKwh - base;
  assert.ok(pumpWater > 500 && pumpWater < water / 2, `a heat pump water heater adds ${pumpWater.toFixed(0)} kWh`);

  const pump = profileFor(reference({ building: 'house', heating: 'heatPump' })).consumptionKwh;
  const resistance = profileFor(reference({ building: 'house', heating: 'electric' })).consumptionKwh;
  assert.ok(pump - 3170 > 2800 && pump - 3170 < 4400, `a heat pump for a house adds ${(pump - 3170).toFixed(0)} kWh`);
  assert.ok(resistance > pump * 2, 'resistance heating costs more than twice the electricity of a heat pump');
});

test('panels reduce the metered year and never increase it', () => {
  let previous = Infinity;
  for (const pvKwp of [0, 2, 4, 6, 10]) {
    const profile = profileFor(reference({ pvKwp }));
    assert.ok(Math.abs(profile.consumptionKwh - 2880) < 1e-6, 'panels do not change what the house uses');
    assert.ok(profile.annualKwh <= previous, `${pvKwp} kWp raised the metered total`);
    assert.ok(profile.annualKwh >= 0);
    assert.ok(Math.abs(profile.annualKwh + profile.pvUsedKwh - profile.consumptionKwh) < 1e-6);
    previous = profile.annualKwh;
  }

  const six = profileFor(reference({ pvKwp: 6 }));
  const offset = 1 - six.annualKwh / six.consumptionKwh;
  assert.ok(offset > 0.25 && offset < 0.5, `6 kWp covers ${(offset * 100).toFixed(0)}% of the year`);
  assert.ok(six.pvExportedKwh > six.pvUsedKwh, 'without moving loads most of a summer midday is exported');
});

test('the answers change which tariff wins, which is the whole audit', () => {
  // A flat of four with an evening shape: the two-zone tariffs of its operator
  // beat the flat one. This is the claim the report screen will make, so it is
  // checked against the real 2026 prices rather than a fixture.
  const flat = profileFor(DEFAULT_ANSWERS);
  const flatBills = {
    g11: billOf(byId('tauron-g11'), flat).gross,
    g12: billOf(byId('tauron-g12'), flat).gross,
    g12w: billOf(byId('tauron-g12w'), flat).gross,
  };
  assert.ok(flatBills.g12w < flatBills.g11 - 50, 'G12w beats G11 by more than 50 zł a year');
  assert.ok(flatBills.g12 < flatBills.g11);

  // A house with a heat pump and a car that charges in the evening: still a
  // two-zone tariff, but for a different reason and by a smaller margin.
  const house = profileFor(reference({ building: 'house', heating: 'heatPump', hotWater: 'heatPump', car: 'ev' }));
  const houseBills = {
    g11: billOf(byId('tauron-g11'), house).gross,
    g12: billOf(byId('tauron-g12'), house).gross,
    g12w: billOf(byId('tauron-g12w'), house).gross,
  };
  assert.ok(Math.min(houseBills.g12, houseBills.g12w) < houseBills.g11, 'a zoned tariff wins for the heat pump too');
  assert.ok(houseBills.g11 > flatBills.g11 * 2, 'the heat pump house pays more than twice the flat');
});

test('a generated profile is deterministic and does not depend on the host clock', () => {
  const first = profileFor(DEFAULT_ANSWERS);
  const second = profileFor(DEFAULT_ANSWERS);
  assert.deepEqual(first.kwhPerSlot.slice(0, 400), second.kwhPerSlot.slice(0, 400));
  assert.equal(first.annualKwh, second.annualKwh);
});

test('a partial timeline is built on its own slots, not on the calendar year', () => {
  const day = { startUtc: YEAR.startUtc, stepMinutes: 15, slots: 96 };
  const profile = profileFor(DEFAULT_ANSWERS, day);
  assert.equal(profile.kwhPerSlot.length, 96);
  assert.ok(profile.annualKwh > 5 && profile.annualKwh < 15, `one winter day: ${profile.annualKwh.toFixed(2)} kWh`);
  assert.equal(profile.byMonth[0], profile.annualKwh);
});

test('malformed answers produce a Polish message that names the question', () => {
  assert.throws(() => normalizeAnswers({ ...DEFAULT_ANSWERS, people: 0 }), /Ile osób mieszka w domu\?/);
  assert.throws(() => normalizeAnswers({ ...DEFAULT_ANSWERS, people: 2.5 }), /Ile osób mieszka w domu\?/);
  assert.throws(() => normalizeAnswers({ ...DEFAULT_ANSWERS, people: 'four' }), /Ile osób mieszka w domu\?/);
  assert.throws(() => normalizeAnswers({ ...DEFAULT_ANSWERS, building: 'castle' }), /Mieszkanie czy dom\?/);
  assert.throws(() => normalizeAnswers({ ...DEFAULT_ANSWERS, appliances: ['sauna'] }), /Co jeszcze działa na prąd\?/);
  assert.throws(() => normalizeAnswers({ ...DEFAULT_ANSWERS, pvKwp: -1 }), /Moc paneli/);
  assert.throws(() => normalizeAnswers({ ...DEFAULT_ANSWERS, pvKwp: 'six' }), /Moc paneli/);
});

test('missing answers fall back to the default household, and duplicates are collapsed', () => {
  const answers = normalizeAnswers({ people: 2, appliances: ['washing', 'washing', 'dryer'] });
  assert.equal(answers.building, DEFAULT_ANSWERS.building);
  assert.equal(answers.pvKwp, 0);
  assert.deepEqual(answers.appliances, ['washing', 'dryer']);
  assert.match(describeAnswers(answers), /2 osoby/);
  assert.match(describeAnswers(DEFAULT_ANSWERS), /4 osoby/);
  assert.match(describeAnswers(DEFAULT_ANSWERS), /bez PV/);
});

test('the household line names what shapes the number and skips the defaults', () => {
  assert.equal(
    describeHousehold(DEFAULT_ANSWERS),
    '4 osoby · mieszkanie · ciepło systemowe · płyta elektryczna · pralka i zmywarka',
  );

  // Polish counts the people, not the number: 1 osoba, 2–4 osoby, 5 osób.
  assert.equal(describeHousehold({ ...DEFAULT_ANSWERS, people: 1 }).split(' · ')[0], '1 osoba');
  assert.equal(describeHousehold({ ...DEFAULT_ANSWERS, people: 5 }).split(' · ')[0], '5 osób');

  // A second heating system, a car, a roof and a third appliance all appear;
  // gas cooking and a house without them add nothing.
  assert.equal(
    describeHousehold({
      people: 3,
      building: 'house',
      heating: 'heatPump',
      hotWater: 'electric',
      cooking: 'gas',
      appliances: ['washing', 'dishwasher', 'dryer'],
      car: 'ev',
      pvKwp: 6,
    }),
    '3 osoby · dom · pompa ciepła · woda: bojler elektryczny · pralka, zmywarka i suszarka bębnowa · auto elektryczne · 6 kWp paneli',
  );

  // Hot water from the same source as the heating is one fact, not two.
  assert.doesNotMatch(describeHousehold({ ...DEFAULT_ANSWERS, hotWater: 'district' }), /woda/);
  assert.match(describeHousehold({ ...DEFAULT_ANSWERS, hotWater: 'heatPump' }), /woda: pompa ciepła/);
  assert.match(describeHousehold({ ...DEFAULT_ANSWERS, car: 'plugin' }), /hybryda plug-in/);
  assert.doesNotMatch(describeHousehold(DEFAULT_ANSWERS), /auto|paneli/);

  // The caption and the CLI's dump describe the same answers, so neither may
  // invent one: a household with no appliances says nothing about them.
  assert.doesNotMatch(describeHousehold({ ...DEFAULT_ANSWERS, appliances: [] }), /pralka|zmywarka/);
});

test('the dwelling area grows with the household and a house is larger than a flat', () => {
  assert.ok(dwellingArea(4, 'house') > dwellingArea(4, 'flat'));
  assert.ok(dwellingArea(5, 'flat') > dwellingArea(4, 'flat'));
  assert.ok(dwellingArea(4, 'flat') > 70 && dwellingArea(4, 'flat') < 90, 'a family of four in 70-90 m²');
});
