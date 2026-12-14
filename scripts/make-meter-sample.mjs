#!/usr/bin/env node
/**
 * The sample meter export the page offers to try the import on.
 *
 * It is synthetic and says so in its own header: the default household from
 * `profile.js` — a flat of four, district heat, a washing machine and a
 * dishwasher — written as 90 days of hourly rows, with the evening appliance
 * energy moved to 06:00-09:00. That shape is the point of the demo: a household
 * that already washes in the morning pays less on a dynamic contract than the
 * model's evening habits, and the report shows the difference as soon as the
 * file is read.
 *
 *   node scripts/make-meter-sample.mjs      # rewrites src/data/meter-sample.csv
 *
 * It is not a measurement and must not be described as one: the file exists so a
 * reader can see the import work without owning a meter. A real export is read
 * the same way — `src/lib/meter.js` does not care where the bytes came from.
 */

import { writeFile } from 'node:fs/promises';

import { calendarAt } from '../src/lib/calendar.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from '../src/lib/profile.js';
import { warsawOffsetMinutes } from '../src/lib/warsaw.js';

const pad = (n) => String(n).padStart(2, '0');
const timeline = profileYear();
const model = profileFor(DEFAULT_ANSWERS, timeline);

/** The first slot of 15 September 2025, and the ninety days that follow. */
const first = (() => {
  for (let i = 0; i < timeline.slots; i++) {
    const moment = calendarAt(timeline.startUtc + i * 900_000);
    if (moment.year === 2025 && moment.month === 9 && moment.day === 15 && moment.minutes === 0) return i;
  }
  throw new Error('the bundled timeline has no 2025-09-15');
})();

const DAYS = 90;
const lines = [
  '# Przykladowy eksport licznika — dane wygenerowane na potrzeby demonstracji, nie odczyt z licznika.',
  '# Gospodarstwo z domyslnych odpowiedzi: mieszkanie, 4 osoby, cieplo systemowe, pralka i zmywarka.',
  '# 90 dni od 2025-09-15, co godzine, kWh. Przebudowa: node scripts/make-meter-sample.mjs',
  'Okres;Energia [kWh]',
];

for (let day = 0; day < DAYS; day++) {
  for (let hour = 0; hour < 24; hour++) {
    let kwh = 0;
    for (let quarter = 0; quarter < 4; quarter++) {
      const slot = first + day * 96 + hour * 4 + quarter;
      const minutes = calendarAt(timeline.startUtc + slot * 900_000).minutes;
      let value = model.kwhPerSlot[slot];
      // A household that already moved its appliances: less in the evening,
      // more in the morning. Everything else is the model, unchanged.
      if (minutes >= 19 * 60 && minutes < 22 * 60) value *= 0.55;
      if (minutes >= 6 * 60 && minutes < 9 * 60) value *= 1.9;
      kwh += value;
    }

    const utcMs = timeline.startUtc + (first + day * 96 + hour * 4) * 900_000;
    const moment = calendarAt(utcMs);
    const offset = warsawOffsetMinutes(utcMs);
    const sign = offset < 0 ? '-' : '+';
    const stamp =
      `${moment.year}-${pad(moment.month)}-${pad(moment.day)}` +
      `T${pad(Math.floor(moment.minutes / 60))}:00:00` +
      `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
    lines.push(`${stamp};${kwh.toFixed(4).replace('.', ',')}`);
  }
}

const target = new URL('../src/data/meter-sample.csv', import.meta.url);
await writeFile(target, `${lines.join('\n')}\n`);
console.log(`meter-sample.csv: ${lines.length - 4} rows, ${DAYS} days, from 2025-09-15`);
