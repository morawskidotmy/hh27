/**
 * The year audit: one household against every tariff, and every tariff against
 * other households.
 *
 * This is the engine behind the report screen and `npm run audit`, so a number
 * on the page and a number in the terminal cannot drift apart. Two questions,
 * two functions:
 *
 * - `auditFor` prices one household under every tariff it can choose. It cannot
 *   change its distribution operator, so the ranking is within the operator it
 *   is on; the cheapest tariff in each other operator is reported separately, as
 *   information rather than as an option. Every figure is at unchanged
 *   consumption, and the report prints that assumption: a household that changes
 *   tariff also changes habits, which is arXiv:2202.05517's point.
 * - `fairnessFor` prices a fixed panel of representative households under each
 *   candidate tariff, so the report can say who a recommendation would hurt
 *   instead of recommending it blindly.
 *
 * Everything here is deterministic and computed from the bundled year, the
 * bundled tariff table and the bundled carbon series. No network, no clock.
 */

import { money } from './format.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from './profile.js';
import { billFor, resolveTariffs, zonesFor } from './tariff.js';

/**
 * A representative household for the fairness view: a label the report can
 * print and the answers behind it. The panel spans the two axes that decide
 * whether a zone tariff pays — how much of the year is winter heating, and
 * whether the evening peak is at home — plus the household sizes the generator
 * is anchored to.
 *
 * @typedef {object} PanelHousehold
 * @property {string} name   Polish label, short enough for a report line
 * @property {import('./profile.js').Answers} answers
 */

/** @type {PanelHousehold[]} */
export const FAIRNESS_PANEL = [
  { name: '1 osoba, mieszkanie', answers: { ...DEFAULT_ANSWERS, people: 1, appliances: ['washing'] } },
  { name: '2 osoby, mieszkanie', answers: { ...DEFAULT_ANSWERS, people: 2 } },
  { name: '4 osoby, mieszkanie', answers: { ...DEFAULT_ANSWERS, people: 4 } },
  { name: '5 osób, mieszkanie, gotowanie gazowe', answers: { ...DEFAULT_ANSWERS, people: 5, cooking: 'gas' } },
  {
    name: '2 osoby, dom, pompa ciepła',
    answers: { ...DEFAULT_ANSWERS, people: 2, building: 'house', heating: 'heatPump', hotWater: 'heatPump' },
  },
  {
    name: '4 osoby, dom, pompa ciepła, auto elektryczne',
    answers: { ...DEFAULT_ANSWERS, people: 4, building: 'house', heating: 'heatPump', hotWater: 'heatPump', car: 'ev' },
  },
  {
    name: '4 osoby, dom, grzejniki elektryczne',
    answers: { ...DEFAULT_ANSWERS, people: 4, building: 'house', heating: 'electric', hotWater: 'electric' },
  },
  {
    name: '5 osób, dom, pompa ciepła, PV 6 kWp',
    answers: { ...DEFAULT_ANSWERS, people: 5, building: 'house', heating: 'heatPump', hotWater: 'heatPump', pvKwp: 6 },
  },
];

/** The tariff groups a household can be on today, in the order the report lists them. */
export const CURRENT_GROUPS = ['G11', 'G12', 'G12w'];

/**
 * Two bills are "the same" when they differ by less than half a grosz, which is
 * float noise in a year of 35 040 products rather than a decision.
 */
const SAME = 0.005;

/**
 * The name a report prints for a tariff: the group and the seller's commercial
 * name, without the seller, because the operator line already names it.
 *
 * @param {import('./tariff.js').TariffOption} option
 * @returns {string}
 */
export function tariffName(option) {
  return option.groupName ? `${option.group} ${option.groupName}` : option.group;
}

/**
 * @typedef {object} AuditRow
 * @property {import('./tariff.js').TariffOption} option
 * @property {import('./tariff.js').Bill} bill
 * @property {number} delta     PLN gross against the current tariff, positive = dearer
 * @property {boolean} isCurrent
 * @property {boolean} isBest
 */

/**
 * @typedef {object} Audit
 * @property {string} operatorId
 * @property {string} operatorName
 * @property {string} currentGroup
 * @property {import('./profile.js').Answers} answers
 * @property {ReturnType<typeof profileFor>} profile
 * @property {number[]} kwhPerSlot
 * @property {number} annualKwh
 * @property {AuditRow} current
 * @property {AuditRow[]} rows      every tariff of this operator, cheapest first
 * @property {AuditRow} best
 * @property {number} saving        PLN gross a year, current minus best, never negative
 * @property {{operatorName: string, option: import('./tariff.js').TariffOption, bill: import('./tariff.js').Bill}[]} elsewhere
 * @property {string} headline      the one sentence the report leads with
 * @property {string} subline       the two bills behind it
 * @property {{kg: number, gPerKwh: number, method: string} | null} co2
 */

/**
 * Price one household under every tariff of one operator, and read the year's
 * emissions off the bundled carbon series.
 *
 * @param {object} input
 * @param {Partial<import('./profile.js').Answers>} input.answers
 * @param {any} input.data                      parsed `src/data/tariffs.json`
 * @param {string} [input.operatorId]           key in `data.operators`, default "tauron"
 * @param {string} [input.currentGroup]         the group the household is on today, default "G11"
 * @param {'singlePhase'|'threePhase'} [input.phases]
 * @param {number|null} [input.targetKwh]       scale the year to this total, as `--kwh` does
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} [input.timeline]
 * @param {{startUtc: number, values: number[]} | null} [input.carbon]  parsed carbon year
 * @returns {Audit}
 */
export function auditFor({
  answers,
  data,
  operatorId = 'tauron',
  currentGroup = 'G11',
  phases = 'singlePhase',
  targetKwh = null,
  timeline = profileYear(),
  carbon = null,
}) {
  const operator = operatorFor(data, operatorId);
  const { options, terms } = resolveTariffs(data);
  const mine = options.filter((option) => option.operatorName === operator.name);

  const profile = profileFor(answers, timeline);
  const kwhPerSlot = targetKwh === null ? profile.kwhPerSlot : scale(profile.kwhPerSlot, targetKwh / profile.annualKwh);
  const annualKwh = targetKwh === null ? profile.annualKwh : targetKwh;

  // One zone array per tariff: the bill is then a sum over slots.
  const billUnder = (kwh, option) =>
    billFor(kwh, timeline, option, terms, { phases, zones: zonesFor(option, timeline, kwh.length) });

  const bills = mine.map((option) => ({ option, bill: billUnder(kwhPerSlot, option) }));
  const today = bills.find((entry) => entry.option.group === currentGroup);
  if (today === undefined) {
    throw new Error(`${operator.name} nie ma taryfy ${currentGroup}`);
  }

  /** @type {AuditRow[]} */
  const rows = bills
    .map(({ option, bill }) => ({
      option,
      bill,
      delta: bill.gross - today.bill.gross,
      isCurrent: option.id === today.option.id,
      isBest: false,
    }))
    .sort((a, b) => a.bill.gross - b.bill.gross);
  rows[0].isBest = true;

  const current = rows.find((row) => row.isCurrent);
  const best = rows[0];
  const saving = Math.max(0, current.bill.gross - best.bill.gross);

  // A household cannot choose its operator, so this is information, not an
  // option: the cheapest tariff in each operator it is not on.
  const elsewhere = Object.entries(data.operators)
    .filter(([id, entry]) => id !== operatorId && entry.name !== operator.name)
    .map(([, entry]) => {
      const priced = options
        .filter((option) => option.operatorName === entry.name)
        .map((option) => ({ option, bill: billUnder(kwhPerSlot, option) }));
      return priced.sort((a, b) => a.bill.gross - b.bill.gross)[0];
    })
    .map((entry) => ({ operatorName: entry.option.operatorName, option: entry.option, bill: entry.bill }));

  return {
    operatorId,
    operatorName: operator.name,
    currentGroup,
    answers: profile.answers,
    profile,
    kwhPerSlot,
    annualKwh,
    current,
    rows,
    best,
    saving,
    elsewhere,
    ...sentenceFor({ best, current, saving, profile }),
    co2: carbon === null ? null : carbonOf(kwhPerSlot, timeline, carbon),
  };
}

/**
 * @typedef {object} FairnessRow
 * @property {import('./tariff.js').TariffOption} option
 * @property {number} better  panel households that would pay less
 * @property {number} worse   panel households that would pay more
 * @property {number} same    panel households whose bill would not move
 * @property {{name: string, extra: number}[]} hurts  the worse ones, dearest first
 */

/**
 * Which households a tariff would hurt, against the one the household is on.
 *
 * The panel is fixed and deterministic, and it is priced at unchanged
 * consumption for each of its households. That is the honest question: the
 * report should not recommend a tariff that raises somebody's bill without
 * saying so, and it should not claim a tariff is universally cheaper either.
 *
 * @param {object} input
 * @param {any} input.data
 * @param {string} [input.operatorId]
 * @param {string} [input.currentGroup]
 * @param {'singlePhase'|'threePhase'} [input.phases]
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} [input.timeline]
 * @param {{name: string, answers: import('./profile.js').Answers}[]} [input.panel]
 * @returns {{panelSize: number, rows: FairnessRow[]}}
 */
export function fairnessFor({
  data,
  operatorId = 'tauron',
  currentGroup = 'G11',
  phases = 'singlePhase',
  timeline = profileYear(),
  panel = FAIRNESS_PANEL,
}) {
  const operator = operatorFor(data, operatorId);
  const { options, terms } = resolveTariffs(data);
  const mine = options.filter((option) => option.operatorName === operator.name);
  const today = mine.find((option) => option.group === currentGroup);
  if (today === undefined) {
    throw new Error(`${operator.name} nie ma taryfy ${currentGroup}`);
  }

  const zones = new Map(mine.map((option) => [option.id, zonesFor(option, timeline, timeline.slots)]));
  const billUnder = (kwh, option) => billFor(kwh, timeline, option, terms, { phases, zones: zones.get(option.id) });

  const years = panel.map((household) => {
    const kwhPerSlot = profileFor(household.answers, timeline).kwhPerSlot;
    return { name: household.name, kwhPerSlot, today: billUnder(kwhPerSlot, today).gross };
  });

  /** @type {FairnessRow[]} */
  const rows = mine
    .map((option) => {
      /** @type {{name: string, extra: number}[]} */
      const hurts = [];
      let better = 0;
      let same = 0;

      for (const household of years) {
        const extra = billUnder(household.kwhPerSlot, option).gross - household.today;
        if (extra > SAME) hurts.push({ name: household.name, extra });
        else if (extra < -SAME) better++;
        else same++;
      }

      hurts.sort((a, b) => b.extra - a.extra);
      return { option, better, worse: hurts.length, same, hurts };
    })
    .sort((a, b) => a.option.group.localeCompare(b.option.group));

  return { panelSize: panel.length, rows };
}

/**
 * @param {any} data
 * @param {string} operatorId
 * @returns {any}
 */
function operatorFor(data, operatorId) {
  const operator = data.operators?.[operatorId];
  if (operator === undefined) {
    throw new Error(`nieznany operator „${operatorId}”`);
  }
  return operator;
}

/**
 * @param {number[]} values
 * @param {number} factor
 * @returns {number[]}
 */
function scale(values, factor) {
  return values.map((value) => value * factor);
}

/**
 * The year's emissions from the bundled carbon series, in kg CO₂eq, and the
 * average intensity per imported kWh.
 *
 * @param {number[]} kwhPerSlot
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} timeline
 * @param {{startUtc: number, values: number[]}} carbon
 * @returns {{kg: number, gPerKwh: number, method: string}}
 */
function carbonOf(kwhPerSlot, timeline, carbon) {
  if (carbon.startUtc !== timeline.startUtc) {
    throw new Error('the carbon series does not start on the profile timeline');
  }
  if (carbon.values.length < kwhPerSlot.length) {
    throw new Error(`the carbon series has ${carbon.values.length} slots for ${kwhPerSlot.length}`);
  }

  let grams = 0;
  let kwh = 0;
  for (let i = 0; i < kwhPerSlot.length; i++) {
    grams += kwhPerSlot[i] * carbon.values[i];
    kwh += kwhPerSlot[i];
  }

  return { kg: grams / 1000, gPerKwh: kwh > 0 ? grams / kwh : 0, method: CARBON_METHOD };
}

/**
 * The method paragraph the report shows one tap away. It names the two things a
 * juror would otherwise have to trust: an average rather than a marginal
 * emission, and a domestic mix without imports.
 */
const CARBON_METHOD = [
  'Szacunek: średnia intensywność emisji energii wytworzonej w Polsce w danym kwadransie,',
  'z miksem wytwórczym energy-charts.info i wskaźnikami cyklu życia (IPCC AR5, a dla węgla UNECE 2021).',
  'To nie jest emisja krańcowa: liczymy średnią tego, co pracowało, a nie to, która elektrownia',
  'wystartowałaby bez naszego prania. Import netto jest poza sumą, więc to miks krajowy.',
].join(' ');

/**
 * The one sentence the report leads with, and the two bills behind it.
 *
 * @param {object} input
 * @param {AuditRow} input.best
 * @param {AuditRow} input.current
 * @param {number} input.saving
 * @param {ReturnType<typeof profileFor>} input.profile
 * @returns {{headline: string, subline: string}}
 */
function sentenceFor({ best, current, saving, profile }) {
  const today = tariffName(current.option);
  const target = tariffName(best.option);
  const annual = money(current.bill.gross);
  const after = money(best.bill.gross);
  const pv =
    profile.pvUsedKwh > 0
      ? ` Liczby dotyczą tylko energii pobranej z sieci (${Math.round(profile.pvUsedKwh)} kWh z paneli zostaje w domu).`
      : '';

  if (saving < 0.01) {
    return {
      headline: `${today} jest najtańszą taryfą dla Twojego zużycia.`,
      subline: `${annual} brutto w roku, przy niezmienionym zużyciu.${pv}`,
    };
  }

  return {
    headline: `Na ${target} zapłacisz o ${money(saving)} mniej niż dziś na ${today}, przy niezmienionym zużyciu.`,
    subline: `${annual} → ${after} brutto w roku.${pv}`,
  };
}
