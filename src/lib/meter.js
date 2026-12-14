/**
 * A household's own year, from a meter export.
 *
 * Every other number in the product rests on `profile.js`, which builds a year
 * out of eight answers. This module replaces that estimate with the household's
 * own measurement: a CSV of timestamped kilowatt-hours, parsed in the browser
 * and never uploaded.
 *
 * Two problems stand between a real export and a bill, and this file solves
 * both.
 *
 * **The file is not a year of quarter-hours.** It is whatever range, step and
 * unit the seller's portal offered: 15-minute, 30-minute or hourly; kWh per
 * interval, average kW, Wh, or a cumulative register; a decimal comma; a header
 * in Polish. `parseMeterCsv` turns any of those into 96 quarter-hour values per
 * local day, in kWh, and refuses — in Polish, naming the line — the files it
 * cannot read.
 *
 * **The file is not on the bundled timeline.** The audit replays the 2025 price
 * year, and a meter export almost never covers 2025. So `meterYear` places each
 * measured day where the calendar says it belongs: a slot takes the value
 * measured on the **same weekday, nearest day of the year**. A full-year export
 * is therefore reproduced to the day, and a month's export lends its own shape
 * to the rest of the year rather than being dropped.
 *
 * A partial export cannot say how much the household uses in the months it does
 * not cover, so the year keeps the measured daily shape and borrows only the
 * **season** from the questionnaire's model: a day is scaled by how much heavier
 * or lighter the model says it is than the measured day it borrowed from, and the
 * whole year is then normalised to what the meter says a year is worth. A file of
 * two winter months for a heat-pump house therefore has the meter's winter
 * evenings and the model's summer, not a year of Novembers.
 *
 * Everything here is deterministic and synchronous. No network, no clock.
 */

import { calendarAt, calendarFor } from './calendar.js';
import { utcFromLocal } from './warsaw.js';

/** Minutes covered by one slot of the bundled timeline. */
const STEP_MINUTES = 15;
const SLOTS_PER_DAY = (24 * 60) / STEP_MINUTES;

/** A file shorter than this cannot describe a week of habits, let alone a year. */
export const MIN_DAYS = 28;

/** Coverage from which the year needs no calibration against the model. */
export const FULL_YEAR_DAYS = 300;

/** The intervals a meter portal actually offers. */
const STEPS = new Set([15, 30, 60]);

/** Start of each month in a 365-day frame, so a day of the year is one number. */
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

/**
 * A file we cannot read, with the Polish sentence the interface prints. It is a
 * separate class so the page can tell "this file is wrong" from "the code is
 * wrong": only the first one is the household's to fix.
 */
export class MeterError extends Error {
  /** @param {string} message Polish, user-facing, naming the line or the count. */
  constructor(message) {
    super(message);
    this.name = 'MeterError';
  }
}

/**
 * Where a calendar day sits in a 365-day frame. A leap day shares 28 February's
 * index: the nearest-neighbour search needs a position, not a second 29th.
 *
 * @param {number} month 1-12
 * @param {number} day 1-31
 * @returns {number} 0-364
 */
function frameDay(month, day) {
  return MONTH_START[month - 1] + Math.min(day, month === 2 ? 28 : 31) - 1;
}

/* ------------------------------------------------------------------ reading */

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/;
const DAY_MONTH_YEAR = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

const pad = (n) => String(n).padStart(2, '0');

/**
 * A timestamp cell, as a local date key and a clock, or null.
 *
 * Both orders a Polish portal prints are accepted — ISO and `DD.MM.YYYY` — with
 * an optional clock. An explicit offset or `Z` is honoured; a bare timestamp is
 * local Polish time, which is what the household's own clock and the bundled
 * timeline both use.
 *
 * @param {string} cell
 * @returns {{dateKey: string, hhmm: string, instant: number | null} | null}
 */
function parseStamp(cell) {
  const text = cell.trim();
  let match = ISO.exec(text);
  if (match !== null) {
    const [, year, month, day, hh = '0', mm = '0', , zone] = match;
    const dateKey = `${year}-${pad(Number(month))}-${pad(Number(day))}`;
    const hhmm = `${pad(Number(hh))}:${pad(Number(mm))}`;
    if (zone === undefined) return { dateKey, hhmm, instant: null };

    const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hh), Number(mm));
    const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
    return { dateKey, hhmm, instant: utc - offset * 60_000 };
  }

  match = DAY_MONTH_YEAR.exec(text);
  if (match !== null) {
    const [, day, month, year, hh = '0', mm = '0'] = match;
    return { dateKey: `${year}-${pad(Number(month))}-${pad(Number(day))}`, hhmm: `${pad(Number(hh))}:${pad(Number(mm))}`, instant: null };
  }

  return null;
}

/**
 * A number cell, in either decimal convention, or NaN.
 *
 * @param {string} cell
 * @returns {number}
 */
function parseNumber(cell) {
  const cleaned = cell.replace(/[\s\u00a0']/g, '').replace(',', '.');
  if (cleaned === '') return Number.NaN;
  return Number(cleaned);
}

/** `true` for a cell that holds a clock and nothing else. */
function isClock(cell) {
  return CLOCK.test(cell.trim());
}

/** `true` for a cell that holds a number and nothing else. */
function isNumber(cell) {
  return Number.isFinite(parseNumber(cell));
}

/**
 * What the value column measures. A portal says it in the header, and getting
 * it wrong is a factor of four, so the header is read rather than guessed.
 *
 * @param {string[]} header cells of the header row, or an empty array
 * @returns {{unit: 'kWh'|'kW'|'Wh'|'reading', column: number | null}}
 */
function readUnits(header) {
  const text = header.join(' ');
  /** @param {RegExp} pattern */
  const find = (pattern) => {
    const at = header.findIndex((cell) => pattern.test(cell));
    return at === -1 ? null : at;
  };

  // The unit is decided by the whole header and the column by the cell that
  // names it, so a table with both a power and an energy column reads the one
  // the unit came from.
  if (/odczyt|stan licznika|narastaj|kumulac/i.test(text)) {
    return { unit: 'reading', column: find(/odczyt|stan|narastaj|kumulac/i) };
  }
  if (/kwh|energi|zużyc|zuzyc/i.test(text)) return { unit: 'kWh', column: find(/kwh|energi|zużyc|zuzyc/i) };
  if (/moc|\bkw\b/i.test(text)) return { unit: 'kW', column: find(/moc|\bkw\b/i) };
  if (/\bwh\b/i.test(text)) return { unit: 'Wh', column: find(/\bwh\b/i) };
  return { unit: 'kWh', column: null };
}

/**
 * Split a CSV body into cells, choosing the separator the file actually uses.
 * A Polish export is usually semicolon-separated precisely because its decimals
 * are commas, so the separator is read from the line rather than assumed.
 *
 * @param {string} line
 * @returns {string[]}
 */
function cellsOf(line) {
  const separator = line.includes(';') ? ';' : line.includes('\t') ? '\t' : ',';
  return line.split(separator).map((cell) => cell.trim().replace(/^"|"$/g, ''));
}

/**
 * @typedef {object} MeterDay
 * @property {number} frameDay   0-364, for the nearest-neighbour search
 * @property {number} weekday    0 = Sunday
 * @property {Float64Array} kwh  96 quarter-hours, kWh, NaN where not measured
 * @property {number} total      kWh measured on the day
 */

/**
 * @typedef {object} MeterFile
 * @property {number} stepMinutes 15, 30 or 60
 * @property {'kWh'|'kW'|'Wh'|'reading'} unit  what the value column holds
 * @property {MeterDay[]} days    measured local days, in calendar order
 * @property {number} coverage    distinct local days
 * @property {number} totalKwh    energy in the whole file
 * @property {string} firstDate   "YYYY-MM-DD"
 * @property {string} lastDate    "YYYY-MM-DD"
 * @property {number} rows        data rows read
 */

/**
 * Read a meter export into quarter-hour days.
 *
 * The file may be 15, 30 or 60 minutes; each row's energy is spread over the
 * quarter-hours it covers, and an hourly row is therefore four equal slots. That
 * is wrong for a load that switches inside the hour and better than refusing the
 * file, and the interface says which step it read.
 *
 * @param {string} text
 * @returns {MeterFile}
 */
export function parseMeterCsv(text) {
  // The physical line of every row is kept, so an error names the line the
  // household sees in its editor even after blank and comment lines are dropped.
  /** @type {string[]} */
  const lines = [];
  /** @type {number[]} */
  const lineNumbers = [];
  text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .forEach((raw, at) => {
      const line = raw.trim();
      if (line === '' || line.startsWith('#')) return;
      lines.push(line);
      lineNumbers.push(at + 1);
    });

  if (lines.length === 0) {
    throw new MeterError(
      'Plik jest pusty. Wgraj eksport z licznika w CSV: kolumna z datą i godziną oraz kolumna z kWh.',
    );
  }

  const first = cellsOf(lines[0]);
  const hasHeader = !first.some(isNumber);
  if (lines.length === 1) {
    throw new MeterError(
      hasHeader
        ? 'W pliku jest tylko nagłówek — nie ma ani jednego pomiaru.'
        : 'W pliku jest jeden wiersz. Do wyboru taryfy potrzebny jest co najmniej miesiąc pomiarów.',
    );
  }
  const header = hasHeader ? first : [];
  const { unit, column } = readUnits(header);
  const body = hasHeader ? lines.slice(1) : lines;

  const sample = cellsOf(body[0]);
  const stampColumn = sample.findIndex((cell) => parseStamp(cell) !== null);
  if (stampColumn === -1) {
    throw new MeterError(
      `Nie znajduję kolumny z datą w pierwszym wierszu danych („${body[0]}”). Oczekuję np. 2026-11-02 13:45 albo 02.11.2026 13:45.`,
    );
  }
  const clockColumn = isClock(sample[stampColumn]) ? -1 : sample.findIndex((cell, at) => at !== stampColumn && isClock(cell));

  // The value column: the one the header named, or the last number in the row.
  // A header whose column order does not match the data falls back rather than
  // refusing a file it can read.
  let valueColumn = column === null ? -1 : column;
  if (valueColumn < 0 || !isNumber(sample[valueColumn] ?? '')) {
    valueColumn = -1;
    for (let at = sample.length - 1; at >= 0; at--) {
      if (at !== stampColumn && at !== clockColumn && isNumber(sample[at])) {
        valueColumn = at;
        break;
      }
    }
  }
  if (valueColumn < 0) {
    throw new MeterError(`Nie znajduję kolumny z energią w pierwszym wierszu danych („${body[0]}”).`);
  }

  /** @type {{instant: number, dateKey: string, hhmm: string, value: number}[]} */
  const rows = [];
  for (let at = 0; at < body.length; at++) {
    const line = lineNumbers[at + (hasHeader ? 1 : 0)] ?? at + 1;
    const cells = cellsOf(body[at]);
    const stamp = parseStamp(cells[stampColumn] ?? '');
    if (stamp === null) {
      throw new MeterError(`Nie rozumiem daty „${cells[stampColumn] ?? ''}” w wierszu ${line}.`);
    }
    let hhmm = stamp.hhmm;
    if (clockColumn >= 0) {
      const clock = CLOCK.exec((cells[clockColumn] ?? '').trim());
      if (clock === null) throw new MeterError(`Nie rozumiem godziny „${cells[clockColumn] ?? ''}” w wierszu ${line}.`);
      hhmm = `${pad(Number(clock[1]))}:${clock[2]}`;
    }
    const value = parseNumber(cells[valueColumn] ?? '');
    if (!Number.isFinite(value)) {
      throw new MeterError(`Nie rozumiem wartości „${cells[valueColumn] ?? ''}” w wierszu ${line}.`);
    }
    if (value < 0) {
      throw new MeterError(`Wartość ujemna w wierszu ${line}: „${cells[valueColumn]}”. Licznik nie oddaje prądu.`);
    }
    rows.push({ instant: stamp.instant ?? utcFromLocal(stamp.dateKey, hhmm), dateKey: stamp.dateKey, hhmm, value });
  }

  rows.sort((a, b) => a.instant - b.instant);

  // How many days the file covers, before anything is placed: a file of three
  // days is not a step problem, it is too short to choose a tariff on, and the
  // sentence should say so rather than complain about its resolution.
  const covered = new Set(rows.map((row) => row.dateKey));
  if (covered.size < MIN_DAYS) {
    throw new MeterError(
      `Plik obejmuje ${covered.size} ${covered.size === 1 ? 'dzień' : 'dni'}. Do wyboru taryfy potrzebny jest co najmniej ${MIN_DAYS} dni, a najlepiej cały rok — wgraj dłuższy eksport.`,
    );
  }

  // The step is the median gap: a missing row, a gap between two exports or a
  // repeated hour in October must not change what the file's resolution is. The
  // lower median keeps a file with half its rows missing on its finer step,
  // which understates energy rather than doubling it.
  const gaps = [];
  for (let at = 1; at < rows.length; at++) {
    const gap = Math.round((rows[at].instant - rows[at - 1].instant) / 60_000);
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) throw new MeterError('Wszystkie wiersze mają tę samą godzinę — nie ma czego rozłożyć na kwadranse.');
  gaps.sort((a, b) => a - b);
  const stepMinutes = gaps[(gaps.length - 1) >> 1];
  if (!STEPS.has(stepMinutes)) {
    throw new MeterError(`Odstęp między pomiarami to ${stepMinutes} minut. Obsługujemy 15, 30 i 60 minut.`);
  }
  const subSlots = stepMinutes / STEP_MINUTES;

  /** @type {Map<string, {frameDay: number, weekday: number, sum: Float64Array, count: Uint8Array}>} */
  const days = new Map();
  let totalKwh = 0;
  let previous = Number.NaN;

  for (const row of rows) {
    const moment = calendarAt(row.instant);
    const dateKey = `${moment.year}-${pad(moment.month)}-${pad(moment.day)}`;

    // A cumulative register says where the counter stands, not what was used.
    // The first reading is the opening position and carries no energy.
    let kwh;
    if (unit === 'reading') {
      if (!Number.isFinite(previous)) {
        previous = row.value;
        continue;
      }
      kwh = row.value - previous;
      previous = row.value;
      if (kwh < 0) {
        throw new MeterError(
          `Licznik maleje w wierszu ${row.dateKey} ${row.hhmm} (${row.value} po wcześniejszym odczycie). To nie jest narastający odczyt — wgraj plik z energią każdego kwadransa.`,
        );
      }
    } else if (unit === 'kW') {
      kwh = row.value * (stepMinutes / 60);
    } else if (unit === 'Wh') {
      kwh = row.value / 1000;
    } else {
      kwh = row.value;
    }

    totalKwh += kwh;
    const perSlot = kwh / subSlots;

    for (let sub = 0; sub < subSlots; sub++) {
      const at = row.instant + sub * STEP_MINUTES * 60_000;
      const when = calendarAt(at);
      const key = `${when.year}-${pad(when.month)}-${pad(when.day)}`;
      let day = days.get(key);
      if (day === undefined) {
        day = {
          frameDay: frameDay(when.month, when.day),
          weekday: when.weekday,
          sum: new Float64Array(SLOTS_PER_DAY),
          count: new Uint8Array(SLOTS_PER_DAY),
        };
        days.set(key, day);
      }
      const slot = Math.floor(when.minutes / STEP_MINUTES);
      day.sum[slot] += perSlot;
      day.count[slot] += 1;
    }
  }

  if (days.size === 0) throw new MeterError('Plik nie zawiera ani jednego pomiaru z datą.');
  if (totalKwh <= 0) throw new MeterError('Wszystkie pomiary w pliku są zerowe — nie ma czego wycenić.');

  const keys = [...days.keys()].sort();
  const measured = keys.map((key) => {
    const day = days.get(key);
    const kwh = new Float64Array(SLOTS_PER_DAY).fill(Number.NaN);
    let total = 0;
    for (let slot = 0; slot < SLOTS_PER_DAY; slot++) {
      if (day.count[slot] === 0) continue;
      kwh[slot] = day.sum[slot] / day.count[slot];
      total += kwh[slot];
    }
    return { frameDay: day.frameDay, weekday: day.weekday, kwh, total };
  });

  return {
    stepMinutes,
    unit,
    days: measured,
    coverage: measured.length,
    totalKwh,
    firstDate: keys[0],
    lastDate: keys[keys.length - 1],
    rows: rows.length,
  };
}

/* ------------------------------------------------------------------- a year */

/**
 * @typedef {object} MeterYear
 * @property {number[]} kwhPerSlot    the measured year on the bundled timeline
 * @property {number} annualKwh
 * @property {number[]} byMonth
 * @property {number[]} byHour
 * @property {number} peakHour
 * @property {number} winterSummerRatio
 * @property {number} factor          what the calibration multiplied the year by
 * @property {boolean} calibrated     whether the model calibrated a partial file
 */

/**
 * The measured days, placed on the timeline the report replays.
 *
 * A timeline slot takes the value measured on the same weekday at the nearest
 * day of the year, so a full-year export is reproduced day for day and a short
 * one lends its shape. A file that covers less than a year is then calibrated:
 * the model says how much those same calendar days are worth in a year, and the
 * ratio carries the measured level into the months the file does not cover.
 *
 * @param {MeterFile} file
 * @param {{startUtc: number, stepMinutes: number, slots: number}} timeline
 * @param {{model?: {kwhPerSlot: number[], annualKwh: number} | null}} [options]
 * @returns {MeterYear}
 */
export function meterYear(file, timeline, { model = null } = {}) {
  const calendar = calendarFor(timeline);
  const slots = timeline.slots;

  /** @type {number[][]} measured day indices, one list per weekday */
  const byWeekday = Array.from({ length: 7 }, () => []);
  file.days.forEach((day, index) => byWeekday[day.weekday].push(index));
  for (const list of byWeekday) list.sort((a, b) => file.days[a].frameDay - file.days[b].frameDay);

  // What to use where a measured day has no value for a slot: that weekday's
  // own average at that clock time, then the file's average, then zero. Only
  // the days the clock skips a quarter-hour on can need this.
  const weekdaySum = Array.from({ length: 7 }, () => new Float64Array(SLOTS_PER_DAY));
  const weekdayCount = Array.from({ length: 7 }, () => new Uint16Array(SLOTS_PER_DAY));
  const slotSum = new Float64Array(SLOTS_PER_DAY);
  const slotCount = new Uint16Array(SLOTS_PER_DAY);
  for (const day of file.days) {
    for (let slot = 0; slot < SLOTS_PER_DAY; slot++) {
      const value = day.kwh[slot];
      if (!Number.isFinite(value)) continue;
      weekdaySum[day.weekday][slot] += value;
      weekdayCount[day.weekday][slot] += 1;
      slotSum[slot] += value;
      slotCount[slot] += 1;
    }
  }

  // One nearest measured day per (calendar day, weekday): 2 555 lookups rather
  // than one per slot.
  const nearest = new Int16Array(365 * 8).fill(-1);
  for (let at = 0; at < 365; at++) {
    for (let weekday = 0; weekday < 7; weekday++) {
      const list = byWeekday[weekday];
      if (list.length === 0) continue;
      let best = -1;
      let bestDistance = Infinity;
      for (const index of list) {
        const distance = Math.abs(file.days[index].frameDay - at);
        const cyclic = distance > 182 ? 365 - distance : distance;
        if (cyclic < bestDistance) {
          bestDistance = cyclic;
          best = index;
        }
      }
      nearest[at * 8 + weekday] = best;
    }
  }

  // The model's weight for each day of the year, so a day the file does not
  // cover is as heavy as the model says that date is. Without a model every day
  // weighs the same and the year is the file's shape, unchanged.
  const modelDay = new Float64Array(365);
  if (model !== null) {
    for (let i = 0; i < slots; i++) {
      modelDay[frameDay(calendar.month[i], calendar.day[i])] += model.kwhPerSlot[i];
    }
  }

  const kwhPerSlot = new Array(slots);
  let aligned = 0;
  for (let i = 0; i < slots; i++) {
    const at = frameDay(calendar.month[i], calendar.day[i]);
    const weekday = calendar.weekday[i];
    const slot = Math.floor(calendar.minutes[i] / STEP_MINUTES);
    const index = nearest[at * 8 + weekday];

    let value = index >= 0 ? file.days[index].kwh[slot] : Number.NaN;
    if (!Number.isFinite(value) && weekdayCount[weekday][slot] > 0) {
      value = weekdaySum[weekday][slot] / weekdayCount[weekday][slot];
    }
    if (!Number.isFinite(value) && slotCount[slot] > 0) value = slotSum[slot] / slotCount[slot];
    if (!Number.isFinite(value)) value = 0;

    // The season. A December day borrowed for July is divided by how much
    // heavier December is in the model; a full-year file has nothing to borrow
    // and this is exactly one.
    if (index >= 0) {
      const borrowed = modelDay[file.days[index].frameDay];
      if (borrowed > 0) value *= modelDay[at] / borrowed;
    }

    kwhPerSlot[i] = value;
    aligned += value;
  }

  // The level. A partial file says how much the household uses on the days it
  // covers and nothing about the rest, so the year is normalised to what the
  // meter says a year is worth: the model's total, times how much heavier the
  // measured days were than the model's own.
  let factor = 1;
  let calibrated = false;
  if (file.coverage < FULL_YEAR_DAYS && aligned > 0) {
    const target = annualTarget(file, calendar, model);
    if (target !== null && target > 0) {
      factor = target / aligned;
      calibrated = true;
    }
  }
  if (factor !== 1) {
    for (let i = 0; i < slots; i++) kwhPerSlot[i] *= factor;
  }

  const byMonth = new Array(12).fill(0);
  const byHour = new Array(24).fill(0);
  let annualKwh = 0;
  for (let i = 0; i < slots; i++) {
    const value = kwhPerSlot[i];
    annualKwh += value;
    byMonth[calendar.month[i] - 1] += value;
    byHour[Math.floor(calendar.minutes[i] / 60)] += value;
  }

  let peakHour = 0;
  for (let hour = 1; hour < 24; hour++) if (byHour[hour] > byHour[peakHour]) peakHour = hour;

  const winter = byMonth[11] + byMonth[0] + byMonth[1];
  const summer = byMonth[5] + byMonth[6] + byMonth[7];

  return {
    kwhPerSlot,
    annualKwh,
    byMonth,
    byHour,
    peakHour,
    winterSummerRatio: summer > 0 ? winter / summer : Infinity,
    factor,
    calibrated,
  };
}

/**
 * What a year of this household is worth, given the days the file measured.
 *
 * With the model: the model's own annual total, scaled by how much the meter's
 * days differ from the model's same days. Without it: the file's mean day times
 * 365, which is the best a bare file can say.
 *
 * @param {MeterFile} file
 * @param {import('./calendar.js').Calendar} calendar
 * @param {{kwhPerSlot: number[], annualKwh: number} | null} model
 * @returns {number | null}
 */
function annualTarget(file, calendar, model) {
  if (model === null) return (file.totalKwh / file.coverage) * 365;

  const measuredDays = new Set(file.days.map((day) => day.frameDay));
  let modelOnMeasuredDays = 0;
  for (let i = 0; i < calendar.slots; i++) {
    if (measuredDays.has(frameDay(calendar.month[i], calendar.day[i]))) {
      modelOnMeasuredDays += model.kwhPerSlot[i];
    }
  }
  if (modelOnMeasuredDays <= 0) return null;
  return (model.annualKwh * file.totalKwh) / modelOnMeasuredDays;
}

/**
 * The profile the rest of the product prices, with the meter's numbers in place
 * of the model's.
 *
 * The answers stay: the flexible loads, the connection and the labels come from
 * them. What changes is the year — its slots, its total, its months, its peak.
 * Photovoltaic self-consumption drops to zero on purpose: a meter export is the
 * electricity already imported from the grid, so subtracting the panels a second
 * time would price a house that does not exist. The component budgets are scaled
 * to the measured total, because the day view needs to know what share of the
 * house can move and only the model knows that.
 *
 * @param {ReturnType<import('./profile.js').profileFor>} model
 * @param {MeterYear} year
 * @param {MeterFile} file
 * @returns {ReturnType<import('./profile.js').profileFor> & {measured: object}}
 */
export function measuredProfile(model, year, file) {
  const scale = model.annualKwh > 0 ? year.annualKwh / model.annualKwh : 1;
  /** @type {Record<string, number>} */
  const byComponent = {};
  for (const [key, value] of Object.entries(model.byComponent)) byComponent[key] = value * scale;

  return {
    ...model,
    kwhPerSlot: year.kwhPerSlot,
    annualKwh: year.annualKwh,
    consumptionKwh: year.annualKwh,
    pvUsedKwh: 0,
    pvExportedKwh: 0,
    byComponent,
    byMonth: year.byMonth,
    byHour: year.byHour,
    peakHour: year.peakHour,
    winterSummerRatio: year.winterSummerRatio,
    measured: {
      coverage: file.coverage,
      stepMinutes: file.stepMinutes,
      unit: file.unit,
      rows: file.rows,
      firstDate: file.firstDate,
      lastDate: file.lastDate,
      measuredKwh: file.totalKwh,
      calibrated: year.calibrated,
      factor: year.factor,
    },
  };
}
