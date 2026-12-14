/**
 * What a year of electricity costs a household under one tariff.
 *
 * A Polish household bill has four parts that a comparison site usually shows
 * as one number: the seller's energy price, the operator's network charge, the
 * levies that fund the grid, renewables and cogeneration, and the fixed monthly
 * charges. The energy and network prices are per *zone*, and the zones are the
 * whole point — G12 and G12w charge several times more in the peak than off it,
 * so the bill depends on the shape of the household's day, not only on its
 * annual kilowatt-hours.
 *
 * Two facts decide whether a figure is right:
 *
 * - **The zones belong to the operator**, not the seller. The distribution
 *   operator owns the meter and publishes the hours; the seller's tariff prices
 *   the same zones. `src/data/tariffs.json` therefore keeps one schedule per
 *   operator group and one price list per seller group, and they are paired by
 *   the `operator` field on the seller.
 * - **The zones are wall-clock hours.** Both operators' 2026 tariffs say the
 *   metering clocks are set to winter time and not changed during summer time,
 *   unless the meter keeps zone hours through both. We model the second case,
 *   because a dynamic contract needs a remote-read meter and those keep the
 *   hours themselves. The alternative shifts every zone boundary by an hour for
 *   the summer half of the year; see `docs/DECISIONS.md`.
 *
 * Prices in `tariffs.json` are netto, as the tariffs print them. VAT is applied
 * to the whole bill at the end, and the excise duty (akcyza) is charged per kWh
 * on top of the seller's price, which is how the invoice is built.
 *
 * A seller may also price the energy off a published index instead of a price
 * list — the dynamic contract every seller with 200 000 customers has had to
 * offer since August 2024. That is not a tariff group: `dynamicOptionFor` pairs
 * the seller's cennik with the network group the household already has, and
 * `billFor` takes the index series as `settings.index`.
 */

import { calendarAt, calendarFor } from './calendar.js';
import { compassZones } from './compass.js';
import { localDateKey } from './warsaw.js';

const MINUTE = 60_000;

/**
 * One line of a group's zone table: between `from` and `to`, on the days
 * `day` selects, the slot is in `zone`. `to` is exclusive, so 22:00-06:00 wraps
 * past midnight and 00:00-24:00 covers a whole day. `months` restricts the rule
 * to part of the year, which is how PGE's G12 and G12w switch hours between
 * summer (1 April - 30 September) and winter.
 *
 * @typedef {object} ZoneRule
 * @property {'any'|'workday'|'free'} day
 * @property {string} from "HH:MM"
 * @property {string} to   "HH:MM", or "24:00" for the end of the day
 * @property {string} zone
 * @property {number[]} [months] 1-12
 */

/**
 * A seller's energy price that follows a published index rather than a price
 * list: the household pays the index of the slot plus a fixed markup, and the
 * cennik may floor the weighted average of a settlement period. A dynamic
 * contract is an *energy* contract, so it keeps the operator's network group —
 * which is why `dynamicOptionFor` pairs it with one.
 *
 * @typedef {object} IndexEnergy
 * @property {string} label                what the price follows, e.g. "RDN Fixing I (TGE)"
 * @property {number} markupPlnPerKwh      the seller's addition, netto, per kWh
 * @property {number|null} floorPlnPerKwh  netto, on a settlement average, or null
 */

/**
 * A seller's tariff group on an operator, ready to price a profile.
 *
 * @typedef {object} TariffOption
 * @property {string} id                      stable key, e.g. "tauron-g12w"
 * @property {string} group                   "G11" | "G12" | "G12w" | "dynamic"
 * @property {string|null} groupName          the seller's commercial name, if any
 * @property {string} [networkGroup]          the operator group a dynamic option is billed on
 * @property {string} sellerName
 * @property {string} operatorName
 * @property {Record<string, number>} energyPlnPerKwh
 * @property {IndexEnergy} [indexEnergy]      present instead of an energy price list
 * @property {Record<string, number>} distributionPlnPerKwh
 * @property {{singlePhase: number, threePhase: number}} standingPlnPerMonth
 * @property {number} subscriptionPlnPerMonth
 * @property {ZoneRule[]} schedule
 * @property {string} defaultZone
 * @property {'clock'|'compass'} [zoneSource] how the zones are decided: wall-clock
 *   rules (the default) or PSE's compass, which is what G14dynamic replaces them with
 */

/**
 * The parts of the tariff data that every option shares.
 *
 * @typedef {object} TariffTerms
 * @property {number} vat
 * @property {number} excisePlnPerKwh
 * @property {Record<string, number>} leviesPlnPerKwh
 * @property {{upToKwh: number|null, plnPerMonth: number}[]} capacityChargePlnPerMonth
 */

/**
 * Where a run of quarter-hours sits in time. The bill only needs the first
 * instant and the step; slot `i` starts at `startUtc + i * stepMinutes`.
 *
 * @typedef {object} Timeline
 * @property {number} startUtc
 * @property {number} stepMinutes
 */

/**
 * The name a report prints for a tariff: the group and the seller's commercial
 * name, without the seller, because the operator line already names it. A
 * dynamic contract prints its own name and the network group it keeps, because
 * the pairing is the part a reader has to know.
 *
 * It lives here rather than in the report because the day card names a tariff
 * too, and a second copy of the rule would let the two drift apart.
 *
 * @param {TariffOption} option
 * @returns {string}
 */
export function tariffName(option) {
  if (option.indexEnergy !== undefined) return `${option.groupName} · sieć ${option.networkGroup}`;
  return option.groupName ? `${option.group} ${option.groupName}` : option.group;
}

/**
 * @typedef {object} Bill
 * @property {number} kwh            total energy in the period
 * @property {Record<string, number>} kwhByZone
 * @property {number} months         fixed charges are multiplied by this
 * @property {number} energy         PLN net, seller
 * @property {number} distribution   PLN net, operator
 * @property {number} levies         PLN net, jakosciowa + OZE + kogeneracyjna
 * @property {number} excise         PLN net, akcyza
 * @property {number} standing       PLN net, network standing charge
 * @property {number} capacity       PLN net, capacity charge
 * @property {number} subscription   PLN net, abonament
 * @property {number} net            PLN, sum of the parts
 * @property {number} gross          PLN, net with VAT
 * @property {number} indexCost      PLN net, the pass-through part of an indexed price, 0 otherwise
 * @property {number} floorExtra     PLN net the cennik's minimum price added, 0 when it did not bind
 * @property {number} kwhAtNegativePrice kWh taken in slots whose index was below zero
 */

/**
 * "06:00" -> 360.
 * @param {string} hhmm
 * @returns {number}
 */
function minutesOf(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * A schedule rule with its wall-clock bounds as minutes, which is what the
 * per-slot test needs. Parsing "06:00" is a string split, so it happens once per
 * tariff rather than once per slot.
 *
 * @typedef {object} ParsedRule
 * @property {'any'|'workday'|'free'} day
 * @property {number} from
 * @property {number} to
 * @property {string} zone
 * @property {number[]} [months]
 */

/** @type {WeakMap<ZoneRule[], ParsedRule[]>} */
const parsedSchedules = new WeakMap();

/**
 * @param {ZoneRule[]} schedule
 * @returns {ParsedRule[]}
 */
function parseSchedule(schedule) {
  let parsed = parsedSchedules.get(schedule);
  if (parsed === undefined) {
    parsed = schedule.map((rule) => ({
      day: rule.day,
      from: minutesOf(rule.from),
      to: rule.to === '24:00' ? 1440 : minutesOf(rule.to),
      zone: rule.zone,
      months: rule.months,
    }));
    parsedSchedules.set(schedule, parsed);
  }
  return parsed;
}

/**
 * The zone a local moment is billed in: the schedule rules, and nothing else.
 *
 * @param {ParsedRule[]} rules
 * @param {string} defaultZone
 * @param {number} month  1-12
 * @param {number} minutes minutes since local midnight
 * @param {boolean} free  Saturday, Sunday or a statutory holiday
 * @returns {string}
 */
function zoneOfRules(rules, defaultZone, month, minutes, free) {
  for (const rule of rules) {
    if (rule.months !== undefined && !rule.months.includes(month)) continue;
    if (rule.day === 'workday' && free) continue;
    if (rule.day === 'free' && !free) continue;
    const inside = rule.from < rule.to ? minutes >= rule.from && minutes < rule.to : minutes >= rule.from || minutes < rule.to;
    if (inside) return rule.zone;
  }

  return defaultZone;
}

/**
 * The zone a single quarter-hour is billed in.
 *
 * @param {TariffOption} option
 * @param {number} utcMs start of the slot
 * @returns {string}
 */
export function zoneAt(option, utcMs) {
  const moment = calendarAt(utcMs);
  return zoneOfRules(parseSchedule(option.schedule), option.defaultZone, moment.month, moment.minutes, moment.free);
}

/**
 * The zone of every slot of a timeline under one tariff.
 *
 * Pricing many households under the same tariff — which the fairness view does,
 * and the scale view will — repeats the same calendar work once per household.
 * This computes it once, and `billFor` takes the result as `settings.zones`.
 *
 * A tariff whose `zoneSource` is `compass` has no clock: G14dynamic bills a
 * quarter-hour by the class PSE published for it, so its zones come from the
 * bundled compass year and a caller that forgets it gets an error rather than a
 * bill priced in one class all year.
 *
 * @param {TariffOption} option
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} timeline
 * @param {number} [slots]
 * @param {{startUtc: number, values: number[]} | null} [compass]
 * @returns {string[]}
 */
export function zonesFor(option, timeline, slots = timeline.slots, compass = null) {
  if (option.zoneSource === 'compass') {
    if (compass === null) throw new Error(`${option.id}: the G14dynamic zones need the compass year`);
    return compassZones(compass, slots);
  }

  const rules = parseSchedule(option.schedule);
  const calendar = calendarFor(timeline, slots);
  const zones = new Array(slots);
  for (let i = 0; i < slots; i++) {
    zones[i] = zoneOfRules(rules, option.defaultZone, calendar.month[i], calendar.minutes[i], calendar.free[i] === 1);
  }
  return zones;
}

/**
 * How many calendar months a run of slots touches in local time. A year of
 * quarter-hours is 12; a partial period is fewer, so the fixed monthly charges
 * are not overcounted.
 *
 * @param {Timeline} timeline
 * @param {number} slots
 * @returns {number}
 */
export function monthsCovered(timeline, slots) {
  if (slots <= 0) throw new Error('no slots to bill');
  const stepMs = timeline.stepMinutes * MINUTE;
  const first = localDateKey(timeline.startUtc).split('-').map(Number);
  const last = localDateKey(timeline.startUtc + slots * stepMs - 1).split('-').map(Number);

  let [year, month] = first;
  const [lastYear, lastMonth] = last;
  let count = 0;
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    count++;
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return count;
}

/**
 * The capacity charge for a household, which is a step function of the energy
 * it used in the year ending at the last reading (Ustawa o rynku mocy,
 * art. 89a ust. 1 pkt 1 and 89b ust. 3).
 *
 * @param {number} annualKwh
 * @param {{upToKwh: number|null, plnPerMonth: number}[]} bands
 * @returns {number} PLN per month, net
 */
export function capacityCharge(annualKwh, bands) {
  for (const band of bands) {
    if (band.upToKwh === null || annualKwh <= band.upToKwh) return band.plnPerMonth;
  }
  throw new Error('capacity charge bands do not cover this consumption');
}

/**
 * Price of one zone, refusing a zone the price list does not have. A seller and
 * its operator must name the same zones; a silent `NaN` would be a bill that
 * looks computed.
 *
 * @param {Record<string, number>} prices
 * @param {string} zone
 * @param {TariffOption} option
 * @returns {number}
 */
function priceOf(prices, zone, option) {
  const price = prices[zone];
  if (typeof price !== 'number' || !Number.isFinite(price)) {
    throw new Error(`${option.id}: no price for zone "${zone}"`);
  }
  return price;
}

/**
 * The bill for a profile under one tariff.
 *
 * `settings.zones` is the zone array from `zonesFor` for the same timeline. A
 * caller that prices several households under one tariff computes it once; the
 * bill is then a sum over slots and costs a couple of milliseconds instead of
 * the calendar work per slot.
 *
 * `settings.index` is the price series the option's `indexEnergy` follows, one
 * PLN/MWh value per slot, and is required exactly when the option has one. The
 * zone prices still apply on the network side: a dynamic contract changes how
 * the energy is priced and leaves the distribution group alone.
 *
 * @param {number[]} kwhPerSlot energy in each slot, kWh
 * @param {Timeline} timeline
 * @param {TariffOption} option
 * @param {TariffTerms} terms
 * @param {{phases?: 'singlePhase'|'threePhase', zones?: string[], index?: number[]}} [settings]
 * @returns {Bill}
 */
export function billFor(kwhPerSlot, timeline, option, terms, settings = {}) {
  const phases = settings.phases ?? 'singlePhase';
  const standingRate = option.standingPlnPerMonth[phases];
  if (typeof standingRate !== 'number') {
    throw new Error(`${option.id}: no standing charge for "${phases}"`);
  }

  const zones = settings.zones ?? zonesFor(option, timeline, kwhPerSlot.length);
  if (zones.length !== kwhPerSlot.length) {
    throw new Error(`${option.id}: ${zones.length} zones for ${kwhPerSlot.length} slots`);
  }

  const indexed = option.indexEnergy;
  const index = settings.index ?? null;
  if (indexed !== undefined && index === null) {
    throw new Error(`${option.id}: the dynamic price needs its index series`);
  }
  if (index !== null && index.length !== kwhPerSlot.length) {
    throw new Error(`${option.id}: ${index.length} index values for ${kwhPerSlot.length} slots`);
  }

  // The cennik's minimum price is a statement about a settlement period, so the
  // bill needs to know which month each slot falls in. Only a dynamic option
  // with a floor pays for the calendar, and `calendarFor` caches it anyway.
  const monthOfSlot = indexed?.floorPlnPerKwh != null ? calendarFor(timeline, kwhPerSlot.length).month : null;
  const monthKwh = monthOfSlot === null ? null : new Float64Array(12);
  const monthCost = monthOfSlot === null ? null : new Float64Array(12);

  /** @type {Record<string, number>} */
  const kwhByZone = {};
  let kwh = 0;
  let energy = 0;
  let indexCost = 0;
  let kwhAtNegativePrice = 0;
  let distribution = 0;

  for (let i = 0; i < kwhPerSlot.length; i++) {
    const value = kwhPerSlot[i];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(`slot ${i} is not a consumption figure: ${value}`);
    }
    if (value === 0) continue;

    const zone = zones[i];
    kwhByZone[zone] = (kwhByZone[zone] ?? 0) + value;
    distribution += value * priceOf(option.distributionPlnPerKwh, zone, option);
    kwh += value;

    if (indexed === undefined) {
      energy += value * priceOf(option.energyPlnPerKwh, zone, option);
    } else {
      const passThrough = value * (index[i] / 1000);
      const price = index[i] / 1000 + indexed.markupPlnPerKwh;
      energy += value * price;
      indexCost += passThrough;
      if (index[i] < 0) kwhAtNegativePrice += value;
      if (monthOfSlot !== null) {
        const month = monthOfSlot[i] - 1;
        monthKwh[month] += value;
        monthCost[month] += value * price;
      }
    }
  }

  let floorExtra = 0;
  if (monthOfSlot !== null && monthKwh !== null && monthCost !== null) {
    const floor = indexed.floorPlnPerKwh;
    for (let month = 0; month < 12; month++) {
      if (monthKwh[month] === 0) continue;
      const average = monthCost[month] / monthKwh[month];
      if (average < floor) floorExtra += (floor - average) * monthKwh[month];
    }
    energy += floorExtra;
  }

  const levyRate = Object.values(terms.leviesPlnPerKwh).reduce((sum, rate) => sum + rate, 0);
  const months = monthsCovered(timeline, kwhPerSlot.length);

  const levies = kwh * levyRate;
  const excise = kwh * terms.excisePlnPerKwh;
  const standing = months * standingRate;
  // A meter reads to the watt-hour, and the capacity band is a step function of
  // that reading. Summing 35 040 slots leaves float noise of about 1e-9 kWh,
  // which would otherwise push a household that used exactly 1 200 kWh into the
  // band above it.
  const capacity = months * capacityCharge(Math.round(kwh * 1000) / 1000, terms.capacityChargePlnPerMonth);
  const subscription = months * option.subscriptionPlnPerMonth;
  const net = energy + distribution + levies + excise + standing + capacity + subscription;

  return {
    kwh,
    kwhByZone,
    months,
    energy,
    distribution,
    levies,
    excise,
    standing,
    capacity,
    subscription,
    net,
    gross: net * (1 + terms.vat),
    indexCost,
    floorExtra,
    kwhAtNegativePrice,
  };
}

/**
 * What one more kilowatt-hour costs in each slot under one tariff, in PLN/MWh.
 *
 * The bill is a sum over slots of the kilowatt-hours in the slot times the price
 * of that slot, so this is the number a plan has to minimise: moving a wash from
 * one quarter-hour to another changes the bill by the difference of these two
 * numbers, and by nothing else. It is **not** the exchange price the report
 * charts, and for a household on a zone tariff the difference is the point — the
 * exchange may be cheapest at 12:00 while G12w charges that hour at its peak
 * rate, and G14dynamic charges S3 four times what it charges S2 whatever the
 * exchange does.
 *
 * The sum is the seller's energy price (the zone's price, or the index plus the
 * seller's markup for a dynamic contract), the operator's variable network
 * charge of the same zone, the three levies and the excise. Levies and excise are
 * the same in every slot, so they cannot move a plan; they are here because
 * without them the number is not what a kilowatt-hour costs. VAT is a single
 * factor on the whole bill and is left out, as it is everywhere else in the
 * engine.
 *
 * Two charges the bill has are deliberately absent because a plan cannot move
 * them: the standing and subscription charges are per month, and the capacity
 * charge is a step function of the year's total kilowatt-hours, which is the same
 * in both arms of a plan. The dynamic cennik's minimum price is a statement about
 * a settlement period rather than about a quarter-hour, so it cannot be attributed
 * to a slot; it does not bind in any month of the bundled year.
 *
 * @param {TariffOption} option
 * @param {TariffTerms} terms
 * @param {Timeline} timeline
 * @param {{slots?: number, zones?: string[]|null, index?: number[]|null, compass?: {startUtc: number, values: number[]}|null}} [settings]
 * @returns {number[]} PLN/MWh per slot
 */
export function marginalPricesFor(option, terms, timeline, settings = {}) {
  const slots = settings.slots ?? timeline.slots;
  const zones = settings.zones ?? zonesFor(option, timeline, slots, settings.compass ?? null);
  if (zones.length !== slots) throw new Error(`${option.id}: ${zones.length} zones for ${slots} slots`);

  const indexed = option.indexEnergy;
  const index = settings.index ?? null;
  if (indexed !== undefined && index === null) {
    throw new Error(`${option.id}: the dynamic price needs its index series`);
  }
  if (index !== null && index.length !== slots) {
    throw new Error(`${option.id}: ${index.length} index values for ${slots} slots`);
  }

  const perKwh = Object.values(terms.leviesPlnPerKwh).reduce((sum, rate) => sum + rate, 0) + terms.excisePlnPerKwh;
  const prices = new Array(slots);
  for (let i = 0; i < slots; i++) {
    const zone = zones[i];
    const energy = indexed === undefined ? priceOf(option.energyPlnPerKwh, zone, option) : index[i] / 1000 + indexed.markupPlnPerKwh;
    prices[i] = (energy + priceOf(option.distributionPlnPerKwh, zone, option) + perKwh) * 1000;
  }
  return prices;
}

/**
 * Flatten `tariffs.json` into the options a household could actually be on,
 * with the shared terms alongside. Each seller is paired with the operator it
 * sells on; a household cannot pick its operator, so no cross pairing is made.
 *
 * @param {any} data parsed `src/data/tariffs.json`
 * @returns {{options: TariffOption[], terms: TariffTerms}}
 */
export function resolveTariffs(data) {
  /** @type {TariffTerms} */
  const terms = {
    vat: data.vat,
    excisePlnPerKwh: data.excisePlnPerKwh,
    leviesPlnPerKwh: data.leviesPlnPerKwh,
    capacityChargePlnPerMonth: data.capacityChargePlnPerMonth,
  };

  /** @type {TariffOption[]} */
  const options = [];

  for (const [sellerId, seller] of Object.entries(data.sellers)) {
    const operator = data.operators[seller.operator];
    if (operator === undefined) {
      throw new Error(`seller "${sellerId}" names an unknown operator "${seller.operator}"`);
    }

    for (const [group, sale] of Object.entries(seller.groups)) {
      const network = operator.groups[group];
      if (network === undefined) {
        throw new Error(`operator "${seller.operator}" has no group ${group}`);
      }

      options.push({
        id: `${sellerId}-${group.toLowerCase()}`,
        group,
        groupName: sale.name ?? null,
        sellerName: seller.name,
        operatorName: operator.name,
        energyPlnPerKwh: sale.energyPlnPerKwh,
        distributionPlnPerKwh: network.distributionPlnPerKwh,
        standingPlnPerMonth: network.standingPlnPerMonth,
        subscriptionPlnPerMonth: operator.subscriptionPlnPerMonth,
        schedule: network.schedule,
        defaultZone: network.defaultZone,
      });
    }
  }

  return { options, terms };
}

/**
 * The seller's dynamic contract, billed on one of the operator's network groups.
 *
 * A dynamic price is an energy contract, not a distribution group: the household
 * keeps the group its meter is on and changes only how the energy is priced, so
 * the option pairs the seller's cennik with that group. `billFor` needs the
 * index series of the same timeline to price it.
 *
 * Returns null when no seller on this operator publishes a dynamic cennik we
 * have transcribed. That is the honest answer, not an omission: a dynamic bill
 * without a verified markup would be a number with an error nobody can size.
 *
 * @param {any} data parsed `src/data/tariffs.json`
 * @param {{operatorId: string, group: string}} pairing
 * @returns {TariffOption|null}
 */
export function dynamicOptionFor(data, { operatorId, group }) {
  const entry = Object.entries(data.sellers).find(
    ([, seller]) => seller.operator === operatorId && seller.dynamic !== undefined,
  );
  if (entry === undefined) return null;

  const [sellerId, seller] = entry;
  const operator = data.operators[operatorId];
  const network = operator.groups[group];
  if (network === undefined) {
    throw new Error(`${operator.name} nie ma grupy ${group}`);
  }

  return {
    id: `${sellerId}-dynamic-${group.toLowerCase()}`,
    group: 'dynamic',
    groupName: seller.dynamic.name,
    networkGroup: group,
    sellerName: seller.name,
    operatorName: operator.name,
    energyPlnPerKwh: {},
    indexEnergy: {
      label: seller.dynamic.index,
      markupPlnPerKwh: seller.dynamic.markupPlnPerKwh,
      floorPlnPerKwh: seller.dynamic.floorPlnPerKwh ?? null,
    },
    distributionPlnPerKwh: network.distributionPlnPerKwh,
    standingPlnPerMonth: network.standingPlnPerMonth,
    subscriptionPlnPerMonth: operator.subscriptionPlnPerMonth,
    schedule: network.schedule,
    defaultZone: network.defaultZone,
    zoneSource: network.zoneSource ?? 'clock',
  };
}

/**
 * The dynamic cennik billed on the operator's compass-driven group, if it has
 * one: TAURON's Ceny Dynamiczne sold together with G14dynamic.
 *
 * This is the offer the two halves were built for. The energy price follows the
 * exchange, the network charge follows the system operator's compass, and both
 * are known a day ahead — so the only thing left that decides the bill is when
 * the household runs its appliances. It is the option the scheduler can act on
 * most directly, and the one the report prices with the bundled compass year.
 *
 * Returns null for an operator without such a group, which is PGE today.
 *
 * @param {any} data parsed `src/data/tariffs.json`
 * @param {{operatorId: string}} operator
 * @returns {TariffOption|null}
 */
export function g14OptionFor(data, { operatorId }) {
  const group = data.operators[operatorId]?.groups?.G14dynamic;
  if (group === undefined) return null;
  return dynamicOptionFor(data, { operatorId, group: 'G14dynamic' });
}
