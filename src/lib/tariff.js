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
 */

import { calendarAt, calendarFor } from './calendar.js';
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
 * A seller's tariff group on an operator, ready to price a profile.
 *
 * @typedef {object} TariffOption
 * @property {string} id                      stable key, e.g. "tauron-g12w"
 * @property {string} group                   "G11" | "G12" | "G12w"
 * @property {string|null} groupName          the seller's commercial name, if any
 * @property {string} sellerName
 * @property {string} operatorName
 * @property {Record<string, number>} energyPlnPerKwh
 * @property {Record<string, number>} distributionPlnPerKwh
 * @property {{singlePhase: number, threePhase: number}} standingPlnPerMonth
 * @property {number} subscriptionPlnPerMonth
 * @property {ZoneRule[]} schedule
 * @property {string} defaultZone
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
 * @param {TariffOption} option
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} timeline
 * @param {number} [slots]
 * @returns {string[]}
 */
export function zonesFor(option, timeline, slots = timeline.slots) {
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
 * @param {number[]} kwhPerSlot energy in each slot, kWh
 * @param {Timeline} timeline
 * @param {TariffOption} option
 * @param {TariffTerms} terms
 * @param {{phases?: 'singlePhase'|'threePhase', zones?: string[]}} [settings]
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

  /** @type {Record<string, number>} */
  const kwhByZone = {};
  let kwh = 0;
  let energy = 0;
  let distribution = 0;

  for (let i = 0; i < kwhPerSlot.length; i++) {
    const value = kwhPerSlot[i];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(`slot ${i} is not a consumption figure: ${value}`);
    }
    if (value === 0) continue;

    const zone = zones[i];
    kwhByZone[zone] = (kwhByZone[zone] ?? 0) + value;
    energy += value * priceOf(option.energyPlnPerKwh, zone, option);
    distribution += value * priceOf(option.distributionPlnPerKwh, zone, option);
    kwh += value;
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
  };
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
