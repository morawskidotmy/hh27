import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { FAIRNESS_PANEL, auditFor, fairnessCopy, fairnessFor } from '../src/lib/audit.js';
import { tariffName } from '../src/lib/tariff.js';
import { parseCarbonCsv } from '../src/lib/carbon.js';
import { parseCompassCsv } from '../src/lib/compass.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from '../src/lib/profile.js';
import { billFor, resolveTariffs, zonesFor } from '../src/lib/tariff.js';
import { parsePriceCsv } from '../src/lib/series.js';

/**
 * The audit is the report screen's arithmetic, and the numbers it prints end up
 * in `PLAN.md` and in the pitch. These tests hold it to three things: the
 * ranking is the ranking of the bills it says it computed, the fairness view
 * counts every panel household exactly once, and the fast zone path bills the
 * same as the slow one.
 */

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const carbon = parseCarbonCsv(await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'));
const { options, terms } = resolveTariffs(data);
const YEAR = profileYear();

const audit = auditFor({ answers: DEFAULT_ANSWERS, data, carbon });

const byId = (id) => {
  const found = options.find((candidate) => candidate.id === id);
  assert.ok(found, `no tariff ${id}`);
  return found;
};

test('the report ranks the tariffs of the household operator, cheapest first', () => {
  assert.equal(audit.operatorName, 'TAURON Dystrybucja');
  assert.deepEqual(
    audit.rows.map((row) => row.option.group),
    ['G12w', 'G12', 'G11'],
    'the flat of four lands on G12w under the 2026 TAURON table',
  );
  assert.equal(audit.best, audit.rows[0]);
  assert.equal(audit.best.isBest, true);
  assert.equal(audit.current.option.group, 'G11');
  assert.equal(audit.current.isCurrent, true);
  assert.equal(audit.current.delta, 0);

  for (const row of audit.rows) {
    assert.equal(row.delta, row.bill.gross - audit.current.bill.gross, `${row.option.id} delta`);
  }
  assert.equal(audit.saving, audit.current.bill.gross - audit.best.bill.gross);
  assert.ok(audit.saving > 0);
});

test('the headline is the documented saving, at unchanged consumption', () => {
  // `PLAN.md` quotes these three figures for the flat of four. Pinning them here
  // means a change to the model, the tariff table or the calendar has to update
  // the document rather than leaving it stale.
  assert.equal(audit.annualKwh.toFixed(0), '2880');
  assert.equal(audit.current.bill.gross.toFixed(2), '3336.44');
  assert.equal(audit.best.bill.gross.toFixed(2), '3218.12');
  assert.equal(audit.saving.toFixed(2), '118.32');

  // The formatter separates the number from the currency with a non-breaking
  // space, as Polish typography does; compare on ordinary spaces.
  const flat = (text) => text.replace(/\u00a0/g, ' ');
  assert.equal(flat(audit.headline), 'Na G12w zapłacisz o 118,32 zł mniej niż dziś na G11, przy niezmienionym zużyciu.');
  assert.equal(flat(audit.subline), '3 336,44 zł → 3 218,12 zł brutto w roku.');
});

test('the verdict is the headline split into a figure a reader can find', () => {
  // The page stacks the three parts instead of printing the sentence: the
  // figure has to be the same saving the sentence names, and the caption has to
  // name both tariffs, or the screen and the terminal would disagree.
  const flat = (text) => text.replace(/\u00a0/g, ' ');
  assert.equal(audit.verdict.label, 'Oszczędzasz w roku');
  assert.equal(flat(audit.verdict.amount), '118,32 zł');
  assert.equal(audit.verdict.caption, 'na G12w zamiast G11');
  assert.equal(audit.verdict.saving, true);
  assert.ok(audit.headline.includes(audit.verdict.amount), 'the sentence carries the same figure');
  assert.equal(audit.pvNote, '');

  const cheapest = auditFor({ answers: DEFAULT_ANSWERS, data, carbon, currentGroup: 'G12w' });
  assert.equal(cheapest.verdict.label, 'Twój rachunek w roku');
  assert.equal(flat(cheapest.verdict.amount), '3 218,12 zł');
  assert.equal(cheapest.verdict.caption, 'na G12w — najtaniej z porównanych taryf');
  assert.equal(cheapest.verdict.saving, false);
});

test('a roof is stated once, outside the sentence, so the figure stays clean', () => {
  const roofed = auditFor({ answers: { ...DEFAULT_ANSWERS, pvKwp: 6 }, data, carbon });
  assert.ok(roofed.profile.pvUsedKwh > 0);
  // The kilowatt-hours carry the same thousands separator the rest of the
  // report prints, because the note is now its own line under the figure.
  assert.match(roofed.pvNote, /^Liczby dotyczą tylko energii pobranej z sieci \(1\u00a0112 kWh z paneli zostaje w domu\)\.$/);
  assert.doesNotMatch(roofed.headline, /paneli/);
  assert.doesNotMatch(roofed.subline, /paneli/);
});

test('a household already on the cheapest tariff is told so, not sold a switch', () => {
  const cheapest = auditFor({ answers: DEFAULT_ANSWERS, data, carbon, currentGroup: 'G12w' });

  assert.equal(cheapest.saving, 0);
  assert.equal(cheapest.best.option.group, 'G12w');
  assert.match(cheapest.headline, /^G12w jest najtańszą taryfą dla Twojego zużycia\.$/);
  assert.equal(cheapest.rows.find((row) => row.option.group === 'G11').delta > 0, true);
});

test('the other operator is reported as information, priced on the same year', () => {
  assert.equal(audit.elsewhere.length, 1);
  const [other] = audit.elsewhere;
  assert.equal(other.operatorName, 'PGE Dystrybucja');
  assert.equal(other.option.group, 'G12w');
  assert.ok(other.bill.gross > audit.current.bill.gross, 'PGE is dearer for this household, and the report says so');
});

test('a household cannot be audited on an operator or a group that does not exist', () => {
  assert.throws(() => auditFor({ answers: DEFAULT_ANSWERS, data, operatorId: 'enea' }), /nieznany operator/);
  assert.throws(() => auditFor({ answers: DEFAULT_ANSWERS, data, currentGroup: 'G13' }), /nie ma taryfy G13/);
});

test('the year can be scaled to a metered total, and the bills follow it', () => {
  const scaled = auditFor({ answers: DEFAULT_ANSWERS, data, targetKwh: 6000 });
  const kwh = scaled.kwhPerSlot.reduce((sum, value) => sum + value, 0);

  assert.equal(scaled.annualKwh, 6000);
  assert.ok(Math.abs(kwh - 6000) < 1e-6, `slots sum to ${kwh}`);
  assert.ok(scaled.current.bill.gross > audit.current.bill.gross, 'twice the energy costs more');
});

test('the fairness view counts every panel household exactly once per tariff', () => {
  const fairness = fairnessFor({ data });

  assert.equal(fairness.panelSize, FAIRNESS_PANEL.length);
  assert.equal(fairness.rows.length, 3);

  for (const row of fairness.rows) {
    assert.equal(row.better + row.worse + row.same, fairness.panelSize, `${row.option.id} accounts for the panel`);
    assert.equal(row.hurts.length, row.worse);
    for (let i = 1; i < row.hurts.length; i++) {
      assert.ok(row.hurts[i - 1].extra >= row.hurts[i].extra, `${row.option.id} hurts are dearest first`);
    }
  }
});

test('the current tariff never hurts the panel, because it is the comparison', () => {
  const fairness = fairnessFor({ data });
  const g11 = fairness.rows.find((row) => row.option.group === 'G11');

  assert.equal(g11.better, 0);
  assert.equal(g11.worse, 0);
  assert.equal(g11.same, fairness.panelSize);
});

test('a tariff that hurts somebody names them, and the count is real', () => {
  const fairness = fairnessFor({ data });
  const g12 = fairness.rows.find((row) => row.option.group === 'G12');

  assert.equal(g12.worse, 1, 'G12 is the tariff that is not free for every shape');
  assert.match(g12.hurts[0].name, /gotowanie gazowe/);
  assert.ok(g12.hurts[0].extra > 0);

  // The named household is genuinely dearer on G12: price it independently.
  const household = FAIRNESS_PANEL.find((entry) => entry.name === g12.hurts[0].name);
  assert.ok(household, 'the fairness row names a household from the panel');
  const year = profileFor(household.answers, YEAR).kwhPerSlot;
  const onG12 = billFor(year, YEAR, byId('tauron-g12'), terms).gross;
  const onG11 = billFor(year, YEAR, byId('tauron-g11'), terms).gross;
  assert.ok(Math.abs(onG12 - onG11 - g12.hurts[0].extra) < 1e-6);
});

test('the fairness panel prints one line per tariff: the count, then who pays more', async () => {
  const priceYear = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
  const compass = parseCompassCsv(await readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'));
  const fairness = fairnessFor({ data, priceYear, compass });
  const copy = fairness.rows.map((row) =>
    fairnessCopy(row, { panelSize: fairness.panelSize, current: row.option.group === 'G11' }),
  );

  // Five rows a reader compares down a column: the tariff, the count, and the
  // one household that loses most — named bare when it is the only one, labelled
  // when the count has said there are several.
  assert.deepEqual(copy, [
    { name: 'G11', count: 'Twoja taryfa', hurt: null },
    { name: 'G12', count: '1 z 8 płaci więcej', hurt: '5 osób, mieszkanie, gotowanie gazowe +15,40\u00a0zł' },
    { name: 'G12w', count: '8 z 8 płaci mniej', hurt: null },
    {
      name: 'Ceny Dynamiczne · sieć G11',
      count: '8 z 8 płaci więcej',
      hurt: 'Więcej płaci: 4 osoby, dom, grzejniki elektryczne +1\u00a0685,61\u00a0zł',
    },
    {
      name: 'Ceny Dynamiczne · sieć G14dynamic',
      count: '1 z 8 płaci więcej',
      hurt: '5 osób, dom, pompa ciepła, PV 6 kWp +152,23\u00a0zł',
    },
  ]);
});

test('a row where a household pays exactly the same says so, because the count must add up', () => {
  const copy = fairnessCopy(
    { option: byId('tauron-g12w'), better: 7, worse: 0, same: 1, hurts: [] },
    { panelSize: 8, current: false },
  );

  assert.equal(copy.count, '7 z 8 płaci mniej, 1 bez zmian');
  assert.equal(copy.hurt, null);
});

test('the fairness view is deterministic and does not depend on the household', () => {
  const first = fairnessFor({ data });
  const second = fairnessFor({ data });

  assert.deepEqual(
    first.rows.map((row) => [row.option.id, row.better, row.worse, row.hurts]),
    second.rows.map((row) => [row.option.id, row.better, row.worse, row.hurts]),
  );
});

test('the CO₂ figure is the bundled year times the profile, labelled an estimate', () => {
  assert.ok(audit.co2, 'the audit takes the carbon year');
  assert.equal(audit.co2.kg, audit.kwhPerSlot.reduce((sum, kwh, i) => sum + kwh * carbon.values[i], 0) / 1000);
  assert.ok(Math.abs(audit.co2.gPerKwh - (audit.co2.kg * 1000) / audit.annualKwh) < 1e-9);
  assert.ok(audit.co2.kg > 1000 && audit.co2.kg < 3000, `a flat of four emits about two tonnes, not ${audit.co2.kg}`);
  assert.match(audit.co2.method, /Szacunek/);
  assert.match(audit.co2.method, /nie jest emisja krańcowa/);

  assert.equal(auditFor({ answers: DEFAULT_ANSWERS, data }).co2, null, 'no carbon year, no claim');
});

test('a tariff name reads the way a bill prints it', () => {
  assert.equal(tariffName(byId('tauron-g11')), 'G11');
  assert.equal(tariffName(byId('pge-g12w')), 'G12w Weekendowa');
});

test('billing with a shared zone array gives the same bill as billing without one', () => {
  // The fairness view and the report reuse one zone array per tariff. If that
  // array were built for the wrong timeline the bills would be quietly wrong,
  // so the fast path is checked against the slow one.
  const year = profileFor(DEFAULT_ANSWERS, YEAR).kwhPerSlot;

  for (const id of ['tauron-g11', 'tauron-g12', 'tauron-g12w']) {
    const option = byId(id);
    const slow = billFor(year, YEAR, option, terms);
    const fast = billFor(year, YEAR, option, terms, { zones: zonesFor(option, YEAR) });
    assert.deepEqual(fast, slow, id);
  }

  assert.throws(() => billFor(year, YEAR, byId('tauron-g12'), terms, { zones: ['dzienna'] }), /zones for/);
});
