/**
 * Re-fetch a handful of bundled days from PSE and compare them to the file, to
 * the grosz and to the slot.
 *
 * The days are chosen where a broken slot mapping would show: the clock-change
 * days (92 and 100 slots), and the days of the year's extremes. This needs the
 * network, so it is not part of `npm test`; the offline suite pins the same
 * numbers instead.
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { instantOfSlot, isoUtc, slotOfInstant } from '../../src/lib/series.js';
import { SLOT_MS, fetchDay } from './pse.mjs';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * @param {object} options
 * @param {string} options.file           path of the bundled CSV
 * @param {string} options.api            PSE entity to re-fetch
 * @param {string} options.field          JSON field holding the value
 * @param {{date: string, why: string}[]} options.days
 * @param {string} options.unit           for the printed maximum difference
 * @param {(text: string) => import('../../src/lib/series.js').DenseSeries} options.parse
 * @returns {Promise<{checked: number, failures: number}>}
 */
export async function spotCheck({ file, api, field, days, unit, parse }) {
  const series = parse(await readFile(resolve(file), 'utf8'));

  console.log(`${file}: ${series.values.length} slots from ${isoUtc(series.startUtc)}`);
  console.log(`re-fetching ${days.length} days from PSE\n`);

  let failures = 0;
  let checked = 0;

  for (const { date, why } of days) {
    const rows = await fetchDay(api, date, field);
    if (rows.length === 0) {
      console.log(`  ${date}  FAIL  PSE returned no rows`);
      failures++;
      continue;
    }

    let matched = 0;
    let mismatched = 0;
    let absent = 0;
    let worst = 0;
    const starts = new Set();

    for (const row of rows) {
      starts.add(row.startUtc);

      const index = slotOfInstant(series, row.startUtc);
      if (index < 0) {
        absent++;
        continue;
      }
      // The slot must be exactly where the timeline says, not merely close.
      if (instantOfSlot(series, index) !== row.startUtc) {
        absent++;
        continue;
      }

      const published = round2(Number(row.value));
      const bundled = series.values[index];
      const diff = Math.abs(published - bundled);
      worst = Math.max(worst, diff);
      if (diff < 0.005) matched++;
      else mismatched++;
    }

    // Every slot of the day must be present in the file, contiguous, and no
    // extra slot may claim the same instant.
    const sorted = [...starts].sort((a, b) => a - b);
    let gaps = 0;
    for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] !== SLOT_MS) gaps++;

    checked += rows.length;
    const ok = mismatched === 0 && absent === 0 && gaps === 0 && matched === rows.length;
    if (!ok) failures++;

    const detail = [
      `${matched}/${rows.length} matched`,
      mismatched > 0 ? `${mismatched} mismatched` : null,
      absent > 0 ? `${absent} not in the file` : null,
      gaps > 0 ? `${gaps} gaps in the day` : null,
      `max diff ${worst.toFixed(2)} ${unit}`,
    ]
      .filter(Boolean)
      .join(', ');

    console.log(`  ${date}  ${ok ? 'ok  ' : 'FAIL'}  ${detail}`);
    console.log(`                ${why}`);
  }

  console.log(`\n${checked} published rows checked, ${failures} day(s) failed`);
  return { checked, failures };
}
