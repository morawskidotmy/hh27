import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  CARD_SLOTS,
  DayError,
  describeDay,
  dateLabel,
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
  assert.equal(day.prices.length, CARD_SLOTS);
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
  assert.equal(day.meta.slots, CARD_SLOTS);
  assert.equal(day.carbon.length, day.prices.length);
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
  assert.match(copy.source, /krzywa PSE \(rynek dnia następnego\) opublikowana na wtorek 15 grudnia 2026/);
  assert.match(copy.source, new RegExp(`pobrana dziś o ${localClock(now)}`));
  assert.match(copy.source, /Zużycie domu: prognoza modelu/);
  // Tomorrow has no measured mix, and the slider says why instead of drawing one.
  assert.match(copy.carbonNote, /emisji/);
  assert.match(copy.carbonNote, /wyłącznie w złotych/);
});

test('a live day that is not tomorrow is named by its date', () => {
  const now = utcFromLocal('2026-12-14', '17:12');
  const copy = describeDay({ kind: 'live', date: '2026-12-13', now });
  assert.equal(copy.heading, 'Plan na niedzielę 13 grudnia 2026');
  assert.match(copy.source, /opublikowana na niedzielę 13 grudnia 2026/);
});

test('the sample day says why it is there and what both of its curves are', () => {
  const now = utcFromLocal('2026-12-14', '17:12');
  const reasons = ['pending', 'unpublished', 'unreachable', 'invalid', 'dst', 'chosen'];
  const sources = new Set();

  for (const reason of reasons) {
    const copy = describeDay({ kind: 'sample', date: '2026-12-13', now, reason });
    assert.equal(copy.heading, 'Plan na dzień');
    assert.equal(copy.carbonNote, null);
    assert.match(copy.source, /Cena: krzywa PSE \(rynek dnia następnego\) na niedzielę 13 grudnia 2026/);
    assert.match(copy.source, /Zużycie domu: prognoza modelu/);
    assert.match(copy.source, /Emisja: rzeczywisty miks wytwórczy/);
    assert.match(copy.source, /energy-charts\.info/);
    assert.match(copy.source, /CC BY 4\.0/);
    sources.add(copy.source);
  }

  // Every reason is its own sentence: a reader who sees "PSE jeszcze nie
  // opublikowało" must not be reading the sentence about a missing network.
  assert.equal(sources.size, reasons.length);
  assert.throws(() => describeDay({ kind: 'sample', date: '2026-12-13', now }), /needs a reason/);
  assert.throws(() => describeDay({ kind: 'sample', date: '2026-12-13', now, reason: 'offline' }), /needs a reason/);
});
