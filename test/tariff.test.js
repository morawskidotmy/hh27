import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { billFor, capacityCharge, monthsCovered, resolveTariffs, zoneAt } from '../src/lib/tariff.js';
import { utcFromLocal } from '../src/lib/warsaw.js';

const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const { options, terms } = resolveTariffs(data);

const SLOTS = 365 * 96;
const YEAR = { startUtc: utcFromLocal('2025-01-01'), stepMinutes: 15 };

/** A flat year of `totalKwh`, which has no shape and so isolates the prices. */
const flatYear = (totalKwh) => new Array(SLOTS).fill(totalKwh / SLOTS);

const option = (id) => {
  const found = options.find((candidate) => candidate.id === id);
  assert.ok(found, `no tariff ${id}`);
  return found;
};

const round2 = (value) => Math.round(value * 100) / 100;

/** The bill without the abonament, which is how the published figures are built. */
const withoutSubscription = (bill) => round2(bill.gross - bill.subscription * (1 + terms.vat));

const zoneOf = (id, dateKey, hhmm) => zoneAt(option(id), utcFromLocal(dateKey, hhmm));

test('every tariff names its source, its decision and the period it is valid for', () => {
  assert.match(data.validFrom, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(data.validTo, /^\d{4}-\d{2}-\d{2}$/);

  for (const [id, operator] of Object.entries(data.operators)) {
    assert.ok(operator.source.startsWith('https://'), `operator ${id} has no source URL`);
    assert.ok(operator.decision.length > 10, `operator ${id} has no decision number`);
    for (const [group, entry] of Object.entries(operator.groups)) {
      // A group either says where its zones are on the clock, or names the
      // compass as the thing that decides them — and then prices all four of
      // its classes, because a missing one is a bill with a hole in it.
      if (entry.zoneSource === 'compass') {
        assert.deepEqual(
          Object.keys(entry.distributionPlnPerKwh).sort(),
          ['S1', 'S2', 'S3', 'S4'],
          `operator ${id} ${group} does not price every compass class`,
        );
      } else {
        assert.ok(entry.schedule.length > 0, `operator ${id} ${group} has no zone schedule`);
      }
    }
  }

  for (const [id, seller] of Object.entries(data.sellers)) {
    assert.ok(seller.source.startsWith('https://'), `seller ${id} has no source URL`);
    assert.ok(seller.decision.length > 10, `seller ${id} has no decision number`);
    assert.ok(data.operators[seller.operator], `seller ${id} names an unknown operator`);
  }
});

test('every tariff has an energy price, a network price and a fixed charge', () => {
  assert.equal(options.length, 6, 'two sellers times three groups');

  for (const entry of options) {
    const zones = new Set([
      ...Object.keys(entry.energyPlnPerKwh),
      ...Object.keys(entry.distributionPlnPerKwh),
    ]);
    assert.ok(zones.size > 0, `${entry.id} prices no zone`);

    for (const zone of zones) {
      assert.ok(entry.energyPlnPerKwh[zone] > 0, `${entry.id} has no energy price for ${zone}`);
      assert.ok(entry.distributionPlnPerKwh[zone] > 0, `${entry.id} has no network price for ${zone}`);
    }

    assert.ok(entry.standingPlnPerMonth.singlePhase > 0, `${entry.id} has no single-phase standing charge`);
    assert.ok(entry.standingPlnPerMonth.threePhase > 0, `${entry.id} has no three-phase standing charge`);
    assert.ok(entry.subscriptionPlnPerMonth > 0, `${entry.id} has no abonament`);
    assert.ok(entry.schedule.length > 0, `${entry.id} has no zone schedule`);
    assert.ok(zones.has(entry.defaultZone), `${entry.id} falls back to an unpriced zone`);
  }
});

test('a full year of every tariff only ever uses zones it can price', () => {
  for (const entry of options) {
    const bill = billFor(flatYear(2000), YEAR, entry, terms);
    const priced = new Set([
      ...Object.keys(entry.energyPlnPerKwh),
      ...Object.keys(entry.distributionPlnPerKwh),
    ]);
    assert.deepEqual(
      Object.keys(bill.kwhByZone).sort(),
      [...priced].sort(),
      `${entry.id} does not use exactly the zones it prices`,
    );
  }
});

test('the published annual bill for 1 800 kWh is reproduced to the grosz', () => {
  // docs/research/DATA.md §4 records both figures as published in November 2026
  // for a 1 800 kWh year, without the abonament, which the seller has charged
  // separately since 1 October 2026. A one-zone tariff has no shape in it, so a
  // flat year is the right input.
  const tauron = billFor(flatYear(1800), YEAR, option('tauron-g11'), terms);
  assert.equal(withoutSubscription(tauron), 2115.77, 'TAURON G11, single-phase');

  const pge = billFor(flatYear(1800), YEAR, option('pge-g11'), terms, { phases: 'threePhase' });
  assert.equal(withoutSubscription(pge), 2379.31, 'PGE Obrót G11, three-phase');
});

test('a bill adds up and its parts are billed once each', () => {
  const bill = billFor(flatYear(2400), YEAR, option('pge-g12w'), terms);

  // 35 040 additions of a small float leave a few parts in 10^12 behind, so the
  // comparisons below are relative to the size of the bill rather than absolute.
  const zoneKwh = Object.values(bill.kwhByZone).reduce((sum, kwh) => sum + kwh, 0);
  assert.ok(Math.abs(zoneKwh - bill.kwh) < 1e-6, 'the zones do not account for all the energy');
  assert.ok(Math.abs(bill.kwh - 2400) < 1e-6, 'the profile total is wrong');
  assert.equal(bill.months, 12);

  const parts = bill.energy + bill.distribution + bill.levies + bill.excise + bill.standing + bill.capacity + bill.subscription;
  assert.ok(Math.abs(parts - bill.net) < 1e-9, 'the parts do not sum to the net total');
  assert.ok(Math.abs(bill.gross - bill.net * 1.23) < 1e-9, 'VAT is not applied once to the whole bill');

  // Excise is charged per kWh on top of the seller's price, and the three
  // levies are a fixed rate per kWh whichever zone the energy was taken in.
  assert.ok(Math.abs(bill.excise - 2400 * 0.005) < 1e-9);
  assert.ok(Math.abs(bill.levies - 2400 * (0.0332 + 0.0073 + 0.003)) < 1e-9);
});

test('the capacity charge steps at the published consumption bands', () => {
  const bands = terms.capacityChargePlnPerMonth;
  assert.equal(capacityCharge(400, bands), 4.29);
  assert.equal(capacityCharge(500, bands), 4.29);
  assert.equal(capacityCharge(1200, bands), 10.31);
  assert.equal(capacityCharge(1201, bands), 17.18);
  assert.equal(capacityCharge(2800, bands), 17.18);
  assert.equal(capacityCharge(2801, bands), 24.05);
  assert.equal(capacityCharge(20000, bands), 24.05);
});

test('a profile that adds up to a band boundary stays in the lower band', () => {
  // Summing 35 040 slots leaves float noise around the exact figure, and the
  // band above 1 200 kWh costs 6.87 zł a month more. The bill has to read the
  // total the way a meter does, to the watt-hour.
  const g11 = option('tauron-g11');
  const atBoundary = billFor(flatYear(1200), YEAR, g11, terms);
  const above = billFor(flatYear(1200.4), YEAR, g11, terms);

  assert.equal(round2(atBoundary.capacity / atBoundary.months), 10.31);
  assert.equal(round2(above.capacity / above.months), 17.18);
});

test('fixed charges follow the calendar, not the slot count', () => {
  const day = { startUtc: utcFromLocal('2025-07-15'), stepMinutes: 15 };
  assert.equal(monthsCovered(day, 96), 1);

  const quarter = { startUtc: utcFromLocal('2025-01-15'), stepMinutes: 15 };
  assert.equal(monthsCovered(quarter, 60 * 96), 3, '15 January to 15 March touches three months');
  assert.equal(monthsCovered(YEAR, SLOTS), 12);
});

test('a single-zone tariff bills the same in every hour', () => {
  const g11 = option('tauron-g11');
  for (const hhmm of ['00:00', '06:00', '13:00', '19:00', '23:45']) {
    assert.equal(zoneAt(g11, utcFromLocal('2025-07-15', hhmm)), 'calodobowa');
  }
});

test('TAURON zones are wall-clock hours, with 13:00-15:00 in the cheap zone', () => {
  // G12: night is 22:00-06:00 and 13:00-15:00, all year, every day.
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '05:45'), 'nocna');
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '06:00'), 'dzienna');
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '12:45'), 'dzienna');
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '13:00'), 'nocna');
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '14:45'), 'nocna');
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '15:00'), 'dzienna');
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '21:45'), 'dzienna');
  assert.equal(zoneOf('tauron-g12', '2025-07-15', '22:00'), 'nocna');

  // G12 has no weekend rule, so a Saturday noon is still the day zone.
  assert.equal(zoneOf('tauron-g12', '2025-07-19', '12:00'), 'dzienna');
});

test('TAURON G12w makes the whole weekend and every holiday off-peak', () => {
  assert.equal(zoneOf('tauron-g12w', '2025-07-15', '12:00'), 'szczytowa');
  assert.equal(zoneOf('tauron-g12w', '2025-07-15', '13:30'), 'pozaszczytowa');
  assert.equal(zoneOf('tauron-g12w', '2025-07-19', '12:00'), 'pozaszczytowa', 'Saturday');
  assert.equal(zoneOf('tauron-g12w', '2025-07-20', '19:00'), 'pozaszczytowa', 'Sunday evening');
  assert.equal(zoneOf('tauron-g12w', '2025-11-11', '12:00'), 'pozaszczytowa', 'Independence Day');
  assert.equal(zoneOf('tauron-g12w', '2025-11-12', '12:00'), 'szczytowa', 'the Wednesday after it');
});

test('PGE G12 and G12w move their zone boundaries between summer and winter', () => {
  // Summer, 1 April - 30 September: day 06:00-15:00 and 17:00-22:00.
  assert.equal(zoneOf('pge-g12', '2025-07-15', '14:45'), 'dzienna');
  assert.equal(zoneOf('pge-g12', '2025-07-15', '15:00'), 'nocna');
  assert.equal(zoneOf('pge-g12', '2025-07-15', '16:45'), 'nocna');
  assert.equal(zoneOf('pge-g12', '2025-07-15', '17:00'), 'dzienna');

  // Winter, 1 October - 31 March: day 06:00-13:00 and 15:00-22:00, so the
  // afternoon dip moves to 13:00-15:00 and 16:00 is a day-zone hour again.
  assert.equal(zoneOf('pge-g12', '2025-01-15', '12:45'), 'dzienna');
  assert.equal(zoneOf('pge-g12', '2025-01-15', '13:00'), 'nocna');
  assert.equal(zoneOf('pge-g12', '2025-01-15', '14:45'), 'nocna');
  assert.equal(zoneOf('pge-g12', '2025-01-15', '15:00'), 'dzienna');
  assert.equal(zoneOf('pge-g12', '2025-01-15', '21:45'), 'dzienna');
  assert.equal(zoneOf('pge-g12', '2025-01-15', '22:00'), 'nocna');

  // The same clock time is in a different zone in the two halves of the year.
  assert.notEqual(zoneOf('pge-g12', '2025-07-15', '16:00'), zoneOf('pge-g12', '2025-01-15', '16:00'));

  // G12w adds the weekend, and only the weekend.
  assert.equal(zoneOf('pge-g12w', '2025-07-15', '16:00'), 'nocna');
  assert.equal(zoneOf('pge-g12w', '2025-07-19', '16:00'), 'nocna');
  assert.equal(zoneOf('pge-g12w', '2025-07-19', '09:00'), 'nocna', 'Saturday morning');
  assert.equal(zoneOf('pge-g12', '2025-07-19', '09:00'), 'dzienna', 'G12 has no weekend');
});

test('the zone is decided in Polish local time, not UTC', () => {
  // 06:00 local is 04:00 UTC in summer. A UTC reading would put this slot in
  // the night zone and quietly shift every figure in the audit.
  const slot = utcFromLocal('2025-07-15', '06:00');
  assert.equal(zoneAt(option('tauron-g12'), slot), 'dzienna');
  assert.equal(zoneAt(option('tauron-g12'), slot - 15 * 60_000), 'nocna');
});

test('a zone without a price is refused, not billed as nothing', () => {
  const broken = {
    ...option('tauron-g12w'),
    energyPlnPerKwh: { szczytowa: 0.6 },
  };
  assert.throws(() => billFor(flatYear(100), YEAR, broken, terms), /no price for zone "pozaszczytowa"/);
});
