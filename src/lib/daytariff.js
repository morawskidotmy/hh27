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

import { COMPASS_CLASSES } from './compass.js';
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
 * @property {string[]} zones    the tariff's zone id per slot
 * @property {number} min
 * @property {number} max
 * @property {boolean} flat      one price all day, so nothing can be shifted for money
 * @property {boolean} onExchange  true when a compass tariff had no classes and the plan fell back
 * @property {string} label      what the curve is, for the chart's description
 * @property {string} note       the sentence the card prints under the day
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
 * The card's sentence about the tariff it plans on: which offer it is, what the
 * curve is, and — for G14dynamic — where the day's classes put the network.
 *
 * @param {object} input
 * @param {import('./tariff.js').TariffOption} input.option
 * @param {{prices: number[], zones: string[], flat: boolean}} input.priced
 * @param {number[]|null} input.compass        the day's classes, null when there are none
 * @param {number|null} input.compassAt        when the classes were fetched, null for the bundled day
 * @param {boolean} [input.recommended]        whether the report marks this offer cheapest
 * @param {import('./dayclock.js').DayClock|null} [input.clock]
 * @returns {string}
 */
function describeTariffDay({ option, priced, compass, compassAt, recommended = true, clock = null }) {
  const name = tariffName(option);
  const parts = [
    recommended
      ? `Plan liczy się pod taryfę ${name}, najtańszą dla tego domu w raporcie roku.`
      : `Plan liczy się pod taryfę ${name}.`,
  ];

  if (priced.flat) {
    parts.push('W tej dobie ta taryfa ma jedną cenę, więc przesuwanie cykli niczego nie zmienia.');
    return parts.join(' ');
  }

  if (option.zoneSource === 'compass' && compass === null) {
    parts.push(
      `Kompasu PSE na tę dobę nie ma, więc sieci ${option.networkGroup} nie da się wycenić: ` +
        'plan liczy się pod samą cenę giełdową, bez sieci i opłat.',
    );
    return parts.join(' ');
  }

  if (option.zoneSource === 'compass') {
    const source = compassAt === null ? 'z kompasu PSE w pakiecie' : 'z kompasu PSE pobranego razem z ceną';
    parts.push(
      `Krzywa to cena giełdowa plus sieć klasy ${source} i opłaty zmienne, więc plan widzi to, co zapłacisz w każdej godzinie.`,
    );

    const rates = option.distributionPlnPerKwh;
    const windows = classWindows(priced.zones).filter((run) => run.zone === 'S3' || run.zone === 'S4');
    if (windows.length === 0) {
      parts.push(`W tej dobie kompas nie wskazuje godzin do oszczędzania: cała doba jest w klasie S2 (${rate(rates.S2)} zł/kWh).`);
    } else {
      const worst = windows.reduce((a, b) => (b.last - b.first > a.last - a.first ? b : a));
      const label = COMPASS_CLASSES.find((entry) => entry.id === worst.zone).label;
      const normal = worst.zone === 'S4' ? rates.S3 : rates.S2;
      parts.push(
        `W tej dobie kompas wskazuje ${label} (${worst.zone}) ${span(worst, clock)}, gdzie sieć kosztuje ` +
          `${rate(rates[worst.zone])} zł/kWh zamiast ${rate(normal)}.`,
      );
    }
    return parts.join(' ');
  }

  parts.push(
    'Krzywa to cena tej taryfy — energia ze strefy, sieć i opłaty zmienne — a nie cena giełdowa, ' +
      'więc plan widzi to, co zapłacisz w każdej godzinie.',
  );
  return parts.join(' ');
}

/**
 * Everything the day card needs to plan on a tariff: the series, its zones, and
 * the sentence that says which offer it is.
 *
 * @param {object} input
 * @param {import('./tariff.js').TariffOption} input.option
 * @param {import('./tariff.js').TariffTerms} input.terms
 * @param {{startUtc: number, prices: number[]}} input.day
 * @param {number[]|null} [input.compass]
 * @param {number|null} [input.compassAt]
 * @param {boolean} [input.recommended] true when this is the offer the report marks cheapest
 * @param {import('./dayclock.js').DayClock|null} [input.clock]
 * @returns {DayTariff}
 */
export function dayTariffFor({ option, terms, day, compass = null, compassAt = null, recommended = true, clock = null }) {
  // Without the classes a compass tariff has no network charge at all, so the
  // honest fallback is the exchange price the old card used — not a guessed
  // class, and not an exception the page would have to translate.
  const onExchange = option.zoneSource === 'compass' && compass === null;
  const priced = onExchange
    ? { prices: day.prices.slice(), zones: [], ...summarise(day.prices) }
    : dayTariffPrices({ option, terms, day, compass });

  return {
    ...priced,
    onExchange,
    label: onExchange ? 'Cena giełdowa' : `Cena na ${tariffName(option)}`,
    note: describeTariffDay({ option, priced, compass, compassAt, recommended, clock }),
  };
}
