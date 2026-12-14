import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { auditFor, fairnessFor } from '../src/lib/audit.js';
import { tariffName } from '../src/lib/tariff.js';
import { COMPASS_CLASSES, classCounts, compassZones, kwhByClass, parseCompassCsv, zoneOfCode } from '../src/lib/compass.js';
import { DEFAULT_ANSWERS, profileYear } from '../src/lib/profile.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { billFor, g14OptionFor, resolveTariffs, zonesFor } from '../src/lib/tariff.js';
import { localDateKey, utcFromLocal } from '../src/lib/warsaw.js';

/**
 * G14dynamic is the one tariff whose network charge is not a clock: it is four
 * classes published by PSE a day ahead, revised during the day, and settled on
 * the version in force after the day ended. These tests hold the bundle and the
 * bill to that:
 *
 * - the compass year is on the same timeline as the prices, and its classes are
 *   the ones PSE codes (0 = recommended use … 3 = required reduction), checked
 *   against the price year rather than against the code that maps them;
 * - the bill is energy × class rate, recomputed here from the CSV;
 * - the audit prices the group only when it has the compass, and says what the
 *   household's own kilowatt-hours did inside it.
 */

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const priceYear = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const compass = parseCompassCsv(await readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'));
const { terms } = resolveTariffs(data);
const YEAR = profileYear();

const RATES = data.operators.tauron.groups.G14dynamic.distributionPlnPerKwh;

const audit = auditFor({ answers: DEFAULT_ANSWERS, data, priceYear, compass });
const g14Row = audit.rows.find((row) => row.option.zoneSource === 'compass');

test('the four classes are PSE codes in the order the tariff bills them', () => {
  // PSE's endpoint map spells the codes out; the operator's tariff prices S1 to
  // S4 in the same order, cheapest first. A reversal here would silently swap
  // the reward for the punishment.
  assert.deepEqual(
    COMPASS_CLASSES.map((entry) => [entry.code, entry.id]),
    [
      [0, 'S1'],
      [1, 'S2'],
      [2, 'S3'],
      [3, 'S4'],
    ],
  );
  assert.deepEqual(Object.keys(RATES), ['S1', 'S2', 'S3', 'S4']);
  assert.ok(RATES.S1 < RATES.S2 && RATES.S2 < RATES.S3 && RATES.S3 < RATES.S4);
});

test('the classes mean what the tariff says, read off the bundled price year', () => {
  // Independent of the mapping: the class PSE recommends using should be the
  // one the market prices lowest, and the one it wants reduced the highest. If
  // the codes were reversed, or a class were shifted, this inverts.
  const sum = new Map(COMPASS_CLASSES.map((entry) => [entry.id, { total: 0, n: 0 }]));
  for (let i = 0; i < compass.values.length; i++) {
    const entry = sum.get(zoneOfCode(compass.values[i]));
    entry.total += priceYear.values[i];
    entry.n++;
  }
  const mean = (id) => sum.get(id).total / sum.get(id).n;

  assert.ok(mean('S1') < mean('S2'), `S1 ${mean('S1')} vs S2 ${mean('S2')}`);
  assert.ok(mean('S2') < mean('S3'), `S2 ${mean('S2')} vs S3 ${mean('S3')}`);
  assert.ok(mean('S1') < 300, `S1 averages ${mean('S1')} PLN/MWh`);

  // The rare class is the one PSE reserves for a stressed system, so it should
  // land on the year's most expensive quarter-hours, not on ordinary ones.
  const s4 = [];
  for (let i = 0; i < compass.values.length; i++) if (compass.values[i] === 3) s4.push(priceYear.values[i]);
  assert.ok(s4.length > 0 && s4.length < 100, `${s4.length} slots in S4`);
  assert.ok(Math.min(...s4) > 400, `the cheapest S4 slot is ${Math.min(...s4)} PLN/MWh`);
});

test('the year divides between the classes the way the file says it does', () => {
  const counts = classCounts(compass);
  const total = counts.reduce((sum, entry) => sum + entry.slots, 0);
  assert.equal(total, 35_040);
  assert.ok(Math.abs(counts.reduce((sum, entry) => sum + entry.share, 0) - 1) < 1e-12);

  const share = Object.fromEntries(counts.map((entry) => [entry.id, entry.share]));
  assert.ok(Math.abs(share.S1 - 0.1474) < 0.001, `S1 is ${share.S1}`);
  assert.ok(Math.abs(share.S2 - 0.7845) < 0.001, `S2 is ${share.S2}`);
  assert.ok(Math.abs(share.S3 - 0.0678) < 0.001, `S3 is ${share.S3}`);
  // Twelve quarter-hours in the whole year: three hours of required reduction.
  assert.equal(counts.find((entry) => entry.id === 'S4').slots, 12);
  assert.equal(compass.meta['class-share'], 'S1 14.7%, S2 78.4%, S3 6.8%, S4 0.0%');
});

test('a compass hour covers four quarter-hours, and the clock-change days keep their hours', () => {
  // PSE publishes the compass hourly; the bundle repeats each class four times
  // so a slot index means the same thing in every bundled file, and a local day
  // is 92, 96 or 100 quarter-hours like the other three years.
  const perDay = new Map();
  for (let i = 0; i < compass.values.length; i++) {
    const key = localDateKey(compass.startUtc + i * 900_000);
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  assert.equal(perDay.size, 365);
  assert.equal(perDay.get('2025-03-30'), 92);
  assert.equal(perDay.get('2025-10-26'), 100);
  const wrong = [...perDay.entries()].filter(
    ([key, n]) => n !== 96 && key !== '2025-03-30' && key !== '2025-10-26',
  );
  assert.deepEqual(wrong, []);

  const slotAt = (dateKey, hhmm) =>
    Math.round((utcFromLocal(dateKey, hhmm) - compass.startUtc) / 900_000);
  // Every quarter-hour of an hour carries that hour's class, on both days the
  // clock changes: 2025-03-30 is 23 hours, 2025-10-26 is 25.
  for (const dateKey of ['2025-03-30', '2025-10-26']) {
    for (const hhmm of ['00:00', '00:15', '12:00', '12:45', '23:00']) {
      const index = slotAt(dateKey, hhmm);
      assert.equal(compass.values[index + 1], compass.values[index], `${dateKey} ${hhmm} does not repeat`);
      assert.equal(compass.values[index + 2], compass.values[index]);
    }
  }
});

test('a G14 bill is the energy times the class rate, slot by slot', () => {
  const option = g14OptionFor(data, { operatorId: 'tauron' });
  assert.ok(option !== null);
  assert.equal(option.networkGroup, 'G14dynamic');
  assert.equal(option.zoneSource, 'compass');

  // Four quarter-hours, one of each class, one kWh in each.
  const day = { startUtc: utcFromLocal('2025-01-01'), stepMinutes: 15 };
  const mini = { startUtc: day.startUtc, values: [0, 1, 2, 3] };
  const bill = billFor([1, 1, 1, 1], day, option, terms, {
    zones: zonesFor(option, day, 4, mini),
    index: [100, 100, 100, 100],
  });

  const expected = RATES.S1 + RATES.S2 + RATES.S3 + RATES.S4;
  assert.ok(Math.abs(bill.distribution - expected) < 1e-12, `distribution ${bill.distribution}`);
  assert.deepEqual(bill.kwhByZone, { S1: 1, S2: 1, S3: 1, S4: 1 });
  // The energy side is still the index plus the markup, unchanged by the group.
  assert.ok(Math.abs(bill.energy - (4 * (0.1 + option.indexEnergy.markupPlnPerKwh))) < 1e-12);
});

test('a compass tariff refuses to be billed without the compass', () => {
  const option = g14OptionFor(data, { operatorId: 'tauron' });
  assert.throws(() => zonesFor(option, YEAR), /compass/);
  // PGE has no such group, so the report there is three rows and one dynamic
  // contract on the household's own network group, as before.
  assert.equal(g14OptionFor(data, { operatorId: 'pge' }), null);
});

test('the audit prices G14dynamic when it has the compass, and only then', () => {
  assert.equal(auditFor({ answers: DEFAULT_ANSWERS, data, priceYear }).g14, null);

  assert.ok(g14Row !== undefined, 'the ranking has no G14dynamic row');
  assert.match(tariffName(g14Row.option), /G14dynamic/);

  // The class split is the household's own energy, not the year's.
  const classes = kwhByClass(audit.kwhPerSlot, compass);
  assert.ok(Math.abs(classes.reduce((sum, entry) => sum + entry.kwh, 0) - audit.annualKwh) < 1e-6);
  assert.ok(Math.abs(classes.reduce((sum, entry) => sum + entry.share, 0) - 1) < 1e-12);

  // And the bill is that energy times the class rates, recomputed here.
  let expected = 0;
  for (let i = 0; i < audit.kwhPerSlot.length; i++) {
    expected += audit.kwhPerSlot[i] * RATES[zoneOfCode(compass.values[i])];
  }
  assert.ok(Math.abs(g14Row.bill.distribution - expected) < 1e-6, `distribution ${g14Row.bill.distribution}`);
  assert.equal(audit.g14.option.id, g14Row.option.id);
  assert.ok(Math.abs(audit.g14.deltaVsNetworkGroup - (g14Row.bill.gross - audit.dynamic.bill.gross)) < 1e-9);
});

test('the bundled household lands in S2 mostly, and the compass beats its own network group', () => {
  // The number the report prints. G14dynamic's normal-hours rate (0,0893) is a
  // third of G11's flat one (0,2464), so a household that keeps its load out of
  // the evening pays far less for the network — and the 12% it does put in S3
  // is what the plan has to work with.
  const share = Object.fromEntries(audit.g14.classes.map((entry) => [entry.id, entry.share]));
  assert.ok(Math.abs(share.S2 - 0.763) < 0.005, `S2 is ${share.S2}`);
  assert.ok(Math.abs(share.S3 - 0.121) < 0.005, `S3 is ${share.S3}`);
  assert.ok(audit.g14.shareAbove < 0.2, `${audit.g14.shareAbove} of the year in S3/S4`);

  const g11 = audit.rows.find((row) => row.option.group === 'G11');
  assert.ok(g14Row.bill.gross < g11.bill.gross, 'G14dynamic should be cheaper for this household');
  assert.ok(Math.abs(g14Row.bill.gross - 3176.39) < 0.02, `G14dynamic bill ${g14Row.bill.gross}`);
  assert.ok(Math.abs(audit.saving - 160.05) < 0.02, `saving ${audit.saving}`);
  assert.equal(audit.best.option.zoneSource, 'compass');
});

test('the fairness panel carries the compass row and accounts for every household', () => {
  const fairness = fairnessFor({ data, priceYear, compass });
  const row = fairness.rows.find((entry) => entry.option.zoneSource === 'compass');
  assert.ok(row !== undefined, 'the panel has no G14dynamic row');
  assert.equal(row.better + row.worse + row.same, fairness.panelSize);
  // It is not free for everybody: the panel has to say who pays more, and the
  // one household it does hurt is named.
  assert.ok(row.worse >= 1, 'G14dynamic hurts nobody in the panel, which the model says is false');
  assert.ok(row.hurts.every((hurt) => hurt.extra > 0.005));
  assert.ok(row.hurts.some((hurt) => hurt.name.includes('pompa ciepła')));
});

test('a compass file with a code that is not a class is refused by name', () => {
  const header = [
    '# test',
    '# start-utc: 2025-01-01T00:00:00Z',
    '# step-minutes: 15',
    '# slots: 2',
    'usage_class',
  ].join('\n');
  assert.throws(() => parseCompassCsv(`${header}\n0\n4\n`), /not a compass class/);
  assert.throws(() => parseCompassCsv(`${header}\n0\n1.5\n`), /not a compass class/);
  const ok = parseCompassCsv(`${header}\n2\n3\n`);
  assert.deepEqual(compassZones(ok), ['S3', 'S4']);
});
