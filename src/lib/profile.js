/**
 * From eight answers to a year of quarter-hours.
 *
 * The audit needs one thing a questionnaire cannot ask directly: a consumption
 * figure for every quarter-hour of the year. This module builds that array by
 * describing the household as components that behave differently in time — a
 * fridge that never stops, a boiler that fires at seven, a heat pump that
 * follows the heating season, a car that charges when it comes home — and by
 * giving each component an annual budget taken from published appliance use.
 *
 * Two properties matter more than the exact numbers:
 *
 * - **The total is anchored to a published statistic.** GUS measured 2 000 kWh
 *   (median) and 2 578 kWh (mean) of electricity per household in 2024, and
 *   35.8 kWh per m² of dwelling in a city against 25.1 in a house. A flat
 *   reference of `900 + 480 × persons` reproduces the 2 000 kWh median at the
 *   average Polish household of 2.3 persons; `referenceKwh` adds the quarter a
 *   house needs for its extra area and services. `test/profile.test.js` keeps
 *   the generated year within 15% of that reference for every household size
 *   and both building types, so a wrong budget fails the suite rather than
 *   quietly moving every bill in the product.
 * - **The shape is a model, not a measurement.** It is labelled as one wherever
 *   it appears, and the meter import in `PLAN.md` is the way to replace it with
 *   a real one.
 *
 * Everything is deterministic: the same answers give the same 35 040 values on
 * every machine, because the shapes are tables and the calendar is
 * `warsaw.js`, not the host's clock or timezone database.
 */

import { calendarFor } from './calendar.js';
import { localDateKey, utcFromLocal } from './warsaw.js';

/**
 * The years `profileFor` has built, keyed by the answers and the timeline: the
 * page asks for the same household several times in a row.
 *
 * @type {Map<string, ReturnType<typeof profileFor>>}
 */
const profiles = new Map();

/** Minutes covered by one slot of the bundled timeline. */
export const STEP_MINUTES = 15;

const SLOTS_PER_DAY = (24 * 60) / STEP_MINUTES;

/**
 * The eight questions the interface asks, in order. The options are the values
 * `normalizeAnswers` accepts; the labels are the Polish copy the page renders.
 *
 * @typedef {object} Question
 * @property {string} id
 * @property {string} label
 * @property {string} [help]
 * @property {'choice'|'multi'} kind
 * @property {{value: string|number, label: string}[]} options
 */

/** @type {Question[]} */
export const QUESTIONS = [
  {
    id: 'people',
    label: 'Ile osób mieszka w domu?',
    help: 'Więcej osób to więcej ciepłej wody, gotowania i prania.',
    kind: 'choice',
    options: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })),
  },
  {
    id: 'building',
    label: 'Mieszkanie czy dom?',
    help: 'Dom ma większą powierzchnię, pompę obiegową i zwykle więcej oświetlenia.',
    kind: 'choice',
    options: [
      { value: 'flat', label: 'Mieszkanie' },
      { value: 'house', label: 'Dom' },
    ],
  },
  {
    id: 'heating',
    label: 'Czym ogrzewasz dom?',
    kind: 'choice',
    options: [
      { value: 'district', label: 'Ciepło systemowe' },
      { value: 'gas', label: 'Kocioł gazowy' },
      { value: 'heatPump', label: 'Pompa ciepła' },
      { value: 'electric', label: 'Grzejniki elektryczne' },
    ],
  },
  {
    id: 'hotWater',
    label: 'Czym podgrzewasz wodę?',
    kind: 'choice',
    options: [
      { value: 'district', label: 'Ciepło systemowe' },
      { value: 'gas', label: 'Kocioł gazowy' },
      { value: 'electric', label: 'Bojler elektryczny' },
      { value: 'heatPump', label: 'Pompa ciepła' },
    ],
  },
  {
    id: 'cooking',
    label: 'Na czym gotujesz?',
    help: 'Płyta indukcyjna i piekarnik to często kilkaset kilowatogodzin w roku.',
    kind: 'choice',
    options: [
      { value: 'gas', label: 'Gaz' },
      { value: 'electric', label: 'Płyta elektryczna lub indukcyjna' },
    ],
  },
  {
    id: 'appliances',
    label: 'Co jeszcze działa na prąd?',
    kind: 'multi',
    options: [
      { value: 'washing', label: 'Pralka' },
      { value: 'dishwasher', label: 'Zmywarka' },
      { value: 'dryer', label: 'Suszarka bębnowa' },
      { value: 'airConditioning', label: 'Klimatyzacja' },
    ],
  },
  {
    id: 'car',
    label: 'Masz samochód na prąd?',
    kind: 'choice',
    options: [
      { value: 'none', label: 'Nie' },
      { value: 'plugin', label: 'Hybryda plug-in' },
      { value: 'ev', label: 'Elektryczny' },
    ],
  },
  {
    id: 'pvKwp',
    label: 'Moc paneli fotowoltaicznych',
    help: 'Panele zmniejszają pobór z sieci w słoneczne godziny; nadwyżki nie są tu rozliczane.',
    kind: 'choice',
    options: [
      { value: 0, label: 'Brak' },
      { value: 2, label: '2 kWp' },
      { value: 4, label: '4 kWp' },
      { value: 6, label: '6 kWp' },
      { value: 10, label: '10 kWp' },
    ],
  },
];

/**
 * The household of the first persona in `docs/CONCEPT.md`: a family of four in
 * a block, district heat and hot water, an electric hob, a washing machine and
 * a dishwasher, no car and no panels.
 *
 * @type {Answers}
 */
export const DEFAULT_ANSWERS = Object.freeze({
  people: 4,
  building: 'flat',
  heating: 'district',
  hotWater: 'district',
  cooking: 'electric',
  appliances: Object.freeze(['washing', 'dishwasher']),
  car: 'none',
  pvKwp: 0,
});

/**
 * @typedef {object} Answers
 * @property {number} people        1-8
 * @property {'flat'|'house'} building
 * @property {'district'|'gas'|'heatPump'|'electric'} heating
 * @property {'district'|'gas'|'electric'|'heatPump'} hotWater
 * @property {'gas'|'electric'} cooking
 * @property {string[]} appliances  any of washing, dishwasher, dryer, airConditioning
 * @property {'none'|'plugin'|'ev'} car
 * @property {number} pvKwp         0-30
 */

/** The values each closed question accepts. */
const CHOICES = {
  building: ['flat', 'house'],
  heating: ['district', 'gas', 'heatPump', 'electric'],
  hotWater: ['district', 'gas', 'electric', 'heatPump'],
  cooking: ['gas', 'electric'],
  car: ['none', 'plugin', 'ev'],
  appliances: ['washing', 'dishwasher', 'dryer', 'airConditioning'],
};

const QUESTION_LABEL = new Map(QUESTIONS.map((question) => [question.id, question.label]));

/**
 * Check the answers and fill in anything missing. Errors are Polish and name
 * the question, because they end up next to a form field rather than in a log.
 *
 * @param {Partial<Answers>} [input]
 * @returns {Answers}
 */
export function normalizeAnswers(input = {}) {
  /** @type {Answers} */
  const answers = {
    people: input.people ?? DEFAULT_ANSWERS.people,
    building: input.building ?? DEFAULT_ANSWERS.building,
    heating: input.heating ?? DEFAULT_ANSWERS.heating,
    hotWater: input.hotWater ?? DEFAULT_ANSWERS.hotWater,
    cooking: input.cooking ?? DEFAULT_ANSWERS.cooking,
    appliances: [...(input.appliances ?? DEFAULT_ANSWERS.appliances)],
    car: input.car ?? DEFAULT_ANSWERS.car,
    pvKwp: input.pvKwp ?? DEFAULT_ANSWERS.pvKwp,
  };

  if (!Number.isInteger(answers.people) || answers.people < 1 || answers.people > 8) {
    throw new Error(`${QUESTION_LABEL.get('people')}: podaj liczbę od 1 do 8`);
  }

  for (const [id, allowed] of Object.entries(CHOICES)) {
    if (id === 'appliances') continue;
    if (!allowed.includes(/** @type {string} */ (answers[id]))) {
      throw new Error(`${QUESTION_LABEL.get(id)}: nieznana odpowiedź „${answers[id]}”`);
    }
  }

  for (const appliance of answers.appliances) {
    if (!CHOICES.appliances.includes(appliance)) {
      throw new Error(`${QUESTION_LABEL.get('appliances')}: nieznane urządzenie „${appliance}”`);
    }
  }
  answers.appliances = [...new Set(answers.appliances)];

  if (typeof answers.pvKwp !== 'number' || !Number.isFinite(answers.pvKwp) || answers.pvKwp < 0 || answers.pvKwp > 30) {
    throw new Error(`${QUESTION_LABEL.get('pvKwp')}: podaj moc od 0 do 30 kWp`);
  }

  return answers;
}

/**
 * Floor area the answers imply, in m². A one-person flat is about 33 m² and a
 * four-person flat about 78, close to the Polish housing stock; a house is
 * larger, which is what makes it use more electricity at the same intensity.
 *
 * @param {number} people
 * @param {'flat'|'house'} building
 * @returns {number}
 */
export function dwellingArea(people, building) {
  return building === 'house' ? 30 + 27 * people : 18 + 15 * people;
}

/**
 * The annual consumption a household of this size typically has, in kWh, from
 * GUS's survey of 2024: 2 000 kWh is the median household at 2.3 persons and
 * 2 578 the mean, so a flat is `900 + 480 × persons`. GUS measures 25.1 kWh per
 * m² in a house against 35.8 in a city flat on a larger floor area, which makes
 * a house about a quarter heavier.
 *
 * This is the figure the generated year is checked against, not a target the
 * generator aims at: a household that heats water or rooms with electricity,
 * or drives an electric car, legitimately sits far above it.
 *
 * @param {Partial<Answers>} input
 * @returns {number} kWh per year
 */
export function referenceKwh(input) {
  const answers = normalizeAnswers(input);
  const flat = 900 + 480 * answers.people;
  return answers.building === 'house' ? Math.round(flat * 1.25) : flat;
}

/**
 * The bundled year as a timeline: local 1 January 00:00 to the next year, one
 * quarter-hour per slot. Slot *i* is the same quarter-hour as in
 * `prices-2025.csv`, which `test/profile.test.js` asserts rather than assumes.
 *
 * @param {number} [year]
 * @returns {{startUtc: number, stepMinutes: number, slots: number}}
 */
export function profileYear(year = 2025) {
  return { startUtc: utcFromLocal(`${year}-01-01`), stepMinutes: STEP_MINUTES, slots: daysInYear(year) * SLOTS_PER_DAY };
}

/**
 * @param {number} year
 * @returns {number}
 */
function daysInYear(year) {
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
}

/**
 * Relative activity by local hour. A working day has a breakfast bump, a quiet
 * afternoon and a high evening; a free day spreads the same energy over more
 * hours, which is why the evening peak of a household that is home all day is
 * lower and wider.
 */
const HOME_WORKDAY = [
  0.55, 0.42, 0.38, 0.38, 0.42, 0.62, 1.1, 1.45, 1.0, 0.72, 0.65, 0.65,
  0.7, 0.65, 0.62, 0.66, 0.85, 1.25, 1.7, 1.95, 1.85, 1.55, 1.1, 0.75,
];
const HOME_FREE = [
  0.62, 0.48, 0.42, 0.4, 0.42, 0.48, 0.62, 0.85, 1.1, 1.3, 1.45, 1.5,
  1.5, 1.42, 1.28, 1.18, 1.15, 1.3, 1.55, 1.8, 1.75, 1.55, 1.2, 0.88,
];

/** Hot water is drawn in the morning and again in the evening. */
const WATER_WORKDAY = [
  0.05, 0.03, 0.03, 0.03, 0.05, 0.25, 1.2, 1.6, 0.6, 0.3, 0.25, 0.25,
  0.3, 0.25, 0.25, 0.3, 0.45, 0.7, 1.1, 1.3, 1.05, 0.75, 0.35, 0.1,
];
const WATER_FREE = [
  0.1, 0.05, 0.04, 0.04, 0.05, 0.15, 0.55, 1.1, 1.5, 1.2, 0.7, 0.55,
  0.55, 0.5, 0.45, 0.45, 0.55, 0.75, 1.05, 1.25, 1.15, 0.85, 0.45, 0.2,
];

/**
 * A heated building loses heat all night and is warmed again in the morning and
 * for the evening, which is the shape a heat pump follows when it runs on a
 * curve rather than on a thermostat.
 */
const HEAT_HOUR = [
  1.0, 0.95, 0.9, 0.9, 0.95, 1.1, 1.35, 1.4, 1.25, 1.05, 0.95, 0.9,
  0.9, 0.9, 0.95, 1.05, 1.2, 1.35, 1.45, 1.45, 1.35, 1.2, 1.1, 1.0,
];

/** Share of a year's space heating that falls in each month. Sums to 1. */
const HEAT_MONTH = [
  0.165, 0.155, 0.14, 0.09, 0.045, 0.01, 0.002, 0.002, 0.03, 0.09, 0.13, 0.141,
];
const COLDEST_MONTH = Math.max(...HEAT_MONTH);

/** Hours of daylight at the middle of each month in central Poland. */
const DAYLIGHT_HOURS = [8.2, 9.9, 11.9, 13.9, 15.6, 16.5, 16.1, 14.6, 12.6, 10.5, 8.7, 7.9];

/** Share of a year's PV production in each month, a south-facing roof. Sums to 1. */
const SOLAR_MONTH = [
  0.025, 0.043, 0.08, 0.112, 0.133, 0.134, 0.128, 0.117, 0.096, 0.069, 0.037, 0.026,
];

/**
 * Annual electricity of a typical appliance or habit, in kWh. Every figure is a
 * stated assumption, not a measurement: the comment gives the arithmetic behind
 * it, so a reader can disagree with the number and change it in one place.
 */
const BUDGET = {
  /** A 300 l fridge-freezer at 0.77 kWh a day. */
  fridgeFreezer: 280,
  /** Router, clocks, chargers, ~14 W around the clock. */
  standby: 120,
  /** Lighting the rooms of one dwelling. */
  lighting: 150,
  /** Kettle, vacuum, iron, microwave, hairdryer: the small loads nobody lists. */
  smallAppliances: 350,
  /** Circulation pump, garage and exterior lighting, only in a house. */
  houseServices: 200,
  /** A house lights more rooms, and a person adds one. */
  houseLighting: 200,
  houseLightingPerPerson: 40,
  lightingPerPerson: 30,
  /** Phone, laptop and a share of the television: ~0.41 kWh a day. */
  electronicsPerPerson: 150,
  /** Hob, oven and kettle for one more person: ~0.6 kWh a day. */
  cookingPerPerson: 220,
  /** One wash a week at 0.9 kWh. */
  washingPerPerson: 55,
  /** 0.8 dishwasher cycles a week at 1.0 kWh. */
  dishwasherPerPerson: 40,
  /** 0.8 dryer cycles a week at 2.4 kWh. */
  dryerPerPerson: 100,
  /** A summer of cooling in a flat, and more in a house. */
  airConditioningFlat: 350,
  airConditioningHouse: 500,
  /** 30 litres a person a day, 10 → 55 °C, is 1.57 kWh of heat. */
  hotWaterPerPerson: 573,
  /** Standing losses of a cylinder. */
  hotWaterLosses: 0.15,
  /** A heat pump water heater delivers about three times the electricity. */
  heatPumpCop: 3,
  /** 85 kWh of heat per m² a year in a house, 60 in a better-insulated flat. */
  heatDemandPerM2: { flat: 60, house: 85 },
  /** A modern air-source heat pump over a heating season. */
  heatPumpScop: 3.2,
  /** Resistance heating is essentially all of the heat. */
  resistanceEfficiency: 0.99,
  /** 12 000 km at 18 kWh/100 km. */
  evKwh: 2160,
  /** 4 000 km of electric driving at 20 kWh/100 km. */
  pluginKwh: 800,
  /** kWh a year from one kWp of panels in Poland. */
  pvYieldPerKwp: 1000,
};

/**
 * The annual budgets the answers imply, in kWh, split the way the interface
 * explains them.
 *
 * @param {Answers} answers
 * @returns {{home: number, water: number, heating: number, car: number, appliances: number}}
 */
function budgets(answers) {
  const house = answers.building === 'house';
  const { people } = answers;
  const has = (id) => answers.appliances.includes(id);

  const home =
    BUDGET.fridgeFreezer +
    BUDGET.standby +
    BUDGET.smallAppliances +
    (house ? BUDGET.houseServices + BUDGET.houseLighting : BUDGET.lighting) +
    people * (house ? BUDGET.houseLightingPerPerson : BUDGET.lightingPerPerson) +
    people * BUDGET.electronicsPerPerson +
    (answers.cooking === 'electric' ? people * BUDGET.cookingPerPerson : 0);

  const hotWater = people * BUDGET.hotWaterPerPerson;
  const water =
    answers.hotWater === 'electric'
      ? hotWater * (1 + BUDGET.hotWaterLosses)
      : answers.hotWater === 'heatPump'
        ? (hotWater * (1 + BUDGET.hotWaterLosses)) / BUDGET.heatPumpCop
        : 0;

  const heatDemand = dwellingArea(people, answers.building) * BUDGET.heatDemandPerM2[answers.building];
  const heating =
    answers.heating === 'heatPump'
      ? heatDemand / BUDGET.heatPumpScop
      : answers.heating === 'electric'
        ? heatDemand / BUDGET.resistanceEfficiency
        : 0;

  const car = answers.car === 'ev' ? BUDGET.evKwh : answers.car === 'plugin' ? BUDGET.pluginKwh : 0;

  const appliances =
    (has('washing') ? people * BUDGET.washingPerPerson : 0) +
    (has('dishwasher') ? people * BUDGET.dishwasherPerPerson : 0) +
    (has('dryer') ? people * BUDGET.dryerPerPerson : 0) +
    (has('airConditioning') ? (house ? BUDGET.airConditioningHouse : BUDGET.airConditioningFlat) : 0);

  return { home, water, heating, car, appliances };
}

/**
 * The day of the week of a local date, 0 = Sunday.
 * @param {string} dateKey
 * @returns {number}
 */
/**
 * Relative production of one hour of one month, a clear-sky bell over the
 * daylight hours. The month table already carries the seasonal yield, so this
 * only shapes the day.
 *
 * @param {number} month 1-12
 * @param {number} hour 0-23
 * @returns {number}
 */
function solarHourWeight(month, hour) {
  const daylight = DAYLIGHT_HOURS[month - 1];
  const sunrise = 12 - daylight / 2;
  const x = (hour + 0.5 - sunrise) / daylight;
  if (x <= 0 || x >= 1) return 0;
  return SOLAR_MONTH[month - 1] * Math.sin(Math.PI * x) ** 1.5;
}

/**
 * The sum of `solarHourWeight` over every quarter-hour of a year, which is what
 * turns a slot's weight into kilowatt-hours: the model's own year divides by it
 * once (`perSolarWeight` in `buildProfile`), and a single day needs the same
 * divisor without the 35 040 slots in front of it.
 *
 * The two clock-change days cancel out — March loses four slots and October
 * gains four, and both are in the night, where the weight is zero — so a year of
 * weights is 365 days of them.
 *
 * @returns {number}
 */
let solarWeightOfYear = 0;
function solarYearWeight() {
  if (solarWeightOfYear === 0) {
    for (let month = 1; month <= 12; month++) {
      const days = new Date(Date.UTC(2025, month, 0)).getUTCDate();
      let day = 0;
      for (let hour = 0; hour < 24; hour++) day += solarHourWeight(month, hour);
      solarWeightOfYear += days * 4 * day;
    }
  }
  return solarWeightOfYear;
}

/**
 * What the roof produces on one local day, in kWh per quarter-hour.
 *
 * The year model gives every quarter-hour of a month the same relative weight,
 * so a day of that month is the month's share of the annual yield shaped by the
 * same clear-sky bell: a slot is its hour's weight times `pvKwp × 1000 kWh`
 * divided by the year's weight. Summed over a year this is exactly
 * `pvKwp × 1000 kWh`, which `test/roofday.test.js` checks, so the day card and
 * the year plan cannot disagree about how much a roof makes.
 *
 * The day's own clock decides the slots, so a clock-change day has 92 or 100
 * quarter-hours and the repeated hour carries half of each slot's energy: an
 * hour of sun makes an hour of kilowatt-hours however many slots the clock
 * gives it.
 *
 * @param {object} input
 * @param {string} input.date   the local day, "YYYY-MM-DD"
 * @param {import('./dayclock.js').DayClock} input.clock the day's own clock
 * @param {number} input.pvKwp  installed peak power
 * @returns {number[]} kWh per slot
 */
export function pvProductionFor({ date, clock, pvKwp }) {
  const slots = clock.slots;
  if (!(pvKwp > 0)) return new Array(slots).fill(0);
  const month = Number(date.slice(5, 7));
  if (!(month >= 1 && month <= 12)) throw new Error(`not a local date: ${date}`);

  // How many slots the day's clock gives each hour: four on a normal day, eight
  // in the hour that happens twice, none in the one that does not happen.
  const hours = new Array(slots);
  const count = new Map();
  for (let i = 0; i < slots; i++) {
    const hour = Number(clock.label(i).slice(0, 2));
    hours[i] = hour;
    count.set(hour, (count.get(hour) ?? 0) + 1);
  }

  const perWeight = (pvKwp * BUDGET.pvYieldPerKwp) / solarYearWeight();
  return hours.map((hour) => (solarHourWeight(month, hour) * perWeight * 4) / count.get(hour));
}

/**
 * A year of quarter-hours for one household.
 *
 * @param {Partial<Answers>} input
 * @param {{startUtc: number, stepMinutes: number, slots: number}} [timeline]
 * @returns {{
 *   answers: Answers,
 *   kwhPerSlot: number[],
 *   annualKwh: number,
 *   consumptionKwh: number,
 *   pvUsedKwh: number,
 *   pvExportedKwh: number,
 *   referenceKwh: number,
 *   byComponent: {home: number, water: number, heating: number, car: number, appliances: number},
 *   byMonth: number[],
 *   byHour: number[],
 *   peakHour: number,
 *   winterSummerRatio: number,
 * }}
 */
export function profileFor(input, timeline = profileYear()) {
  const answers = normalizeAnswers(input);
  const { startUtc, stepMinutes, slots } = timeline;

  if (!Number.isInteger(slots) || slots <= 0) throw new Error('timeline.slots must be a positive integer');
  if (!Number.isInteger(stepMinutes) || stepMinutes <= 0 || 60 % stepMinutes !== 0) {
    throw new Error('timeline.stepMinutes must divide an hour');
  }

  // A year costs about eighteen milliseconds and the page asks for the same
  // household several times in a row — the audit, the plan's background, the
  // forecast — so the answer is kept, keyed by the answers and the timeline. The
  // arrays are shared and must be read, not written; nothing in the product
  // writes into a profile, and `measuredProfile` returns a new object.
  const key = `${answers.people}|${answers.building}|${answers.heating}|${answers.hotWater}|${answers.cooking}|${[
    ...answers.appliances,
  ]
    .sort()
    .join(',')}|${answers.car}|${answers.pvKwp}|${startUtc}|${stepMinutes}|${slots}`;
  const cached = profiles.get(key);
  if (cached !== undefined) return cached;
  const profile = buildProfile(answers, timeline);
  if (profiles.size >= 6) profiles.delete(profiles.keys().next().value);
  profiles.set(key, profile);
  return profile;
}

/**
 * The year itself, without the cache in front of it.
 *
 * @param {Answers} answers
 * @param {{startUtc: number, stepMinutes: number, slots: number}} timeline
 * @returns {ReturnType<typeof profileFor>}
 */
function buildProfile(answers, timeline) {
  const { startUtc, stepMinutes, slots } = timeline;

  const calendar = calendarFor(timeline, slots);
  const budget = budgets(answers);
  // The budgets are annual. A caller that hands in a day gets a day's share of
  // them rather than a year's energy in 96 slots; the shape is then normalised
  // over the slots it was given, which is why the product always passes a year.
  const days = (slots * stepMinutes) / (24 * 60);
  const yearScale = days / daysInYear(Number(localDateKey(startUtc).slice(0, 4)));
  for (const key of Object.keys(budget)) budget[key] *= yearScale;

  const hasHeat = budget.heating > 0;
  const hasWater = budget.water > 0;
  const hasCar = budget.car > 0;
  const hasLaundry =
    answers.appliances.includes('washing') ||
    answers.appliances.includes('dishwasher') ||
    answers.appliances.includes('dryer') ||
    answers.appliances.includes('airConditioning');

  /** Relative weight of each component in each slot. */
  const weight = {
    home: new Float64Array(slots),
    water: new Float64Array(slots),
    heating: new Float64Array(slots),
    car: new Float64Array(slots),
    appliances: new Float64Array(slots),
  };
  const solar = new Float64Array(slots);

  for (let i = 0; i < slots; i++) {
    const hour = Math.floor(calendar.minutes[i] / 60);
    const month = calendar.month[i];
    const free = calendar.free[i] === 1;
    const weekday = calendar.weekday[i];
    const cold = HEAT_MONTH[month - 1] / COLDEST_MONTH;

    // Winter is darker and the household is indoors more.
    weight.home[i] = (free ? HOME_FREE[hour] : HOME_WORKDAY[hour]) * (1 + 0.25 * cold);

    if (hasWater) weight.water[i] = (free ? WATER_FREE[hour] : WATER_WORKDAY[hour]) * (1 + 0.2 * cold);
    if (hasHeat) weight.heating[i] = HEAT_HOUR[hour] * HEAT_MONTH[month - 1];

    if (hasCar) {
      // The car is plugged in when it comes home: the evening on a working day,
      // midday on a free one. This is the behaviour the audit keeps fixed, and
      // the one the scheduler is meant to move.
      const plugged = free ? hour >= 12 && hour < 16 : hour >= 18 && hour < 22;
      if (plugged) weight.car[i] = 1;
    }

    if (hasLaundry) {
      const washingDay = weekday === 1 || weekday === 3 || weekday === 5;
      const washingHour = (washingDay && hour >= 19 && hour < 21) || (weekday === 6 && hour >= 11 && hour < 13);
      if (answers.appliances.includes('washing') && washingHour) weight.appliances[i] += 1;
      if (answers.appliances.includes('dishwasher') && hour >= 20 && hour < 22) weight.appliances[i] += 1;
      if (answers.appliances.includes('dryer') && washingDay && hour >= 21 && hour < 23) weight.appliances[i] += 1;
      if (answers.appliances.includes('airConditioning') && month >= 6 && month <= 8 && hour >= 14 && hour < 23) {
        weight.appliances[i] += 1;
      }
    }

    if (answers.pvKwp > 0) solar[i] = solarHourWeight(month, hour);
  }

  /** Total weight of a component, used to turn its budget into kWh per slot. */
  const total = {
    home: 0,
    water: 0,
    heating: 0,
    car: 0,
    appliances: 0,
  };
  for (const key of Object.keys(total)) {
    let sum = 0;
    for (let i = 0; i < slots; i++) sum += weight[key][i];
    total[key] = sum;
  }

  let solarTotal = 0;
  for (let i = 0; i < slots; i++) solarTotal += solar[i];
  const perSolarWeight = solarTotal > 0 ? (answers.pvKwp * BUDGET.pvYieldPerKwp) / solarTotal : 0;

  const kwhPerSlot = new Array(slots);
  // What the roof produces beyond what this house draws, quarter-hour by
  // quarter-hour. `kwhPerSlot` is the imported energy, so the surplus is the
  // exported energy: production a household could have used and did not. The
  // plan reads it as the free energy a cycle may move into (`plan-year.js`).
  const pvSurplusKwh = new Float64Array(slots);
  const byMonth = new Array(12).fill(0);
  const byHour = new Array(24).fill(0);
  let consumptionKwh = 0;
  let pvUsedKwh = 0;
  let pvExportedKwh = 0;

  // The components with a budget, and the kWh each slot of weight is worth.
  // Hoisted out of the loop: `Object.keys` per slot allocates an array per
  // quarter-hour, which is most of the cost of building a year.
  const components = Object.keys(total).filter((key) => total[key] > 0);
  const kwhPerWeight = components.map((key) => budget[key] / total[key]);

  for (let i = 0; i < slots; i++) {
    let consumption = 0;
    for (let c = 0; c < components.length; c++) {
      consumption += weight[components[c]][i] * kwhPerWeight[c];
    }

    const produced = solar[i] * perSolarWeight;
    const used = Math.min(produced, consumption);
    const imported = consumption - used;

    kwhPerSlot[i] = imported;
    pvSurplusKwh[i] = produced - used;
    consumptionKwh += consumption;
    pvUsedKwh += used;
    pvExportedKwh += produced - used;

    byMonth[calendar.month[i] - 1] += imported;
    byHour[Math.floor(calendar.minutes[i] / 60)] += imported;
  }

  let peakHour = 0;
  for (let hour = 1; hour < 24; hour++) if (byHour[hour] > byHour[peakHour]) peakHour = hour;

  // Winter against summer, as a mean day, so the two halves of the year are
  // compared on the same footing whatever their length.
  const winter = byMonth[11] + byMonth[0] + byMonth[1];
  const summer = byMonth[5] + byMonth[6] + byMonth[7];
  const winterSummerRatio = summer > 0 ? winter / summer : Infinity;

  return {
    answers,
    kwhPerSlot,
    pvSurplusKwh,
    annualKwh: kwhPerSlot.reduce((sum, value) => sum + value, 0),
    consumptionKwh,
    pvUsedKwh,
    pvExportedKwh,
    referenceKwh: referenceKwh(answers),
    byComponent: budget,
    byMonth,
    byHour,
    peakHour,
    winterSummerRatio,
  };
}

/**
 * The answers as one Polish sentence, for the CLI and for a summary line.
 *
 * @param {Partial<Answers>} input
 * @returns {string}
 */
export function describeAnswers(input) {
  const answers = normalizeAnswers(input);
  const label = (id, value) => {
    const question = QUESTIONS.find((candidate) => candidate.id === id);
    const option = question?.options.find((candidate) => candidate.value === value);
    return option?.label ?? String(value);
  };

  const appliances = answers.appliances.map((id) => label('appliances', id).toLowerCase());
  const parts = [
    `${answers.people} ${answers.people === 1 ? 'osoba' : answers.people < 5 ? 'osoby' : 'osób'}`,
    label('building', answers.building).toLowerCase(),
    `ogrzewanie: ${label('heating', answers.heating).toLowerCase()}`,
    `woda: ${label('hotWater', answers.hotWater).toLowerCase()}`,
    `gotowanie: ${label('cooking', answers.cooking).toLowerCase()}`,
    appliances.length > 0 ? appliances.join(', ') : 'bez pralki i zmywarki',
    answers.car === 'none' ? 'bez auta na prąd' : answers.car === 'ev' ? 'auto elektryczne' : 'hybryda plug-in',
    answers.pvKwp > 0 ? `PV ${answers.pvKwp} kWp` : 'bez PV',
  ];

  return `${parts.join(' · ')}.`;
}

/** Polish "a, b i c": the last two join with a word, not a comma. */
const joinPolish = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} i ${items[items.length - 1]}`;

/**
 * The same answers as a caption for the report: what the house is, without the
 * defaults.
 *
 * `describeAnswers` is the CLI's dump and names everything, including what is
 * absent ("bez auta na prąd", "bez PV"). On the page the line sits under the
 * headline the report leads with, so it carries only the answers that shape the
 * number — a hot water system is named only when it is not the heating one, and
 * a car or a roof only when there is one.
 *
 * @param {Partial<Answers>} input
 * @returns {string}
 */
export function describeHousehold(input) {
  const answers = normalizeAnswers(input);
  const label = (id, value) => {
    const question = QUESTIONS.find((candidate) => candidate.id === id);
    const option = question?.options.find((candidate) => candidate.value === value);
    return (option?.label ?? String(value)).toLowerCase();
  };

  const people = `${answers.people} ${answers.people === 1 ? 'osoba' : answers.people < 5 ? 'osoby' : 'osób'}`;
  const parts = [people, label('building', answers.building), label('heating', answers.heating)];

  if (answers.hotWater !== answers.heating) parts.push(`woda: ${label('hotWater', answers.hotWater)}`);
  // The label the questionnaire prints is "Płyta elektryczna lub indukcyjna",
  // which is a whole line on its own; the report only needs to know it is electric.
  if (answers.cooking === 'electric') parts.push('płyta elektryczna');

  const appliances = answers.appliances.map((id) => label('appliances', id));
  if (appliances.length > 0) parts.push(joinPolish(appliances));

  if (answers.car === 'ev') parts.push('auto elektryczne');
  else if (answers.car === 'plugin') parts.push('hybryda plug-in');

  if (answers.pvKwp > 0) parts.push(`${answers.pvKwp} kWp paneli`);

  return parts.join(' · ');
}
