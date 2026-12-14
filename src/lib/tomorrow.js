/**
 * The day the plan card shows, and which of its two sides is a forecast.
 *
 * The card draws two curves and plans a household against them. Three things
 * have to be true for the picture to be honest, and none of them is visible in
 * the numbers:
 *
 * 1. **The price curve is published, not predicted.** PSE publishes the
 *    day-ahead price for a whole local day by the afternoon before it, at
 *    `api.raporty.pse.pl`, and that endpoint answers a browser directly
 *    (`access-control-allow-origin: *`), so the card can read the curve for
 *    tomorrow instead of the fixed day bundled with the repository. A price
 *    that PSE has not published yet is not a forecast this product makes.
 * 2. **The household's side is a forecast.** The background the fuse carries is
 *    fitted on the household's own year (`src/lib/forecast.js`), and the card
 *    says so on both days.
 * 3. **The emission curve only exists after the fact.** Carbon intensity comes
 *    from the measured generation mix, which energy-charts publishes once the
 *    quarter-hours have happened, and its API refuses cross-origin reads, so
 *    tomorrow has a price and no grams. The card says that rather than drawing
 *    yesterday's mix under tomorrow's prices.
 *
 * That is why the module keeps one bundled day with both curves and one live day
 * with a price: the slider needs the pair, the plan needs tomorrow. Everything a
 * reader sees about the day's provenance is written here, so the sentences can
 * be tested against the state that produced them instead of only against a
 * screenshot.
 *
 * **A local day is 92, 96 or 100 quarter-hours.** The card used to refuse a
 * clock-change day because its hour labels counted 96ths of a day and would have
 * been an hour off after the transition. `src/lib/dayclock.js` now reads the
 * clock from the day's own start instant, and the appliance windows, the chart's
 * grid and every sentence follow it, so a published day of 92 or 100 quarter-
 * hours is drawn and planned like any other.
 */

import { COMPASS_CLASSES } from './compass.js';
import { addDays, localClock, localDateKey, utcFromLocal } from './warsaw.js';

/** Minutes in one slot of the Polish day-ahead market. */
export const SLOT_MINUTES = 15;

const SLOT_MS = SLOT_MINUTES * 60_000;

/**
 * PSE's day-ahead price entity, the one the bundled price year also comes from.
 */
export const PSE_PRICES_API = 'https://api.raporty.pse.pl/api/rce-pln';

/**
 * PSE's Energetyczny Kompas, the class of every hour, which is the network zone
 * schedule of G14dynamic. It is published for the next local day as well, from
 * the same host and with the same cross-origin permission as the price, so the
 * day card can price a compass tariff for tomorrow instead of a fixed day.
 */
export const PSE_COMPASS_API = 'https://api.raporty.pse.pl/api/pdgsz';

/**
 * A day we cannot draw, with the reason the card prints.
 *
 * `unpublished` is not a failure — it is the normal state of the market before
 * the afternoon — so it travels as a reason rather than as an exception the page
 * has to translate.
 */
export class DayError extends Error {
  /**
   * @param {'unpublished'|'incomplete'} reason
   * @param {string} message
   */
  constructor(reason, message) {
    super(message);
    this.name = 'DayError';
    this.reason = reason;
  }
}

/**
 * Tomorrow's local date, "YYYY-MM-DD", as the reader's clock sees it.
 *
 * @param {number} [now] epoch milliseconds
 * @returns {string}
 */
export function tomorrowKey(now = Date.now()) {
  return addDays(localDateKey(now), 1);
}

/**
 * The request the card makes for one local day. The filter is OData, so the
 * quotes are encoded rather than pasted.
 *
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {string}
 */
export function tomorrowUrl(dateKey) {
  return `${PSE_PRICES_API}?$filter=${encodeURIComponent(`business_date eq '${dateKey}'`)}`;
}

/**
 * Quarter-hours in one local day: 96, or 92 and 100 on the two days the clocks
 * change. Derived from the calendar rather than assumed, because a missing slot
 * on those days is not a gap.
 *
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {number}
 */
export function slotsInDay(dateKey) {
  return Math.round((utcFromLocal(addDays(dateKey, 1)) - utcFromLocal(dateKey)) / SLOT_MS);
}

/**
 * Read PSE's answer for one day into the price series the card draws.
 *
 * The response marks the **end** of each 15-minute period in `dtime_utc`, so a
 * slot starts one step earlier; the rows are placed by that instant rather than
 * by their order, and the result has to cover the local day exactly once. A day
 * that is missing a quarter-hour is refused instead of filled: on the card, a
 * repeated price would move a wash by 0,00 zł and look like a finding.
 *
 * @param {unknown} body the parsed JSON of `tomorrowUrl(dateKey)`
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {{date: string, startUtc: number, prices: number[]}}
 */
export function readPublishedDay(body, dateKey) {
  const rows = Array.isArray(/** @type {any} */ (body)?.value) ? /** @type {any} */ (body).value : [];
  if (rows.length === 0) throw new DayError('unpublished', `PSE has no prices for ${dateKey}`);

  const startUtc = utcFromLocal(dateKey);
  const expected = slotsInDay(dateKey);
  /** @type {Map<number, number>} */
  const bySlot = new Map();

  for (const row of rows) {
    if (row?.business_date !== dateKey) {
      throw new DayError('incomplete', `a row belongs to ${row?.business_date}, not ${dateKey}`);
    }
    const endUtc = Date.parse(`${String(row.dtime_utc).replace(' ', 'T')}Z`);
    if (!Number.isFinite(endUtc)) {
      throw new DayError('incomplete', `unreadable dtime_utc ${row.dtime_utc} on ${dateKey}`);
    }
    const value = Number(row.rce_pln);
    if (!Number.isFinite(value)) {
      throw new DayError('incomplete', `price ${row.rce_pln} on ${dateKey} is not a number`);
    }
    const slot = endUtc - SLOT_MS;
    if (bySlot.has(slot)) {
      throw new DayError('incomplete', `two prices for the slot starting ${new Date(slot).toISOString()}`);
    }
    bySlot.set(slot, Math.round(value * 100) / 100);
  }

  if (bySlot.size !== expected) {
    throw new DayError('incomplete', `${bySlot.size} quarter-hours for ${dateKey}, expected ${expected}`);
  }

  const prices = new Array(expected);
  for (let i = 0; i < expected; i++) {
    const value = bySlot.get(startUtc + i * SLOT_MS);
    if (value === undefined) {
      throw new DayError('incomplete', `no price for slot ${i} of ${dateKey}`);
    }
    prices[i] = value;
  }

  return { date: dateKey, startUtc, prices };
}

/**
 * The request the card makes for one day's compass. The query keeps only the
 * rows PSE marks active, which is what the distribution operator settles on.
 *
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {string}
 */
export function compassUrl(dateKey) {
  return `${PSE_COMPASS_API}?$filter=${encodeURIComponent(`business_date eq '${dateKey}' and is_active eq true`)}`;
}

/**
 * Read PSE's compass answer for one day into one class per quarter-hour.
 *
 * The compass is **hourly** and `dtime_utc` marks the *start* of the hour here,
 * unlike the 15-minute price and load entities where it marks the end of the
 * period — the two conventions are easy to confuse, so the arithmetic below is
 * the one `scripts/fetch-compass.mjs` uses for the bundled year. Each hour
 * covers four quarter-hours, and PSE republishes an hour as the system moves, so
 * where two active rows carry the same hour the later publication wins.
 *
 * A day with a missing hour is refused rather than filled: a repeated class
 * would price a quarter-hour at a rate the operator never charged, and the card
 * would show a plan built on it.
 *
 * @param {unknown} body the parsed JSON of `compassUrl(dateKey)`
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {{date: string, startUtc: number, classes: number[]}}
 */
export function readPublishedCompass(body, dateKey) {
  const rows = Array.isArray(/** @type {any} */ (body)?.value) ? /** @type {any} */ (body).value : [];
  const active = rows.filter((row) => row?.is_active === true);
  if (active.length === 0) throw new DayError('unpublished', `PSE has no compass for ${dateKey}`);

  const startUtc = utcFromLocal(dateKey);
  const expected = slotsInDay(dateKey);
  const endUtc = startUtc + expected * SLOT_MS;
  /** @type {Map<number, {code: number, published: string}>} */
  const byHour = new Map();

  for (const row of active) {
    if (row.business_date !== dateKey) {
      throw new DayError('incomplete', `a compass row belongs to ${row?.business_date}, not ${dateKey}`);
    }
    const hourUtc = Date.parse(`${String(row.dtime_utc).replace(' ', 'T')}Z`);
    if (!Number.isFinite(hourUtc)) {
      throw new DayError('incomplete', `unreadable compass dtime_utc ${row.dtime_utc} on ${dateKey}`);
    }
    const code = Number(row.usage_fcst);
    if (!COMPASS_CLASSES.some((entry) => entry.code === code)) {
      throw new DayError('incomplete', `compass class ${row.usage_fcst} on ${dateKey} is not a class`);
    }
    if (hourUtc < startUtc || hourUtc + 4 * SLOT_MS > endUtc) {
      throw new DayError('incomplete', `a compass hour starts at ${new Date(hourUtc).toISOString()}, outside ${dateKey}`);
    }
    const published = String(row.publication_ts ?? '');
    const seen = byHour.get(hourUtc);
    if (seen === undefined || published > seen.published) byHour.set(hourUtc, { code, published });
  }

  /** @type {(number|null)[]} */
  const classes = new Array(expected).fill(null);
  for (const [hourUtc, { code }] of byHour) {
    const first = Math.round((hourUtc - startUtc) / SLOT_MS);
    for (let k = 0; k < 4; k++) {
      if (classes[first + k] !== null) {
        throw new DayError('incomplete', `two compass hours cover slot ${first + k} of ${dateKey}`);
      }
      classes[first + k] = code;
    }
  }

  const missing = classes.filter((value) => value === null).length;
  if (missing > 0) {
    throw new DayError('incomplete', `${missing} quarter-hours of the compass are missing on ${dateKey}`);
  }

  return { date: dateKey, startUtc, classes: /** @type {number[]} */ (classes) };
}

/**
 * @typedef {'pending'|'unpublished'|'unreachable'|'invalid'|'chosen'} SampleReason
 */

/** Why the card is not on tomorrow's curve, in one clause each. */
const SAMPLE_REASON = {
  pending: 'Szukam krzywej opublikowanej na jutro; na razie widzisz ostatnią dobę z obiema krzywymi.',
  unpublished: 'PSE nie opublikowało jeszcze ceny na jutro, więc widzisz ostatnią dobę z obiema krzywymi.',
  unreachable: 'Ceny na jutro nie udało się pobrać (brak sieci?), więc widzisz ostatnią dobę z obiema krzywymi.',
  invalid: 'Odpowiedź PSE o cenie na jutro nie była kompletną dobą, więc widzisz ostatnią dobę z obiema krzywymi.',
  chosen: 'Doba przykładowa: ostatnia, dla której mamy i cenę, i emisję.',
};

const WEEKDAYS = ['niedzielę', 'poniedziałek', 'wtorek', 'środę', 'czwartek', 'piątek', 'sobotę'];

const MONTHS = [
  'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
  'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia',
];

/**
 * A local date as a Polish phrase with the weekday: "wtorek 15 grudnia 2026".
 * The weekday is in the accusative because every caller writes "na <date>".
 *
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {string}
 */
export function dateLabel(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${WEEKDAYS[weekday]} ${day} ${MONTHS[month - 1]} ${year}`;
}

/**
 * The day and the month alone, for a button that has no room for a year:
 * "15 grudnia". Two days on the same card are weeks apart at most.
 *
 * @param {string} dateKey "YYYY-MM-DD"
 * @returns {string}
 */
export function shortDate(dateKey) {
  const [, month, day] = dateKey.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}

/**
 * The day card's opening, split into the pieces the page draws and the
 * sentences the terminal prints.
 *
 * The card used to open with two paragraphs of small print — what the curve is,
 * when it was fetched, what the household side is, and, in the third sentence,
 * the one fact a reader can act on. `flag` is that paragraph only when it is
 * news: a card that is not on tomorrow's curve has to say so before its figures
 * read as tomorrow's, and a card that is says nothing. `provenance` is the
 * caption that survives every day: which curve, and when it was fetched. The
 * page adds what the curve is made of and the household's forecast beside it,
 * because those come from the tariff and from this card's own forecast.
 * `method` is the same facts in full sentences, for `npm run tomorrow`.
 *
 * `carbonNote` is the sentence for the slider block, and it is null when the day
 * has an emission curve: then the slider's own sentence describes the trade-off
 * and there is nothing missing to explain.
 *
 * @param {object} input
 * @param {'live'|'sample'} input.kind
 * @param {string} input.date       the day on the card
 * @param {number} input.now        when the page asked, epoch milliseconds
 * @param {SampleReason|null} [input.reason] why the card is not on tomorrow
 * @returns {{
 *   heading: string,
 *   flag: {text: string, tone: 'warn'|'calm'}|null,
 *   provenance: string,
 *   method: string,
 *   carbonNote: string|null,
 * }}
 */
export function describeDay({ kind, date, now, reason = null }) {
  const label = dateLabel(date);

  if (kind === 'live') {
    const tomorrow = date === tomorrowKey(now);
    const fetched = localClock(now);
    return {
      heading: tomorrow ? 'Plan na jutro' : `Plan na ${label}`,
      flag: null,
      provenance: `krzywa PSE${tomorrow ? '' : ` na ${shortDate(date)}`}, pobrana dziś o ${fetched}`,
      method:
        `Cena rynkowa to krzywa PSE z rynku dnia następnego, opublikowana na ${label} i pobrana dziś o ${fetched}. ` +
        'Zużycie domu to prognoza modelu na ten dzień.',
      carbonNote:
        'Suwak złoty/CO₂ potrzebuje emisji, a tej karta nie ma: PSE publikuje cenę dzień wcześniej, ' +
        'a miks wytwórczy dopiero po dobie. Plan poniżej liczy się więc wyłącznie w złotych.',
    };
  }

  if (reason === null || SAMPLE_REASON[reason] === undefined) {
    throw new Error(`the sample day needs a reason, got ${String(reason)}`);
  }

  return {
    heading: 'Plan na dzień',
    // A day the reader switched to by hand is a choice, not a failure, so it
    // keeps the neutral tone the failure sentences do not get.
    flag: { text: SAMPLE_REASON[reason], tone: reason === 'chosen' ? 'calm' : 'warn' },
    provenance: `krzywa PSE na ${shortDate(date)} · emisja z tego dnia`,
    method:
      `${SAMPLE_REASON[reason]} Cena rynkowa to krzywa PSE z rynku dnia następnego na ${label}. ` +
      'Zużycie domu to prognoza modelu na ten dzień. Emisja to rzeczywisty miks wytwórczy z tego dnia, ' +
      'energy-charts.info / Fraunhofer ISE, CC BY 4.0.',
    carbonNote: null,
  };
}
