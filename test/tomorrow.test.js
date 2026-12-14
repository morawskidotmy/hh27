import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  DayError,
  compassUrl,
  describeDay,
  dateLabel,
  readPublishedCompass,
  readPublishedDay,
  shortDate,
  slotsInDay,
  tomorrowKey,
  tomorrowUrl,
} from '../src/lib/tomorrow.js';
import { localClock, utcFromLocal } from '../src/lib/warsaw.js';

const SLOT_MS = 15 * 60_000;

/** A UTC instant in the shape PSE's API writes it: "2026-12-14 23:15:00". */
function pseStamp(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

/**
 * PSE's answer for one local day, built from the prices the test chooses. Each
 * row's `dtime_utc` is the END of its quarter-hour, which is what the API
 * publishes; the expected slot order is the array's order, computed here from
 * the calendar rather than by the parser under test.
 */
function pseBody(dateKey, prices) {
  const startUtc = utcFromLocal(dateKey);
  return {
    value: prices.map((rce_pln, i) => ({
      dtime: '',
      period: '',
      rce_pln,
      dtime_utc: pseStamp(startUtc + (i + 1) * SLOT_MS),
      business_date: dateKey,
      publication_ts: '',
      publication_ts_utc: '',
    })),
  };
}

const ascending = (n, from = 400) => Array.from({ length: n }, (_, i) => from + i);

/**
 * PSE's compass answer for one local day: one row per **hour**, and here
 * `dtime_utc` marks the start of the hour — the opposite of the price entity,
 * which is exactly the confusion the reader has to survive.
 */
function compassBody(dateKey, classes) {
  const startUtc = utcFromLocal(dateKey);
  const hours = classes.length / 4;
  return {
    value: Array.from({ length: hours }, (_, hour) => ({
      dtime: '',
      dtime_utc: pseStamp(startUtc + hour * 4 * SLOT_MS),
      is_active: true,
      usage_fcst: classes[hour * 4],
      business_date: dateKey,
      publication_ts: '2026-12-14 18:00:00.000',
      valid_from_ts: '2026-12-14 18:00:00.000',
    })),
  };
}

test('tomorrow is the next local date, not the next UTC date', () => {
  // 23:30 in Warsaw on 14 December is still 22:30 UTC, so a UTC clock would
  // answer "tomorrow" with the day the household is already living.
  assert.equal(tomorrowKey(Date.UTC(2026, 11, 14, 22, 30)), '2026-12-15');
  assert.equal(tomorrowKey(Date.UTC(2026, 11, 14, 23, 30)), '2026-12-16');
  assert.equal(tomorrowKey(Date.UTC(2026, 11, 31, 12, 0)), '2027-01-01');
  assert.equal(tomorrowKey(Date.UTC(2026, 1, 28, 12, 0)), '2026-03-01');
});

test('a local day holds 96 quarter-hours, or 92 and 100 when the clocks change', () => {
  assert.equal(slotsInDay('2026-12-15'), 96);
  assert.equal(slotsInDay('2026-03-29'), 92);
  assert.equal(slotsInDay('2026-10-25'), 100);
});

test('the request asks PSE for one business date, encoded', () => {
  assert.equal(
    tomorrowUrl('2026-12-15'),
    "https://api.raporty.pse.pl/api/rce-pln?$filter=business_date%20eq%20'2026-12-15'",
  );
});

test('prices are placed by their instant, not by the order the API listed them', () => {
  const prices = ascending(96);
  const body = pseBody('2026-12-15', prices);
  // The API returns rows in whatever order it likes; the card needs slot order.
  body.value.reverse();

  const day = readPublishedDay(body, '2026-12-15');
  assert.equal(day.startUtc, utcFromLocal('2026-12-15'));
  assert.equal(day.prices.length, slotsInDay('2026-12-15'));
  assert.deepEqual(day.prices, prices);
});

test('the two clock-change days parse to their own length', () => {
  const short = ascending(92, 100);
  const long = ascending(100, 200);

  const spring = readPublishedDay(pseBody('2026-03-29', short), '2026-03-29');
  const autumn = readPublishedDay(pseBody('2026-10-25', long), '2026-10-25');

  assert.equal(spring.prices.length, 92);
  assert.deepEqual(spring.prices, short);
  assert.equal(autumn.prices.length, 100);
  assert.deepEqual(autumn.prices, long);
});

test('a price keeps two decimals, as the bundled year does', () => {
  const prices = ascending(96);
  prices[0] = 719.1549;
  prices[1] = 2078.705;
  prices[2] = -12.344;

  const read = readPublishedDay(pseBody('2026-12-15', prices), '2026-12-15').prices;
  assert.deepEqual(read.slice(0, 3), [719.15, 2078.71, -12.34]);
});

test('a day that is not published yet is a reason, not a crash', () => {
  assert.throws(
    () => readPublishedDay({ value: [] }, '2026-12-16'),
    (error) => error instanceof DayError && error.reason === 'unpublished',
  );
  assert.throws(
    () => readPublishedDay({ error: 'EntityNotFound' }, '2026-12-16'),
    (error) => error instanceof DayError && error.reason === 'unpublished',
  );
});

test('an incomplete or duplicated day is refused rather than filled', () => {
  const prices = ascending(96);
  const complete = pseBody('2026-12-15', prices);

  const missing = pseBody('2026-12-15', prices);
  missing.value.splice(40, 1);

  const duplicate = pseBody('2026-12-15', prices);
  duplicate.value[1] = { ...duplicate.value[0] };

  const unreadable = pseBody('2026-12-15', prices);
  unreadable.value[7] = { ...unreadable.value[7], rce_pln: 'brak' };

  const foreign = pseBody('2026-12-15', prices);
  foreign.value[9] = { ...foreign.value[9], business_date: '2026-12-16' };

  const brokenStamp = pseBody('2026-12-15', prices);
  brokenStamp.value[3] = { ...brokenStamp.value[3], dtime_utc: 'północ' };

  for (const [name, body] of Object.entries({ missing, duplicate, unreadable, foreign, brokenStamp })) {
    assert.throws(
      () => readPublishedDay(body, '2026-12-15'),
      (error) => error instanceof DayError && error.reason === 'incomplete',
      `${name} should be refused`,
    );
  }

  // The complete day is still accepted, so the refusals above are about the
  // defect and not about the builder.
  assert.equal(readPublishedDay(complete, '2026-12-15').prices.length, 96);
});

test('the bundled day is a whole local day, which is what the live path requires', async () => {
  const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));
  assert.equal(day.meta.startUtc, utcFromLocal(day.meta.day));
  assert.equal(day.meta.slots, slotsInDay(day.meta.day));
  assert.equal(day.carbon.length, day.prices.length);
});

test('the compass is hourly, and each hour covers its four quarter-hours', () => {
  const classes = new Array(96).fill(1);
  for (let i = 24; i < 28; i++) classes[i] = 2;
  const read = readPublishedCompass(compassBody('2026-12-15', classes), '2026-12-15');

  assert.equal(read.startUtc, utcFromLocal('2026-12-15'));
  assert.deepEqual(read.classes, classes);
  assert.equal(read.classes.length, slotsInDay('2026-12-15'));
});

test('the compass request keeps only the settled rows PSE marks active', () => {
  const url = compassUrl('2026-12-15');
  assert.match(url, /^https:\/\/api\.raporty\.pse\.pl\/api\/pdgsz\?\$filter=/);
  assert.match(decodeURIComponent(url), /business_date eq '2026-12-15'/);
  assert.match(decodeURIComponent(url), /is_active eq true/);
});

test('a republished hour keeps the latest class, and an inactive row is not a class', () => {
  const classes = new Array(96).fill(1);
  classes[24] = 0; // 06:00 settled as S1 in the first publication
  const body = compassBody('2026-12-15', classes);
  const startUtc = utcFromLocal('2026-12-15');
  const hour6 = pseStamp(startUtc + 6 * 4 * SLOT_MS);

  // Listed out of order on purpose: the later publication is first in the body,
  // so a reader that kept the last row it saw would answer S3 instead of S2.
  body.value.push(
    { ...body.value[6], dtime_utc: hour6, usage_fcst: 1, publication_ts: '2026-12-14 18:30:00.000' },
    { ...body.value[6], dtime_utc: hour6, usage_fcst: 2, publication_ts: '2026-12-14 17:00:00.000' },
    { ...body.value[6], dtime_utc: hour6, usage_fcst: 3, is_active: false, publication_ts: '2026-12-14 19:00:00.000' },
  );

  const read = readPublishedCompass(body, '2026-12-15');
  assert.deepEqual(read.classes.slice(24, 28), [1, 1, 1, 1]);
  // ...and the hour PSE never revised is untouched.
  assert.deepEqual(read.classes.slice(28, 32), [1, 1, 1, 1]);
});

test('a compass day that is missing an hour is refused rather than filled', () => {
  const classes = new Array(96).fill(1);
  const complete = compassBody('2026-12-15', classes);

  const short = compassBody('2026-12-15', classes);
  short.value.splice(7, 1);

  const foreign = compassBody('2026-12-15', classes);
  foreign.value[9] = { ...foreign.value[9], business_date: '2026-12-16' };

  const unknown = compassBody('2026-12-15', classes);
  unknown.value[4] = { ...unknown.value[4], usage_fcst: 7 };

  const brokenStamp = compassBody('2026-12-15', classes);
  brokenStamp.value[2] = { ...brokenStamp.value[2], dtime_utc: 'południe' };

  for (const [name, body] of Object.entries({ short, foreign, unknown, brokenStamp })) {
    assert.throws(
      () => readPublishedCompass(body, '2026-12-15'),
      (error) => error instanceof DayError && error.reason === 'incomplete',
      `${name} should be refused`,
    );
  }

  assert.equal(readPublishedCompass(complete, '2026-12-15').classes.length, 96);
  assert.throws(
    () => readPublishedCompass({ value: [] }, '2026-12-16'),
    (error) => error instanceof DayError && error.reason === 'unpublished',
  );
  // A body with rows but none of them active is not a settled day either.
  const inactive = compassBody('2026-12-15', classes);
  for (const row of inactive.value) row.is_active = false;
  assert.throws(
    () => readPublishedCompass(inactive, '2026-12-15'),
    (error) => error instanceof DayError && error.reason === 'unpublished',
  );
});

test('the compass follows a clock-change day to its own length', () => {
  // 29 March 2026 is 92 quarter-hours and 25 October is 100, so the compass has
  // 23 and 25 hours; a reader that assumed 24 would fill the wrong slots.
  for (const [dateKey, slots] of [['2026-03-29', 92], ['2026-10-25', 100]]) {
    const classes = new Array(slots).fill(1);
    for (let i = slots - 8; i < slots; i++) classes[i] = 2;
    const read = readPublishedCompass(compassBody(dateKey, classes), dateKey);
    assert.equal(read.classes.length, slots);
    assert.deepEqual(read.classes, classes);
  }
});

test('a date reads as a Polish phrase in the accusative', () => {
  assert.equal(dateLabel('2026-12-13'), 'niedzielę 13 grudnia 2026');
  assert.equal(dateLabel('2026-12-15'), 'wtorek 15 grudnia 2026');
  assert.equal(dateLabel('2027-01-01'), 'piątek 1 stycznia 2027');
  assert.equal(shortDate('2026-12-13'), '13 grudnia');
});

test('the live day names the published curve and the forecast beside it', () => {
  const now = utcFromLocal('2026-12-14', '17:12');
  const copy = describeDay({ kind: 'live', date: '2026-12-15', now });

  assert.equal(copy.heading, 'Plan na jutro');
  // The caption is one line, so it carries the curve and its fetch instant; the
  // date is in the heading when it is tomorrow, and in the caption when it is not.
  assert.equal(copy.provenance, `krzywa PSE, pobrana dziś o ${localClock(now)}`);
  assert.equal(copy.flag, null);
  assert.match(copy.method, /krzywa PSE z rynku dnia następnego, opublikowana na wtorek 15 grudnia 2026/);
  assert.match(copy.method, new RegExp(`pobrana dziś o ${localClock(now)}`));
  assert.match(copy.method, /Zużycie domu to prognoza modelu/);
  // Tomorrow has no measured mix, and the slider says why instead of drawing one.
  assert.match(copy.carbonNote, /emisji/);
  assert.match(copy.carbonNote, /wyłącznie w złotych/);
});

test('a live day that is not tomorrow is named by its date', () => {
  const now = utcFromLocal('2026-12-14', '17:12');
  const copy = describeDay({ kind: 'live', date: '2026-12-13', now });
  assert.equal(copy.heading, 'Plan na niedzielę 13 grudnia 2026');
  assert.equal(copy.provenance, `krzywa PSE na 13 grudnia, pobrana dziś o ${localClock(now)}`);
  assert.match(copy.method, /opublikowana na niedzielę 13 grudnia 2026/);
});

test('the sample day says why it is there and what both of its curves are', () => {
  const now = utcFromLocal('2026-12-14', '17:12');
  const reasons = ['pending', 'unpublished', 'unreachable', 'invalid', 'chosen'];
  const flags = new Set();

  for (const reason of reasons) {
    const copy = describeDay({ kind: 'sample', date: '2026-12-13', now, reason });
    assert.equal(copy.heading, 'Plan na dzień');
    assert.equal(copy.carbonNote, null);
    assert.equal(copy.provenance, 'krzywa PSE na 13 grudnia · emisja z tego dnia');
    assert.match(copy.method, /krzywa PSE z rynku dnia następnego na niedzielę 13 grudnia 2026/);
    assert.match(copy.method, /Zużycie domu to prognoza modelu/);
    assert.match(copy.method, /Emisja to rzeczywisty miks wytwórczy/);
    assert.match(copy.method, /energy-charts\.info/);
    assert.match(copy.method, /CC BY 4\.0/);

    // The flag is the reason alone, and it is the sentence the reader sees
    // first; the method repeats it for the terminal.
    assert.equal(copy.flag.text, copy.method.slice(0, copy.flag.text.length));
    flags.add(copy.flag.text);
  }

  // Every reason is its own sentence: a reader who sees "PSE jeszcze nie
  // opublikowało" must not be reading the sentence about a missing network.
  assert.equal(flags.size, reasons.length);
  assert.throws(() => describeDay({ kind: 'sample', date: '2026-12-13', now }), /needs a reason/);
  assert.throws(() => describeDay({ kind: 'sample', date: '2026-12-13', now, reason: 'offline' }), /needs a reason/);
});

test('only a failure colours the day card, because a day picked by hand is not one', () => {
  const now = utcFromLocal('2026-12-14', '17:12');
  for (const reason of ['pending', 'unpublished', 'unreachable', 'invalid']) {
    assert.equal(describeDay({ kind: 'sample', date: '2026-12-13', now, reason }).flag.tone, 'warn');
  }
  assert.equal(describeDay({ kind: 'sample', date: '2026-12-13', now, reason: 'chosen' }).flag.tone, 'calm');
});
