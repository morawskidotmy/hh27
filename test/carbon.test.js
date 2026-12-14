import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  EMISSION_FACTORS,
  NOT_GENERATION,
  carbonIntensity,
  describeMethod,
  parseCarbonCsv,
  serializeCarbonCsv,
} from '../src/lib/carbon.js';
import { instantOfSlot, parsePriceCsv } from '../src/lib/series.js';
import { parseLoadCsv } from '../src/lib/load.js';
import { localClock, localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

const series = parseCarbonCsv(
  await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'),
);

const START = Date.parse('2024-12-31T23:00:00Z');

const sample = () => ({
  startUtc: START,
  stepMinutes: 15,
  values: [656.04, 294.92, 904.79],
  meta: { slots: '3', 'start-utc': '2024-12-31T23:00:00Z', 'step-minutes': '15' },
});

test('two sources average to their output-weighted midpoint', () => {
  // Half hard coal at 1001, half wind at 11: (1001 + 11) / 2.
  assert.equal(carbonIntensity({ fossil_hard_coal: 1000, wind_onshore: 1000 }), 506);
  // Weighting is by output, not by count of fuels.
  assert.equal(carbonIntensity({ fossil_hard_coal: 3000, wind_onshore: 1000 }), (3000 * 1001 + 1000 * 11) / 4000);
});

test('one fuel gives exactly its own factor', () => {
  assert.equal(carbonIntensity({ fossil_brown_coal_lignite: 2000 }), 1093);
  assert.equal(carbonIntensity({ wind_onshore: 2000 }), 11);
});

test('demand, shares and trade are not supply and cannot move the number', () => {
  const supply = { fossil_hard_coal: 5000, wind_onshore: 3000 };
  const everything = {
    ...supply,
    load: 20000,
    residual_load: 12000,
    renewable_share_of_load: 30,
    renewable_share_of_generation: 32,
    cross_border_electricity_trading: -800,
    hydro_pumped_storage_consumption: -400,
  };
  assert.equal(carbonIntensity(everything), carbonIntensity(supply));
});

test('a source with no factor is refused, not quietly left out', () => {
  // The failure this guards against: upstream adds a fuel, the sum silently
  // covers less generation, and the intensity drifts without an error.
  assert.throws(() => carbonIntensity({ fossil_hard_coal: 1000, nuclear: 500 }), /no emission factor for "nuclear"/);
  assert.throws(() => carbonIntensity({ solar: 1000, geothermal: 500 }), /no emission factor for "geothermal"/);
});

test('the series only a 2026 mix carries are priced, not refused', () => {
  // Poland's first offshore farm and grid batteries appear in the 2026 mixes
  // and never in 2025. Refusing them would have stopped the day fetch; pricing
  // them wrongly would have moved every number on the plan screen.
  assert.equal(carbonIntensity({ wind_offshore: 2000 }), 12);
  // A battery discharges at zero: its energy was bought at the charging slot.
  assert.equal(carbonIntensity({ fossil_hard_coal: 1000, battery: 1000 }), 1001 / 2);
  // Charging is consumption, so it is skipped rather than subtracted.
  assert.equal(carbonIntensity({ fossil_hard_coal: 1000, battery_consumption: -400 }), 1001);
});

test('a slot with no generation has no intensity', () => {
  assert.throws(() => carbonIntensity({}), /no generation/);
  assert.throws(() => carbonIntensity({ load: 20000 }), /no generation/);
  assert.throws(() => carbonIntensity({ solar: 0, wind_onshore: 0 }), /no generation/);
});

test('a value that is not a finite number is refused', () => {
  assert.throws(() => carbonIntensity({ fossil_hard_coal: null }), /not a number/);
  assert.throws(() => carbonIntensity({ fossil_hard_coal: Number.NaN }), /not a number/);
});

test('a negative value cannot pass as generation', () => {
  // Net imports and pumped storage consumption are negative; if one were
  // counted as a source it would subtract emissions and lower the intensity.
  assert.throws(() => carbonIntensity({ fossil_hard_coal: 1000, wind_onshore: -500 }), /negative/);
});

test('every factor names the table it came from, and no series is in both lists', () => {
  for (const [id, { factor, source }] of Object.entries(EMISSION_FACTORS)) {
    assert.ok(Number.isFinite(factor) && factor >= 0, `${id} has factor ${factor}`);
    assert.ok(factor < 1500, `${id} at ${factor} g/kWh is not an electricity factor`);
    assert.ok(typeof source === 'string' && source.length > 20, `${id} does not say where its factor came from`);
    assert.equal(NOT_GENERATION[id], undefined, `${id} is listed as both a source and not a source`);
  }
});

test('the method and the factors travel inside the file', () => {
  const notes = describeMethod();
  const text = notes.join('\n');

  assert.match(text, /intensity = sum\(MW x factor\) \/ sum\(MW\)/);
  assert.match(text, /factor fossil_brown_coal_lignite: 1093/);
  assert.match(text, /factor wind_onshore: 11/);
  assert.match(text, /not counted cross_border_electricity_trading/);
  assert.match(text, /not counted hydro_pumped_storage_consumption/);

  // Every factor row must be written out, not just the ones a reader expects.
  for (const id of Object.keys(EMISSION_FACTORS)) {
    assert.match(text, new RegExp(`factor ${id}: \\d+`), `${id} is missing from the method`);
  }
});

test('the carbon file is the same codec under its own column', () => {
  const parsed = parseCarbonCsv(serializeCarbonCsv(sample()));
  assert.deepEqual(parsed.values, sample().values);
  assert.equal(parsed.startUtc, START);
  assert.match(serializeCarbonCsv(sample()), /^# Przesuń Prąd: szacowana intensywność emisji/);

  // Read as a price or as load, the file must fail rather than put g/kWh where
  // the money is.
  assert.throws(() => parsePriceCsv(serializeCarbonCsv(sample())), /column header/);
  assert.throws(() => parseLoadCsv(serializeCarbonCsv(sample())), /column header/);
});

test('the bundled file was built with the factors this code declares', () => {
  // The header states the method the file was produced by. If a factor changes
  // here without regenerating the file, the file's own header would be wrong
  // about its own numbers, which is worse than no header at all.
  for (const [id, { factor }] of Object.entries(EMISSION_FACTORS)) {
    const stated = series.meta[`factor ${id}`];
    assert.ok(stated !== undefined, `the file does not state a factor for ${id}`);
    assert.ok(stated.startsWith(`${factor} (`), `the file says ${stated}, the code says ${factor}`);
  }
});

test('the carbon year covers 2025 on the shared timeline', () => {
  assert.equal(series.stepMinutes, 15);
  assert.equal(series.startUtc, utcFromLocal('2025-01-01', '00:00'));
  assert.equal(series.values.length, 35_040);
  assert.equal(instantOfSlot(series, 35_040), utcFromLocal('2026-01-01', '00:00'));
  assert.equal(series.meta.filled, '0');
  assert.equal(series.meta.period, '2025-01-01 00:00 .. 2026-01-01 00:00 local');
});

test('the file records its source and the licence the source declared', () => {
  assert.match(series.meta.sourceUrl, /^https:\/\/api\.energy-charts\.info\/v2\/public_power$/);
  assert.match(series.meta.licence, /^CC BY 4\.0 .*attribution: energy-charts\.info$/);
  assert.match(series.meta.fetched, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test('every slot is an intensity a coal-heavy grid can produce', () => {
  for (let i = 0; i < series.values.length; i++) {
    const value = series.values[i];
    assert.ok(Number.isFinite(value), `slot ${i} is not a number`);
    assert.ok(value > 50 && value < 950, `slot ${i} is ${value} g CO2eq/kWh`);
  }
});

test('the year keeps its extremes, its average and their hours', () => {
  let min = Infinity;
  let max = -Infinity;
  let minSlot = -1;
  let maxSlot = -1;
  let sum = 0;

  for (let i = 0; i < series.values.length; i++) {
    const value = series.values[i];
    sum += value;
    if (value < min) {
      min = value;
      minSlot = i;
    }
    if (value > max) {
      max = value;
      maxSlot = i;
    }
  }

  assert.equal(min, 294.92);
  assert.equal(localDateKey(instantOfSlot(series, minSlot)), '2025-06-30');
  assert.equal(localClock(instantOfSlot(series, minSlot)), '12:00');

  assert.equal(max, 904.79);
  assert.equal(localDateKey(instantOfSlot(series, maxSlot)), '2025-01-15');
  assert.equal(localClock(instantOfSlot(series, maxSlot)), '20:45');

  const mean = sum / series.values.length;
  assert.ok(Math.abs(mean - 656.04) < 0.01, `mean was ${mean}`);
});

test('the annual average agrees with an independent published estimate', () => {
  // Ember, in the Our World in Data export of 2026-12-14, puts Poland's 2025
  // intensity at 588.6 g CO2eq/kWh. We sit above it because we use European
  // plant-level coal factors where Ember blends capacity-weighted ones. The
  // band is wide on purpose: it catches a wrong factor or a missing fuel, not
  // a methodological difference of a tenth.
  const mean = series.values.reduce((a, b) => a + b, 0) / series.values.length;
  assert.ok(Math.abs(mean - 588.6) / 588.6 < 0.2, `mean ${mean.toFixed(1)} is not within 20% of 588.6`);
});

test('midday is cleaner than the evening, which is what the CO2 plan relies on', () => {
  const byHour = Array.from({ length: 24 }, () => ({ sum: 0, n: 0 }));
  for (let i = 0; i < series.values.length; i++) {
    const hour = Number(localClock(instantOfSlot(series, i)).slice(0, 2));
    byHour[hour].sum += series.values[i];
    byHour[hour].n++;
  }
  const meanOf = (hours) => {
    const picked = hours.map((h) => byHour[h]);
    return picked.reduce((a, b) => a + b.sum, 0) / picked.reduce((a, b) => a + b.n, 0);
  };

  const midday = meanOf([11, 12, 13]);
  const evening = meanOf([18, 19, 20, 21]);
  assert.ok(evening - midday > 100, `midday ${midday.toFixed(0)} vs evening ${evening.toFixed(0)} g/kWh`);

  // The night is not clean: it is as dirty as the evening, because the solar
  // hours are the clean ones. Anything that claims otherwise is a lie the
  // interface must not tell.
  const night = meanOf([2, 3, 4]);
  assert.ok(night > midday + 100, `night ${night.toFixed(0)} vs midday ${midday.toFixed(0)} g/kWh`);
});

test('winter is dirtier than summer by a margin a household would notice', () => {
  const byMonth = new Map();
  for (let i = 0; i < series.values.length; i++) {
    const month = localDateKey(instantOfSlot(series, i)).slice(0, 7);
    const acc = byMonth.get(month) ?? { sum: 0, n: 0 };
    acc.sum += series.values[i];
    acc.n++;
    byMonth.set(month, acc);
  }
  assert.equal(byMonth.size, 12);

  const mean = (month) => byMonth.get(month).sum / byMonth.get(month).n;
  assert.ok(mean('2025-01') - mean('2025-06') > 100, `January ${mean('2025-01').toFixed(0)} vs June ${mean('2025-06').toFixed(0)}`);
  assert.ok(mean('2025-02') > mean('2025-12') - 100, 'February should not be far below December');
});
