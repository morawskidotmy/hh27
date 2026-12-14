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
import { percent } from './priceforecast.js';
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
 * Days of published prices the card asks for when tomorrow's curve is not out
 * yet: the window the price forecast averages over (`PRICE_SHAPE_DAYS`), plus
 * nothing, because the request ends the day before the one being forecast.
 */
export const HISTORY_DAYS = 14;

/**
 * The fewest complete days a forecast will use. A fortnight is what the model was
 * chosen on; a shorter run is still worth more than a fixed sample day, but below
 * ten days one weekday has no second sample and the shape is one week's accident.
 */
export const MIN_HISTORY_DAYS = 10;

/**
 * The request the card makes for the run of published days a forecast needs.
 *
 * One request, because PSE's OData filter takes a range and `$first` lifts the
 * hundred-row page cap; `$select` drops the fields the parser does not read, so a
 * fortnight is about 115 kB instead of 350. The rows carry the same `dtime_utc`
 * convention as the single day: the instant marks the slot's end.
 *
 * @param {string} dateKey the day being forecast, "YYYY-MM-DD"
 * @param {number} [days]
 * @returns {string}
 */
export function historyUrl(dateKey, days = HISTORY_DAYS) {
  const first = addDays(dateKey, -days);
  const last = addDays(dateKey, -1);
  const filter = `business_date ge '${first}' and business_date le '${last}'`;
  const query = [
    `$filter=${encodeURIComponent(filter)}`,
    `$select=${encodeURIComponent('business_date,dtime_utc,rce_pln')}`,
    // 110 rows a day: a local day is 92, 96 or 100 quarter-hours, never more.
    `$first=${days * 110}`,
  ];
  return `${PSE_PRICES_API}?${query.join('&')}`;
}

/**
 * Read a run of published days into the dense timeline a forecast is fitted on.
 *
 * The run is the **contiguous tail** of complete days ending the day before
 * `dateKey`: a day PSE published with a hole stops the walk, and the days nearer
 * to the forecast are the ones kept. A gap in the middle of the request therefore
 * costs the oldest day and not the whole forecast, which is the difference
 * between one bad publication and a card that cannot answer until it is fixed.
 *
 * @param {unknown} body the parsed JSON of `historyUrl(dateKey, days)`
 * @param {{end: string, days?: number}} options `end` is the day being forecast
 * @returns {{startUtc: number, stepMinutes: number, slots: number, values: number[], days: number, first: string}}
 */
export function readPriceHistory(body, { end, days = HISTORY_DAYS }) {
  const rows = Array.isArray(/** @type {any} */ (body)?.value) ? /** @type {any} */ (body).value : [];
  /** @type {Map<string, Map<number, number>>} */
  const byDate = new Map();

  for (const row of rows) {
    const dateKey = row?.business_date;
    if (typeof dateKey !== 'string') continue;
    const endUtc = Date.parse(`${String(row.dtime_utc).replace(' ', 'T')}Z`);
    if (!Number.isFinite(endUtc)) continue;
    const slot = endUtc - SLOT_MS;
    const value = Number(row.rce_pln);
    if (!Number.isFinite(value)) continue;
    const startUtc = utcFromLocal(dateKey);
    const at = Math.round((slot - startUtc) / SLOT_MS);
    if (at < 0 || at >= slotsInDay(dateKey)) continue;
    if (!byDate.has(dateKey)) byDate.set(dateKey, new Map());
    byDate.get(dateKey).set(at, Math.round(value * 100) / 100);
  }

  /** @param {string} dateKey @returns {number[]|null} the day's prices, or null if it is not whole */
  const wholeDay = (dateKey) => {
    const slots = slotsInDay(dateKey);
    const values = byDate.get(dateKey);
    if (values === undefined || values.size !== slots) return null;
    const out = new Array(slots);
    for (let i = 0; i < slots; i++) {
      const value = values.get(i);
      if (value === undefined) return null;
      out[i] = value;
    }
    return out;
  };

  /** @type {string[]} */
  const kept = [];
  /** @type {number[][]} */
  const runs = [];
  for (let back = 1; back <= days; back++) {
    const dateKey = addDays(end, -back);
    const day = wholeDay(dateKey);
    if (day === null) break;
    kept.unshift(dateKey);
    runs.unshift(day);
  }

  if (kept.length < MIN_HISTORY_DAYS) {
    throw new DayError('unpublished', `${kept.length} whole days of prices before ${end}, ${MIN_HISTORY_DAYS} needed`);
  }

  return {
    startUtc: utcFromLocal(kept[0]),
    stepMinutes: SLOT_MINUTES,
    slots: runs.reduce((total, day) => total + day.length, 0),
    values: runs.flat(),
    days: kept.length,
    first: kept[0],
  };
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
 * @param {'live'|'forecast'|'sample'} input.kind
 * @param {string} input.date       the day on the card
 * @param {number} input.now        when the page asked, epoch milliseconds
 * @param {SampleReason|null} [input.reason] why the card is not on tomorrow
 * @param {{days: number, share: number}|null} [input.error] a forecast day's measured error
 * @returns {{
 *   heading: string,
 *   flag: {text: string, tone: 'warn'|'calm'}|null,
 *   provenance: string,
 *   method: string,
 *   carbonNote: string|null,
 * }}
 */
export function describeDay({ kind, date, now, reason = null, error = null }) {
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

  // A forecast day is not a failure — before the afternoon it is the normal state
  // of the market — but it is the one state where the curve itself is the model's,
  // so it carries its measured error in the same sentence that says so.
  if (kind === 'forecast') {
    if (error === null) throw new Error('a forecast day needs the error of the forecast it shows');
    if (error.days < 10) throw new Error(`${error.days} days is not a forecast window the copy can name`);
    const tomorrow = date === tomorrowKey(now);
    const fetched = localClock(now);
    const share = percent(error.share);
    return {
      heading: tomorrow ? 'Plan na jutro' : `Plan na ${label}`,
      flag: {
        text:
          `PSE nie opublikowało jeszcze ceny na ${tomorrow ? 'jutro' : shortDate(date)}. ` +
          `Plan liczy się na prognozie z ${error.days} dób, która na roku 2025 myliła się o ${share} ceny dnia.`,
        tone: 'warn',
      },
      provenance: `prognoza ceny z ${error.days} dób, pobranych dziś o ${fetched}`,
      method:
        `PSE nie opublikowało jeszcze ceny na ${label}, więc cena rynkowa jest prognozą: średnia cena z ${error.days} dób ` +
        'o tej samej porze dnia plus wczorajsze odchylenie od niej. ' +
        `Na roku 2025 ta prognoza myliła się o ${share} ceny dnia. Zużycie domu to prognoza modelu na ten dzień.`,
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
