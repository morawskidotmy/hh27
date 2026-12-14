#!/usr/bin/env node
/**
 * Fetch one local calendar year of PSE's Energetyczny Kompas and write it as
 * the dense quarter-hour class series the app bundles.
 *
 *   node scripts/fetch-compass.mjs --year 2025
 *
 * The compass is hourly and PSE republishes it as the system moves, so a
 * business date carries many revisions of the same hour. The distribution
 * operator settles on the zones fixed **after the day ended** (TAURON's
 * G14dynamic page says so), which is what the API marks `is_active`: the query
 * asks for those rows only, and where PSE repeats an hour the latest
 * publication wins.
 *
 * `dtime_utc` is the *start* of the hour here, unlike the 15-minute price and
 * load entities where it marks the end of the period. Every hour covers four
 * quarter-hours, so the year is 92, 96 or 100 slots a local day and 35 040 in
 * all — the same timeline as `prices-2025.csv`, `load-2025.csv` and
 * `carbon-2025.csv`.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { COMPASS_CLASSES, classCounts, parseCompassCsv, serializeCompassCsv } from '../src/lib/compass.js';
import { isoUtc } from '../src/lib/series.js';
import { localDateKey, utcFromLocal } from '../src/lib/warsaw.js';
import { daysOfYear, getJson, pool } from './lib/pse.mjs';

const API = 'https://api.raporty.pse.pl/api/pdgsz';
const SOURCE = 'PSE raporty API, entity pdgsz (Energetyczny Kompas), usage_fcst, hourly, settled rows';
const SLOT_MS = 15 * 60_000;
const SLOTS_PER_HOUR = 4;

function parseArgs(argv) {
  const args = { year: new Date().getUTCFullYear() - 1, out: null, concurrency: 4 };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--year') args.year = Number(argv[++i]);
    else if (flag === '--out') args.out = argv[++i];
    else if (flag === '--concurrency') args.concurrency = Number(argv[++i]);
    else throw new Error(`unknown argument: ${flag}`);
  }
  if (!Number.isInteger(args.year) || args.year < 2024) {
    throw new Error('--year must be 2024 or later; PSE keeps the compass from mid-2024');
  }
  args.out ??= `src/data/compass-${args.year}.csv`;
  return args;
}

/**
 * One business date's settled hours, latest publication per hour.
 *
 * @param {string} dateKey
 * @returns {Promise<{dateKey: string, hours: {startUtc: number, code: number}[]}>}
 */
async function fetchDay(dateKey) {
  const filter = encodeURIComponent(`business_date eq '${dateKey}' and is_active eq true`);
  const body = await getJson(`${API}?$filter=${filter}`);
  const rows = Array.isArray(body?.value) ? body.value : [];

  /** @type {Map<number, {startUtc: number, code: number, published: string}>} */
  const byHour = new Map();
  for (const row of rows) {
    const code = Number(row.usage_fcst);
    if (!COMPASS_CLASSES.some((entry) => entry.code === code)) {
      throw new Error(`${dateKey}: usage_fcst ${row.usage_fcst} is not a class`);
    }
    const startUtc = Date.parse(`${String(row.dtime_utc).replace(' ', 'T')}Z`);
    if (!Number.isFinite(startUtc)) throw new Error(`${dateKey}: unreadable dtime_utc ${row.dtime_utc}`);
    const published = String(row.publication_ts ?? '');
    const seen = byHour.get(startUtc);
    if (seen === undefined || published > seen.published) byHour.set(startUtc, { startUtc, code, published });
  }

  return { dateKey, hours: [...byHour.values()].sort((a, b) => a.startUtc - b.startUtc) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const startUtc = utcFromLocal(`${args.year}-01-01`, '00:00');
  const endUtc = utcFromLocal(`${args.year + 1}-01-01`, '00:00');
  const slots = Math.round((endUtc - startUtc) / SLOT_MS);
  const todayLocal = localDateKey(Date.now());
  const days = daysOfYear(args.year);

  const results = await pool(days, args.concurrency, async (dateKey, index) => {
    const day = await fetchDay(dateKey);
    if (index % 30 === 0) process.stdout.write(`  ${dateKey} (${index + 1}/${days.length})\n`);
    return day;
  });

  const values = new Array(slots).fill(null);
  const slotCounts = new Map();
  let emptyDays = 0;
  let duplicates = 0;

  for (const { dateKey, hours } of results) {
    if (hours.length === 0) {
      if (dateKey >= todayLocal) {
        emptyDays++;
        continue;
      }
      throw new Error(`PSE returned no compass hours for ${dateKey}`);
    }
    slotCounts.set(hours.length, (slotCounts.get(hours.length) ?? 0) + 1);

    for (const { startUtc: hourStart, code } of hours) {
      if (hourStart < startUtc || hourStart >= endUtc) {
        throw new Error(`${dateKey}: hour ${isoUtc(hourStart)} falls outside ${args.year}`);
      }
      const first = Math.round((hourStart - startUtc) / SLOT_MS);
      for (let k = 0; k < SLOTS_PER_HOUR; k++) {
        const slot = first + k;
        if (slot >= slots) continue;
        if (values[slot] !== null) duplicates++;
        values[slot] = code;
      }
    }
  }

  if (duplicates > 0) throw new Error(`${duplicates} quarter-hour(s) claimed by two compass hours`);

  const filled = [];
  let previous = null;
  for (let i = 0; i < slots; i++) {
    if (values[i] !== null) {
      previous = values[i];
      continue;
    }
    filled.push(i);
    if (previous === null) throw new Error(`no compass value before slot ${i}`);
    values[i] = previous;
  }

  const counts = classCounts({ values });
  const series = {
    startUtc,
    stepMinutes: 15,
    values,
    meta: {
      source: SOURCE,
      sourceUrl: API,
      fetched: isoUtc(Math.floor(Date.now() / 1000) * 1000),
      period: `${args.year}-01-01 00:00 .. ${args.year + 1}-01-01 00:00 local`,
      'start-utc': isoUtc(startUtc),
      'step-minutes': '15',
      slots: String(slots),
      filled: String(filled.length),
      ...(filled.length > 0
        ? { 'filled-slots': filled.map((i) => isoUtc(startUtc + i * SLOT_MS)).join(' ') }
        : {}),
      'class-share': counts.map((entry) => `${entry.id} ${(entry.share * 100).toFixed(1)}%`).join(', '),
      'settled-rule': 'is_active rows only; the latest publication of a repeated hour wins',
    },
  };

  const outPath = resolve(args.out);
  await mkdir(dirname(outPath), { recursive: true });
  const notes = [
    `PSE reported ${[...slotCounts.entries()].map(([n, d]) => `${d} day(s) with ${n} hour(s)`).join(', ')}`,
    filled.length === 0
      ? 'No quarter-hour was missing: every local day had all of its hours.'
      : `${filled.length} quarter-hour(s) were missing upstream and repeated the previous class; see filled-slots.`,
  ];
  const csv = serializeCompassCsv(series, notes);
  await writeFile(outPath, csv);

  // Read it back before declaring success, so a codec bug cannot ship.
  const reloaded = parseCompassCsv(csv);
  if (reloaded.values.length !== slots) throw new Error('written file does not parse back to the same slot count');

  console.log(`\n${outPath}`);
  console.log(`  slots     ${slots} (${series.meta.period})`);
  console.log(`  fetched   ${series.meta.fetched}`);
  console.log(`  missing   ${filled.length}`);
  console.log(`  empty day ${emptyDays} (after the last published day)`);
  for (const entry of counts) {
    console.log(`  ${entry.id}       ${entry.slots} slots, ${(entry.share * 100).toFixed(1)}% of the year`);
  }
  console.log(`  size      ${(csv.length / 1024).toFixed(0)} kB`);
}

main().catch((error) => {
  console.error(`fetch-compass failed: ${error.message}`);
  process.exitCode = 1;
});
