import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { auditFor } from '../src/lib/audit.js';
import { parseCompassCsv } from '../src/lib/compass.js';
import { afterPlanFor, backgroundYear, describePlanYear, planYearFor, planYearForOptions } from '../src/lib/plan-year.js';
import { DEFAULT_ANSWERS, profileFor, profileYear } from '../src/lib/profile.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { billFor, resolveTariffs, zonesFor } from '../src/lib/tariff.js';

/**
 * The roof in the plan.
 *
 * `profile.js` nets a household's panels against its own consumption, so a
 * prosumer's year is the energy bought from the grid and the surplus is the
 * energy exported for nothing. The plan reads that surplus as the free energy a
 * cycle may move into: a wash at a sunny noon is covered by the roof, and the
 * bill the card prints is computed on the energy bought, not on the energy the
 * cycles carry. These tests check the arithmetic on the bundled year — that the
 * surplus is the exported energy, that a bigger roof buys less, that the plan
 * spends the surplus on the cycles rather than on the evening — and the card's
 * sentence, so the figure and the words cannot drift apart.
 */

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const compass = parseCompassCsv(await readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'));
const timeline = profileYear();
const { options, terms } = resolveTariffs(data);
const slots = prices.values.length;

/** The sum of an array of kilowatt-hours. */
const total = (values) => values.reduce((sum, value) => sum + value, 0);

/** A household's year plan with the roof it owns, as the page builds it. */
function roofedPlan(pvKwp) {
  const answers = { ...DEFAULT_ANSWERS, pvKwp };
  const background = backgroundYear({ answers, timeline });
  return {
    answers,
    background,
    plan: planYearFor({ answers, prices, timeline, background: background.kwhPerSlot, surplus: background.surplus }),
  };
}

/** The plan table for one household, every offer solved on its own price. */
function rowsFor(answers) {
  const audit = auditFor({ answers, data, priceYear: prices, compass, operatorId: 'tauron', currentGroup: 'G11', timeline });
  const background = backgroundYear({ answers, timeline });
  const { rows } = planYearForOptions({
    answers,
    prices,
    options: audit.rows.map((row) => row.option),
    terms,
    timeline,
    compass,
    background: background.kwhPerSlot,
    surplus: background.surplus,
  });
  const bills = Object.fromEntries(audit.rows.map((row) => [row.option.id, row.bill.gross]));
  return { audit, rows, bills, after: afterPlanFor({ rows, bills }) };
}

test('the surplus is exactly the energy the profile exports', () => {
  for (const pvKwp of [2, 6, 10]) {
    const profile = profileFor({ ...DEFAULT_ANSWERS, pvKwp }, timeline);
    assert.equal(profile.pvSurplusKwh.length, slots);
    assert.ok(Math.abs(total(profile.pvSurplusKwh) - profile.pvExportedKwh) < 1e-6, `${pvKwp} kWp: the surplus is not the export`);
    for (let i = 0; i < slots; i++) {
      assert.ok(profile.pvSurplusKwh[i] >= 0, `slot ${i} exports a negative amount`);
      // A quarter-hour is either bought from the grid or exported to it, never
      // both: the profile nets production against consumption in the same slot.
      assert.ok(!(profile.pvSurplusKwh[i] > 0 && profile.kwhPerSlot[i] > 0), `slot ${i} imports and exports at once`);
    }
  }

  assert.ok(profileFor(DEFAULT_ANSWERS, timeline).pvSurplusKwh.every((kwh) => kwh === 0));
});

test('the background keeps the roof and the appliances the plan cannot move', () => {
  const answers = { ...DEFAULT_ANSWERS, appliances: ['washing', 'dishwasher', 'dryer', 'airConditioning'], pvKwp: 6 };
  const background = backgroundYear({ answers, timeline });
  // The dryer and the air conditioner are not in `APPLIANCES`, so the search
  // never moves them: they are part of the house, and the roof's surplus is what
  // they leave over.
  const fixed = profileFor({ ...answers, appliances: ['dryer', 'airConditioning'], car: 'none' }, timeline);
  assert.equal(background.source, 'model');
  assert.deepEqual(background.kwhPerSlot, fixed.kwhPerSlot);
  assert.deepEqual(Array.from(background.surplus), Array.from(fixed.pvSurplusKwh));

  // Leaving them out would have made the same house lighter and its roof richer.
  const bare = backgroundYear({ answers: { ...answers, appliances: ['washing', 'dishwasher'] }, timeline });
  assert.ok(total(background.kwhPerSlot) > total(bare.kwhPerSlot) + 400);

  // A meter is imported energy already, so it carries no surplus to spend.
  const metered = backgroundYear({ answers, timeline, measured: background.kwhPerSlot });
  assert.equal(metered.source, 'meter');
  assert.ok(metered.surplus.every((kwh) => kwh === 0));
});

test('a PV household buys less than its cycles carry, and a bigger roof buys less still', () => {
  const imports = [];
  for (const pvKwp of [0, 2, 4, 6, 10]) {
    const { background, plan } = roofedPlan(pvKwp);
    const surplus = background.surplus;
    for (const arm of [plan.naive, plan.planned]) {
      assert.equal(arm.importKwhPerSlot.length, slots);
      for (let i = 0; i < slots; i++) {
        // What the household buys: the cycle's energy less the surplus in that
        // quarter-hour, which the model gives away because it exports it.
        assert.equal(arm.importKwhPerSlot[i], Math.max(0, arm.kwhPerSlot[i] - surplus[i]), `slot ${i} of the ${pvKwp} kWp plan`);
      }
      assert.ok(Math.abs(arm.roofKwh - (arm.kwh - arm.importKwh)) < 1e-9);
    }
    imports.push(plan.planned.importKwh);
  }

  // 380 kWh of wash and dishwasher for the flat of four: the plan buys all of it
  // without a roof and less of it with each roof, because the surplus it moves
  // into is free.
  const bare = roofedPlan(0).plan;
  assert.ok(Math.abs(imports[0] - bare.planned.kwh) < 1e-6, `without a roof the plan bought ${imports[0]} of ${bare.planned.kwh} kWh`);
  assert.ok(imports[0] > 379, `the flat of four moves 380 kWh, not ${imports[0]}`);
  for (let i = 1; i < imports.length; i++) assert.ok(imports[i] < imports[i - 1], `a bigger roof bought more: ${imports}`);
});

test('the plan spends the roof on the cycles and not on the evening', () => {
  const bare = roofedPlan(0).plan;
  const roofed = roofedPlan(6).plan;

  // The household's usual evening is after sunset, so the roof covers nothing
  // there; the plan's hours are the ones the roof pays for.
  assert.ok(roofed.naive.roofKwh < 1, `the evening was covered by ${roofed.naive.roofKwh} kWh`);
  assert.ok(roofed.planned.roofKwh > 200, `the plan covered only ${roofed.planned.roofKwh} kWh`);

  // And the plan that knows the roof leaves the evening, which the plan that does
  // not still uses when the exchange is cheap there.
  const evening = (plan) => {
    let kwh = 0;
    for (let i = 0; i < plan.planned.kwhPerSlot.length; i++) {
      const minute = (i % 96) * 15;
      if (minute >= 17 * 60) kwh += plan.planned.kwhPerSlot[i];
    }
    return kwh;
  };
  assert.ok(evening(roofed) < evening(bare), `the roof did not move the cycles out of the evening: ${evening(roofed)} against ${evening(bare)}`);
});

test('the after-plan bill falls by the saving the roof makes', () => {
  const answers = { ...DEFAULT_ANSWERS, pvKwp: 6 };
  const { rows, bills, after } = rowsFor(answers);
  const row = rows.find((candidate) => candidate.option.id === after[0].option.id);

  // The row's saving is the two arms billed on the energy bought, recomputed here
  // from the plan's own arrays and the offer's own zones.
  const zones = zonesFor(row.option, timeline, slots, compass);
  const settings = { phases: 'singlePhase', zones, ...(row.option.indexEnergy === undefined ? {} : { index: prices.values }) };
  const naive = billFor(row.plan.naive.importKwhPerSlot, timeline, row.option, terms, settings).gross;
  const planned = billFor(row.plan.planned.importKwhPerSlot, timeline, row.option, terms, settings).gross;
  assert.ok(Math.abs(row.saving - (naive - planned)) < 0.005, `${row.saving} against ${naive - planned}`);
  assert.ok(Math.abs(after[0].after - (bills[row.option.id] - row.saving)) < 1e-9);

  // Netting the roof is what makes the figure exact: billed on the energy the
  // cycles carry, the same placements would be worth a couple of hundred złoty
  // less, because the roof covers most of them.
  const carried = billFor(row.plan.planned.kwhPerSlot, timeline, row.option, terms, settings).gross;
  assert.ok(carried - planned > 20, `the roof was worth only ${carried - planned} zł on the plan`);
});

test('a flat tariff still has a best hour when the roof fills it', () => {
  const g11Of = (rows) => rows.find((row) => row.option.group === 'G11' && row.option.indexEnergy === undefined);

  // G11 charges the same in every hour, so a household without a roof has
  // nothing to optimise and keeps the exchange-priced plan.
  const plain = g11Of(rowsFor(DEFAULT_ANSWERS).rows);
  assert.equal(plain.objective, null);
  assert.ok(Math.abs(plain.saving) < 1e-9);

  // A roof breaks that tie: a kilowatt-hour the panels cover costs nothing, so
  // the household on G11 has a best hour after all.
  const roofed = g11Of(rowsFor({ ...DEFAULT_ANSWERS, pvKwp: 6 }).rows);
  assert.notEqual(roofed.objective, null);
  assert.ok(roofed.saving > 0, `G11 with a roof saved ${roofed.saving} zł`);
  assert.ok(roofed.plan.planned.roofKwh > 200);
});

test('the plan card says how much of the cycles the roof covers', () => {
  const answers = { ...DEFAULT_ANSWERS, pvKwp: 6 };
  const { rows } = rowsFor(answers);
  const current = rows.find((row) => row.option.group === 'G11' && row.option.indexEnergy === undefined);
  const text = describePlanYear({ plan: current.plan, rows, current, pv: true });
  assert.match(text, /Plan liczy panele w swoich godzinach: dach pokrywa \d+ kWh z 380 kWh cykli, więc tej części nie kupujesz\./);

  // The same card for a household without panels says nothing about a roof.
  const plain = rowsFor(DEFAULT_ANSWERS);
  const plainCurrent = plain.rows.find((row) => row.option.group === 'G11' && row.option.indexEnergy === undefined);
  assert.doesNotMatch(describePlanYear({ plan: plainCurrent.plan, rows: plain.rows, current: plainCurrent }), /panel|dach/i);

  // A roof that covers none of the cycles says that instead of a zero.
  assert.match(
    describePlanYear({ plan: plainCurrent.plan, rows: plain.rows, current: plainCurrent, pv: true }),
    /Plan liczy panele w swoich godzinach, ale dach nie pokrywa w nich żadnego cyklu\./,
  );
});

test('the roof never puts a cycle outside its window or over the fuse', () => {
  for (const pvKwp of [4, 10]) {
    const { plan } = roofedPlan(pvKwp);
    assert.equal(plan.planned.deadlineViolations, 0, `${pvKwp} kWp: a cycle overran its deadline`);
    assert.equal(plan.planned.capacityViolations, 0, `${pvKwp} kWp: a cycle drew past the fuse`);
    assert.equal(plan.infeasibleDays, 0, `${pvKwp} kWp: a day had no feasible plan`);
  }
});
