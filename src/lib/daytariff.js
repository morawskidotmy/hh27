/**
 * The price the day card plans on: what one more kilowatt-hour costs this
 * household in each quarter-hour of the day, under the tariff its year report
 * recommends.
 *
 * **Why the card cannot keep using the exchange price.** The exchange is a
 * price no household pays. A G12w bill charges its own two rates and its own
 * network, so the noon hour the exchange marks cheapest is that tariff's peak;
 * a G14dynamic bill charges the network class PSE published for the hour, so an
 * hour with a low exchange price can be its most expensive one. Planning the day
 * on the exchange is therefore correct only for the dynamic contract on a flat
 * network group — and the report now recommends one of five offers, so the card
 * has to plan on the one it recommends.
 *
 * The series built here is the same `marginalPricesFor` the year plan minimises
 * (`src/lib/tariff.js`): the seller's energy price of the zone, the operator's
 * network charge of the same zone, the three levies and the excise, in PLN/MWh.
 * VAT is a factor on the whole bill and the standing, capacity and subscription
 * charges do not depend on the hour, so neither can move a plan; both stay in the
 * year report. That keeps the card's curve, its stats, its table, its saving and
 * its "why" rows all one number, which is the property a reader can check.
 *
 * **The compass.** G14dynamic has no clock: its zones are PSE's Energetyczny
 * Kompas, published a day ahead (`src/lib/tomorrow.js` reads it). The bundled
 * day carries its own classes, so the offline sample day is priced like any
 * other; the live day fetches tomorrow's. When the classes are missing, the card
 * falls back to the exchange price and says so rather than inventing a class.
 */

import { roofedPrices } from './roofday.js';
import { marginalPricesFor, tariffName, zonesFor } from './tariff.js';

const SLOT_MINUTES = 15;

/**
 * A tariff whose price is the same in every quarter-hour cannot move a plan, and
 * a search over a flat objective would return an arbitrary placement dressed up
 * as advice. One grosz per megawatt-hour is float noise; a real zone tariff is
 * never that flat.
 */
const FLAT_PLN_PER_MWH = 0.01;

/**
 * @typedef {object} DayTariff
 * @property {number[]} prices   PLN/MWh per slot, the series the plan minimises
 * @property {number[]} tariffPrices  the same series before the roof's discount,
 *   which is what the cycles are actually billed on
 * @property {string[]} zones    the tariff's zone id per slot
 * @property {number} min
 * @property {number} max
 * @property {boolean} flat      one price all day, so nothing can be shifted for money
 * @property {boolean} onExchange  true when a compass tariff had no classes and the plan fell back
 * @property {boolean} roof      the day's prices are the tariff's minus the roof
 * @property {string} label      what the curve is, for the chart's description
 * @property {string} name       the offer, as the tariff prints it
 * @property {string} basis      what the curve is made of, for the card's caption
 * @property {{text: string, tone: 'warn'|'calm'|'muted'}|null} window
 *   the day's expensive network window, or why there is none
 */

/**
 * The marginal price of one local day under one tariff.
 *
 * @param {object} input
 * @param {import('./tariff.js').TariffOption} input.option
 * @param {import('./tariff.js').TariffTerms} input.terms
 * @param {{startUtc: number, prices: number[]}} input.day   the published day
 * @param {number[]|null} [input.compass] the day's class per quarter-hour, for a compass tariff
 * @returns {{prices: number[], zones: string[], min: number, max: number, flat: boolean}}
 */
export function dayTariffPrices({ option, terms, day, compass = null }) {
  const slots = day.prices.length;
  if (slots === 0) throw new Error('a day needs at least one quarter-hour');
  if (compass !== null && compass.length !== slots) {
    throw new Error(`${compass.length} compass classes for ${slots} quarter-hours`);
  }

  const timeline = { startUtc: day.startUtc, stepMinutes: SLOT_MINUTES, slots };
  const zones = zonesFor(option, timeline, slots, compass === null ? null : { startUtc: day.startUtc, values: compass });
  const prices = marginalPricesFor(option, terms, timeline, {
    slots,
    zones,
    index: option.indexEnergy === undefined ? null : day.prices,
  });

  return { prices, zones, ...summarise(prices) };
}

/**
 * The extremes of a day's prices, and whether they are close enough that a plan
 * cannot gain by moving.
 *
 * @param {number[]} prices
 * @returns {{min: number, max: number, flat: boolean}}
 */
function summarise(prices) {
  let min = Infinity;
  let max = -Infinity;
  for (const value of prices) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max, flat: max - min < FLAT_PLN_PER_MWH };
}

/**
 * The runs of one zone in a day: what the card says instead of a 96-value
 * histogram when it explains where the network is expensive.
 *
 * @param {string[]} zones
 * @returns {{zone: string, first: number, last: number}[]} `last` is inclusive
 */
export function classWindows(zones) {
  /** @type {{zone: string, first: number, last: number}[]} */
  const runs = [];
  for (let i = 0; i < zones.length; i++) {
    const run = runs[runs.length - 1];
    if (run !== undefined && run.zone === zones[i]) run.last = i;
    else runs.push({ zone: zones[i], first: i, last: i });
  }
  return runs;
}

/**
 * A network rate with the four decimals a tariff prints it with: 0,3881.
 *
 * @param {number} value
 * @returns {string}
 */
function rate(value) {
  return String(value).replace('.', ',');
}

/**
 * A run of quarter-hours as a Polish time span, on the day's own clock.
 *
 * @param {{first: number, last: number}} run
 * @param {import('./dayclock.js').DayClock|null} clock
 * @returns {string}
 */
function span(run, clock) {
  if (clock === null) return `slot ${run.first}–${run.last}`;
  if (run.first === run.last) return `o ${clock.label(run.first)}`;
  return `od ${clock.label(run.first)} do ${clock.label(run.last + 1)}`;
}

/**
 * The one line the card prints about the network on this day: where this tariff
 * charges more than usual, or why it charges the same everywhere. The card used
 * to bury this fact in the third sentence of a paragraph, and it is the only
 * fact on the card a household can act on today.
 *
 * `tone` is the colour: `warn` for a window to avoid, `calm` for a day the
 * compass leaves alone, `muted` for a tariff that has no window at all.
 *
 * @param {object} input
 * @param {import('./tariff.js').TariffOption} input.option
 * @param {{prices: number[], zones: string[], flat: boolean}} input.priced
 * @param {number[]|null} input.compass
 * @param {import('./dayclock.js').DayClock|null} input.clock
 * @returns {{text: string, tone: 'warn'|'calm'|'muted'}|null}
 */
function describeWindow({ option, priced, compass, clock }) {
  if (priced.flat) return { text: 'Jedna cena przez całą dobę — przesuwanie nic nie zmienia', tone: 'muted' };
  // A zone tariff's own two or three rates are what its bill charges, and the
  // stats below already name its cheapest hour, so there is no class to report.
  if (option.zoneSource !== 'compass') return null;
  if (compass === null) return { text: 'Bez kompasu PSE plan liczy się pod samą ceną giełdową', tone: 'muted' };

  const rates = option.distributionPlnPerKwh;
  const windows = classWindows(priced.zones).filter((run) => run.zone === 'S3' || run.zone === 'S4');
  if (windows.length === 0) {
    return { text: `Cała doba w klasie S2: sieć ${rate(rates.S2)}\u00a0zł/kWh`, tone: 'calm' };
  }

  const worst = windows.reduce((a, b) => (b.last - b.first > a.last - a.first ? b : a));
  const normal = worst.zone === 'S4' ? rates.S3 : rates.S2;
  return {
    text: `Sieć droższa ${span(worst, clock)}: ${rate(rates[worst.zone])}\u00a0zł/kWh (${worst.zone}) zamiast ${rate(normal)}`,
    tone: 'warn',
  };
}

/**
 * What the curve the card draws is made of, in the reader's terms: the energy
 * price of the hour, the network charge of the same hour, and the levies. With a
 * roof the curve is that price minus what the panels cover, and the caption has
 * to say so or the dip to zero looks like a tariff the household does not have.
 *
 * @param {object} input
 * @param {import('./tariff.js').TariffOption} input.option
 * @param {boolean} input.flat      the tariff's own price, before the roof
 * @param {boolean} input.onExchange
 * @param {boolean} input.roof
 * @returns {string}
 */
function basisFor({ option, flat, onExchange, roof }) {
  const base = onExchange
    ? 'tylko cena giełdowa, bez sieci'
    : flat
      ? 'jedna cena z siecią i opłatami'
      : option.indexEnergy !== undefined
        ? 'cena giełdowa + sieć i opłaty'
        : 'ceny stref taryfy + sieć i opłaty';
  return roof ? `${base}, po odjęciu dachu` : base;
}

/**
 * Everything the day card needs to plan on a tariff: the series, its zones, the
 * offer it is, and the one line that says where its network charges more today.
 *
 * `roof` is the day's spare energy (`src/lib/roofday.js`), and it turns the
 * tariff's price into the price of a flexible kilowatt-hour: a quarter-hour the
 * panels fill is not bought, so the plan sees it as free and the card can say
 * when the wash is worth running. `tariffPrices` keeps the tariff's own series,
 * because the roof discounts the search's objective and not the bill — the money
 * is computed on the placements (`withRoofBill`), where two cycles in one sunny
 * quarter-hour share the surplus instead of both spending it.
 *
 * @param {object} input
 * @param {import('./tariff.js').TariffOption} input.option
 * @param {import('./tariff.js').TariffTerms} input.terms
 * @param {{startUtc: number, prices: number[]}} input.day
 * @param {number[]|null} [input.compass]
 * @param {import('./dayclock.js').DayClock|null} [input.clock]
 * @param {import('./roofday.js').DayRoof|null} [input.roof]
 * @returns {DayTariff}
 */
export function dayTariffFor({ option, terms, day, compass = null, clock = null, roof = null }) {
  // Without the classes a compass tariff has no network charge at all, so the
  // honest fallback is the exchange price the old card used — not a guessed
  // class, and not an exception the page would have to translate.
  const onExchange = option.zoneSource === 'compass' && compass === null;
  const priced = onExchange
    ? { prices: day.prices.slice(), zones: [], ...summarise(day.prices) }
    : dayTariffPrices({ option, terms, day, compass });

  const spare = roof !== null && roof.spareKwh > 0 ? roofedPrices(priced.prices, roof.surplusKwh) : null;
  const effective = spare === null ? priced : { ...priced, prices: spare, ...summarise(spare) };
  const name = tariffName(option);

  return {
    ...effective,
    tariffPrices: priced.prices,
    onExchange,
    roof: spare !== null,
    label: spare === null ? (onExchange ? 'Cena giełdowa' : `Cena na ${name}`) : `Cena z dachem (${name})`,
    name,
    basis: basisFor({ option, flat: priced.flat, onExchange, roof: spare !== null }),
    window: describeWindow({ option, priced: effective, compass, clock }),
  };
}
