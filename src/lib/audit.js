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
 *   tariff also changes habits, which is arXiv:2202.05517's point. Given the
 *   bundled price year, the ranking also carries the seller's dynamic contract,
 *   priced slot by slot off the exchange — the one tariff where the household's
 *   own shape, rather than the price list, decides the bill.
 * - `fairnessFor` prices a fixed panel of representative households under each
 *   candidate tariff, so the report can say who a recommendation would hurt
 *   instead of recommending it blindly.
 *
 * Everything here is deterministic and computed from the bundled year, the
 * bundled tariff table and the bundled carbon series. No network, no clock.
 */

import { money, num } from './format.js';
import { kwhByClass } from './compass.js';
import { measuredProfile, meterYear } from './meter.js';
import { hourlyAveraged, priceStats } from './prices.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from './profile.js';
import { billFor, dynamicOptionFor, g14OptionFor, resolveTariffs, tariffName, zonesFor } from './tariff.js';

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
 * What the dynamic contract adds to a report: the bill it would produce, and
 * the two things a reader needs in order to trust it — how far the household's
 * own average price sits from the year's, and how much the contract's hourly
 * settlement moves the figure.
 *
 * @typedef {object} DynamicView
 * @property {import('./tariff.js').TariffOption} option
 * @property {import('./tariff.js').Bill} bill
 * @property {string} indexLabel              the index the price follows
 * @property {number} markupPlnPerKwh         the seller's addition, netto
 * @property {number} averageIndexPlnPerMwh   the household's own weighted average index
 * @property {number} yearAveragePlnPerMwh    the arithmetic mean of the bundled year
 * @property {number} kwhAtNegativePrice      kWh taken while the index was below zero
 * @property {number} floorExtra              PLN the cennik's minimum price added, 0 on this year
 * @property {number} hourlyGross             the same bill settled hourly
 * @property {number} resolutionDiff          PLN between the two settlements
 */

/**
 * The dynamic cennik billed on the compass-driven group (G14dynamic), which is
 * the only tariff whose network charge depends on when the household uses
 * electricity rather than on the clock.
 *
 * @typedef {object} CompassView
 * @property {import('./tariff.js').TariffOption} option
 * @property {import('./tariff.js').Bill} bill
 * @property {{id: string, label: string, kwh: number, share: number}[]} classes  the household's kWh per class
 * @property {number} deltaVsNetworkGroup  PLN gross against the same energy on the current network group
 * @property {number} shareAbove           share of the household's kWh in S3 and S4
 */

/**
 * Two bills are "the same" when they differ by less than half a grosz, which is
 * float noise in a year of 35 040 products rather than a decision.
 */
const SAME = 0.005;

/**
 * The bundled price year as a slot series, refusing one that is not on the
 * profile's timeline. A dynamic bill priced against a series that starts
 * somewhere else would be a plausible-looking number with every hour wrong.
 *
 * @param {{startUtc: number, values: number[]}} priceYear
 * @param {{startUtc: number}} timeline
 * @returns {number[]}
 */
function indexOf(priceYear, timeline) {
  if (priceYear.startUtc !== timeline.startUtc) {
    throw new Error('the price year does not start on the profile timeline');
  }
  return priceYear.values;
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
 * @property {import('./meter.js').MeterYear | null} measuredYear  the meter's own year, null without a meter
 * @property {number[]} kwhPerSlot
 * @property {number} annualKwh
 * @property {AuditRow} current
 * @property {AuditRow[]} rows      every tariff of this operator, cheapest first
 * @property {AuditRow} best
 * @property {number} saving        PLN gross a year, current minus best, never negative
 * @property {{operatorName: string, option: import('./tariff.js').TariffOption, bill: import('./tariff.js').Bill}[]} elsewhere
 * @property {string} headline      the one sentence the report leads with
 * @property {string} subline       the two bills behind it
 * @property {Verdict} verdict      the same sentence split for the screen: label, figure, caption
 * @property {string} pvNote        what the numbers leave out when panels are installed, else ""
 * @property {{kg: number, gPerKwh: number, method: string} | null} co2
 * @property {DynamicView | null} dynamic  the dynamic contract, when an index year was passed
 * @property {CompassView | null} g14      the same cennik on G14dynamic, when a compass year was passed
 */

/**
 * Price one household under every tariff of one operator, and read the year's
 * emissions off the bundled carbon series.
 *
 * With `priceYear`, the ranking also carries the seller's dynamic contract,
 * priced on the bundled index and billed on the group the household is already
 * on. Without it there is no index to price against, so the report leaves the
 * dynamic row out rather than guessing. With `compass` as well, it also carries
 * the same cennik on G14dynamic, whose network charge is the compass class of
 * each quarter-hour.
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
 * @param {{startUtc: number, values: number[]} | null} [input.priceYear] parsed price year
 * @param {{startUtc: number, values: number[]} | null} [input.compass]   parsed compass year
 * @param {import('./meter.js').MeterFile | null} [input.meter]  the household's own export, if it uploaded one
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
  priceYear = null,
  compass = null,
  meter = null,
}) {
  const operator = operatorFor(data, operatorId);
  const { options, terms } = resolveTariffs(data);
  const index = priceYear === null ? null : indexOf(priceYear, timeline);
  const dynamic = index === null ? null : dynamicOptionFor(data, { operatorId, group: currentGroup });
  const g14 = index === null || compass === null ? null : g14OptionFor(data, { operatorId });
  const mine = [
    ...options.filter((option) => option.operatorName === operator.name),
    ...(dynamic === null ? [] : [dynamic]),
    ...(g14 === null ? [] : [g14]),
  ];

  // The household's own meter beats the model of it, and a partial export is
  // calibrated against the model so the months it does not cover keep a season.
  const model = profileFor(answers, timeline);
  const measuredYear = meter === null ? null : meterYear(meter, timeline, { model });
  const profile = measuredYear === null ? model : measuredProfile(model, measuredYear, meter);
  const kwhPerSlot = targetKwh === null ? profile.kwhPerSlot : scale(profile.kwhPerSlot, targetKwh / profile.annualKwh);
  const annualKwh = targetKwh === null ? profile.annualKwh : targetKwh;

  // One zone array per tariff: the bill is then a sum over slots. Only a
  // compass-driven group reads the compass; the clock tariffs ignore it.
  const zones = new Map(mine.map((option) => [option.id, zonesFor(option, timeline, kwhPerSlot.length, compass)]));
  const billUnder = (kwh, option, overrides = {}) =>
    billFor(kwh, timeline, option, terms, {
      phases,
      zones: zones.get(option.id),
      ...(option.indexEnergy === undefined ? {} : { index }),
      ...overrides,
    });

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
    measuredYear,
    kwhPerSlot,
    annualKwh,
    current,
    rows,
    best,
    saving,
    elsewhere,
    ...sentenceFor({ best, current, saving, profile }),
    co2: carbon === null ? null : carbonOf(kwhPerSlot, timeline, carbon),
    dynamic: dynamicOf(rows, currentGroup, kwhPerSlot, index, billUnder),
    g14: g14Of(rows, currentGroup, kwhPerSlot, compass, billUnder),
  };
}

/**
 * The dynamic row as the report needs it, or null when the ranking has no
 * dynamic option.
 *
 * The two numbers beside the bill are the ones that explain it. The household's
 * own average index against the year's says whether its shape is above or below
 * the market, which is the whole reason a dynamic price can be the wrong deal at
 * unchanged habits. The hourly bill says how much the contract's own settlement
 * period moves the figure; for an hourly profile it moves nothing.
 *
 * @param {AuditRow[]} rows
 * @param {string} currentGroup
 * @param {number[]} kwhPerSlot
 * @param {number[] | null} index
 * @param {(kwh: number[], option: import('./tariff.js').TariffOption, overrides?: object) => import('./tariff.js').Bill} billUnder
 * @returns {DynamicView | null}
 */
function dynamicOf(rows, currentGroup, kwhPerSlot, index, billUnder) {
  const row = rows.find(
    (entry) => entry.option.indexEnergy !== undefined && entry.option.networkGroup === currentGroup,
  );
  if (row === undefined || index === null) return null;

  const hourly = billUnder(kwhPerSlot, row.option, { index: hourlyAveraged(index) });
  const bill = row.bill;

  return {
    option: row.option,
    bill,
    indexLabel: row.option.indexEnergy.label,
    markupPlnPerKwh: row.option.indexEnergy.markupPlnPerKwh,
    averageIndexPlnPerMwh: bill.kwh > 0 ? (bill.indexCost / bill.kwh) * 1000 : 0,
    yearAveragePlnPerMwh: priceStats(index).mean,
    kwhAtNegativePrice: bill.kwhAtNegativePrice,
    floorExtra: bill.floorExtra,
    hourlyGross: hourly.gross,
    resolutionDiff: hourly.gross - bill.gross,
  };
}

/**
 * The compass-billed row as the report needs it: the bill, how the household's
 * own kilowatt-hours divided between the four classes, and what the same energy
 * would cost on the network group it is on today.
 *
 * The last number is the one that matters. The compass makes the network charge
 * depend on when the household uses electricity, so on this tariff the plan is
 * worth more than on any other — and the classes show where the household's
 * load already sits, which is what the plan has to work with.
 *
 * @param {AuditRow[]} rows
 * @param {string} currentGroup
 * @param {number[]} kwhPerSlot
 * @param {{values: number[]} | null} compass
 * @param {(kwh: number[], option: import('./tariff.js').TariffOption, overrides?: object) => import('./tariff.js').Bill} billUnder
 * @returns {CompassView | null}
 */
function g14Of(rows, currentGroup, kwhPerSlot, compass, billUnder) {
  const row = rows.find((entry) => entry.option.zoneSource === 'compass');
  if (row === undefined || compass === null) return null;

  const sameEnergy = rows.find(
    (entry) => entry.option.indexEnergy !== undefined && entry.option.networkGroup === currentGroup,
  );
  const classes = kwhByClass(kwhPerSlot, compass);
  const shareAbove = classes
    .filter((entry) => entry.id === 'S3' || entry.id === 'S4')
    .reduce((sum, entry) => sum + entry.share, 0);

  return {
    option: row.option,
    bill: row.bill,
    classes,
    deltaVsNetworkGroup: sameEnergy === undefined ? 0 : row.bill.gross - sameEnergy.bill.gross,
    shareAbove,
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
 * @param {{startUtc: number, values: number[]} | null} [input.priceYear] parsed price year, for the dynamic row
 * @param {{startUtc: number, values: number[]} | null} [input.compass]   parsed compass year, for the G14dynamic row
 * @returns {{panelSize: number, rows: FairnessRow[]}}
 */
export function fairnessFor({
  data,
  operatorId = 'tauron',
  currentGroup = 'G11',
  phases = 'singlePhase',
  timeline = profileYear(),
  panel = FAIRNESS_PANEL,
  priceYear = null,
  compass = null,
}) {
  const operator = operatorFor(data, operatorId);
  const { options, terms } = resolveTariffs(data);
  const index = priceYear === null ? null : indexOf(priceYear, timeline);
  const dynamic = index === null ? null : dynamicOptionFor(data, { operatorId, group: currentGroup });
  const g14 = index === null || compass === null ? null : g14OptionFor(data, { operatorId });
  const mine = [
    ...options.filter((option) => option.operatorName === operator.name),
    ...(dynamic === null ? [] : [dynamic]),
    ...(g14 === null ? [] : [g14]),
  ];
  const today = mine.find((option) => option.group === currentGroup);
  if (today === undefined) {
    throw new Error(`${operator.name} nie ma taryfy ${currentGroup}`);
  }

  const zones = new Map(mine.map((option) => [option.id, zonesFor(option, timeline, timeline.slots, compass)]));
  const billUnder = (kwh, option) =>
    billFor(kwh, timeline, option, terms, {
      phases,
      zones: zones.get(option.id),
      ...(option.indexEnergy === undefined ? {} : { index }),
    });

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
    .sort((a, b) => orderOf(a.option) - orderOf(b.option));

  return { panelSize: panel.length, rows };
}

/**
 * One line of the fairness panel: the tariff, how many of the panel households
 * would pay less or more on it, and — only when somebody would pay more — the
 * household that pays the most and how much.
 *
 * The panel used to print every hurt household it knew of, up to three names
 * with their answers, which on a phone was a paragraph per tariff. The count
 * carries the breadth and the dearest case carries the size, which is the pair a
 * reader decides on; the other households are still in the data for whoever
 * wants them.
 *
 * @param {FairnessRow} row
 * @param {{panelSize: number, current: boolean}} context
 * @returns {{name: string, count: string, hurt: string|null}}
 */
export function fairnessCopy(row, { panelSize, current }) {
  const count = current
    ? 'Twoja taryfa'
    : row.worse > 0
      ? `${row.worse} z ${panelSize} płaci więcej`
      : `${row.better} z ${panelSize} płaci mniej${row.same > 0 ? `, ${row.same} bez zmian` : ''}`;

  // One hurt household is the whole answer, so the line is just that
  // household. When several are hurt the count has said how many, and the line
  // names the dearest of them — the one a reader would ask about.
  const [dearest] = row.hurts;
  const hurt =
    dearest === undefined
      ? null
      : row.hurts.length === 1
        ? `${dearest.name} +${money(dearest.extra)}`
        : `Więcej płaci: ${dearest.name} +${money(dearest.extra)}`;

  return { name: tariffName(row.option), count, hurt };
}

/**
 * The order the panel lists tariffs in: the regulated groups as the report ranks
 * them, then the dynamic contract, which is a different kind of offer and reads
 * last.
 *
 * @param {import('./tariff.js').TariffOption} option
 * @returns {number}
 */
function orderOf(option) {
  const at = CURRENT_GROUPS.indexOf(option.group);
  return at === -1 ? CURRENT_GROUPS.length : at;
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
 * The figure the report leads with, split into the three lines the page stacks:
 * what the number is, the number itself, and what it compares. The sentence
 * stays whole for the terminal; on screen the reader has to find the figure
 * first, and a figure inside a six-line sentence is the one thing they cannot.
 *
 * @typedef {object} Verdict
 * @property {string} label    a short noun phrase above the figure
 * @property {string} amount   the figure with its unit, without a sign
 * @property {string} caption  what it compares, without a final full stop
 * @property {boolean} saving  true when the figure is money the household keeps
 */

/**
 * The one sentence the report leads with, the two bills behind it, and that
 * sentence split for the screen.
 *
 * @param {object} input
 * @param {AuditRow} input.best
 * @param {AuditRow} input.current
 * @param {number} input.saving
 * @param {ReturnType<typeof profileFor>} input.profile
 * @returns {{headline: string, subline: string, verdict: Verdict, pvNote: string}}
 */
function sentenceFor({ best, current, saving, profile }) {
  const today = tariffName(current.option);
  // "Na G12w zapłacisz…" needs a group; a dynamic contract reads as "na umowie".
  const target =
    best.option.indexEnergy === undefined ? tariffName(best.option) : `umowie z ceną dynamiczną (sieć ${best.option.networkGroup})`;
  const annual = money(current.bill.gross);
  const after = money(best.bill.gross);
  const pvNote =
    profile.pvUsedKwh > 0
      ? `Liczby dotyczą tylko energii pobranej z sieci (${num(Math.round(profile.pvUsedKwh))} kWh z paneli zostaje w domu).`
      : '';

  if (saving < 0.01) {
    return {
      headline: `${today} jest najtańszą taryfą dla Twojego zużycia.`,
      subline: `${annual} brutto w roku, przy niezmienionym zużyciu.`,
      verdict: {
        label: 'Twój rachunek w roku',
        amount: annual,
        caption: `na ${today} — najtaniej z porównanych taryf`,
        saving: false,
      },
      pvNote,
    };
  }

  return {
    headline: `Na ${target} zapłacisz o ${money(saving)} mniej niż dziś na ${today}, przy niezmienionym zużyciu.`,
    subline: `${annual} → ${after} brutto w roku.`,
    verdict: {
      label: 'Oszczędzasz w roku',
      amount: money(saving),
      caption: `na ${target} zamiast ${today}`,
      saving: true,
    },
    pvNote,
  };
}
