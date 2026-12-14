import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { auditFor } from '../src/lib/audit.js';
import { COMPASS_CLASSES, parseCompassCsv } from '../src/lib/compass.js';
import { dayClock } from '../src/lib/dayclock.js';
import { classWindows, dayTariffFor, dayTariffPrices } from '../src/lib/daytariff.js';
import { DEFAULT_ANSWERS, profileYear } from '../src/lib/profile.js';
import { APPLIANCES, planDay, planFixed } from '../src/lib/schedule.js';
import { parsePriceCsv } from '../src/lib/series.js';
import { dynamicOptionFor, g14OptionFor, resolveTariffs, tariffName } from '../src/lib/tariff.js';
import { utcFromLocal } from '../src/lib/warsaw.js';

const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));
const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
const pricesYear = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const compassYear = parseCompassCsv(await readFile(new URL('../src/data/compass-2025.csv', import.meta.url), 'utf8'));
const { options, terms } = resolveTariffs(data);
const WASH = APPLIANCES.filter((appliance) => appliance.id === 'washing');

/** A workday: G12w's zones only exist on one, so a Sunday cannot test them. */
const WORKDAY = '2026-12-16';

const byId = (id) => {
  const option = options.find((entry) => entry.id === id);
  if (option === undefined) throw new Error(`no tariff ${id}`);
  return option;
};

/**
 * The four per-kilowatt-hour charges a plan cannot avoid: the three levies and
 * the excise, read from `tariffs.json` rather than from the module under test.
 */
const levies = Object.values(data.leviesPlnPerKwh).reduce((sum, rate) => sum + rate, 0) + data.excisePlnPerKwh;

const markup = data.sellers.tauron.dynamic.markupPlnPerKwh;

function builtDay(dateKey, prices) {
  return { startUtc: utcFromLocal(dateKey), prices };
}

test('a zone tariff prices the day by its own zones, not by the exchange', () => {
  // A flat exchange price makes the tariff the only thing that moves: whatever
  // the curve does here is the tariff's doing.
  const flat = builtDay(WORKDAY, new Array(96).fill(1000));
  const clock = dayClock(flat.startUtc, 96);
  const priced = dayTariffPrices({ option: byId('tauron-g12w'), terms, day: flat });

  const energy = data.sellers.tauron.groups.G12w.energyPlnPerKwh;
  const network = data.operators.tauron.groups.G12w.distributionPlnPerKwh;
  const peak = (energy.szczytowa + network.szczytowa + levies) * 1000;
  const off = (energy.pozaszczytowa + network.pozaszczytowa + levies) * 1000;
  assert.ok(peak > off);

  const at = (hhmm) => priced.prices[clock.slotAt(hhmm)];
  // 06:00–13:00 peak, 13:00–15:00 off-peak, 15:00–22:00 peak, the rest off-peak.
  assert.equal(at('05:45'), off);
  assert.equal(at('06:00'), peak);
  assert.equal(at('12:45'), peak);
  assert.equal(at('13:00'), off);
  assert.equal(at('14:45'), off);
  assert.equal(at('15:00'), peak);
  assert.equal(at('21:45'), peak);
  assert.equal(at('22:00'), off);
  assert.equal(priced.flat, false);
});

test('a compass tariff prices the network by the class of the hour', () => {
  const flat = builtDay(WORKDAY, new Array(96).fill(1000));
  const clock = dayClock(flat.startUtc, 96);
  const classes = new Array(96).fill(1); // S2 all day...
  for (let i = 24; i < 28; i++) classes[i] = 2; // ...except 06:00–07:00, which is S3
  const priced = dayTariffPrices({ option: g14OptionFor(data, { operatorId: 'tauron' }), terms, day: flat, compass: classes });

  const network = data.operators.tauron.groups.G14dynamic.distributionPlnPerKwh;
  // 1 zł/kWh from the exchange, the seller's markup, the class's network charge
  // and the four fixed charges.
  const s2 = (1 + markup + network.S2 + levies) * 1000;
  const s3 = (1 + markup + network.S3 + levies) * 1000;
  const at = (hhmm) => priced.prices[clock.slotAt(hhmm)];
  assert.ok(Math.abs(at('05:45') - s2) < 1e-9, `${at('05:45')} against ${s2}`);
  assert.ok(Math.abs(at('06:00') - s3) < 1e-9, `${at('06:00')} against ${s3}`);
  assert.ok(Math.abs(at('06:45') - s3) < 1e-9);
  assert.ok(Math.abs(at('07:00') - s2) < 1e-9);
  // 0,3881 against 0,0893: the class is worth 299 zł/MWh, which is the whole
  // reason the card cannot plan on the exchange price alone.
  assert.ok(Math.abs(s3 - s2 - 298.8) < 1e-9);
});

test('the tariff moves the plan the exchange would have placed in its peak', () => {
  // The exchange is cheapest 06:00–09:00, which G12w charges at its peak rate,
  // and its off-peak afternoon sits at 300 PLN/MWh. The old card sent the wash
  // to 06:00; on this tariff that is the expensive hour.
  const prices = new Array(96).fill(1000);
  const clock = dayClock(utcFromLocal(WORKDAY), 96);
  for (let i = clock.slotAt('06:00'); i < clock.slotAt('09:00'); i++) prices[i] = 100;
  for (let i = clock.slotAt('13:00'); i < clock.slotAt('15:00'); i++) prices[i] = 300;
  const dayInput = builtDay(WORKDAY, prices);

  const exchange = planDay(dayInput.prices, WASH, { clock });
  assert.equal(clock.label(exchange.placements[0].startSlot), '06:00');

  const priced = dayTariffPrices({ option: byId('tauron-g12w'), terms, day: dayInput });
  const tariff = planDay(priced.prices, WASH, { clock });
  assert.equal(clock.label(tariff.placements[0].startSlot), '13:00');

  // What the old advice would have cost on the tariff the household is on.
  const asBefore = planFixed(priced.prices, { washing: '06:00' }, WASH, { clock });
  assert.ok(asBefore.cost > tariff.placements[0].cost + 0.1, `${asBefore.cost} against ${tariff.placements[0].cost}`);
});

test('a tariff with one price is named flat, because nothing can be shifted for money', () => {
  const varied = builtDay(WORKDAY, Array.from({ length: 96 }, (_, i) => 300 + i * 10));
  const priced = dayTariffPrices({ option: byId('tauron-g11'), terms, day: varied });
  assert.equal(priced.flat, true);
  assert.equal(new Set(priced.prices).size, 1);

  const card = dayTariffFor({ option: byId('tauron-g11'), terms, day: varied });
  assert.match(card.note, /jedną cenę/);
  assert.match(card.note, /^Plan liczy się pod taryfę G11, najtańszą dla tego domu/);
});

test('the note names the tariff, the recommended one, and the day the compass asks for', () => {
  const flat = builtDay(WORKDAY, new Array(96).fill(1000));
  const clock = dayClock(flat.startUtc, 96);
  const classes = new Array(96).fill(1);
  for (let i = clock.slotAt('06:00'); i < clock.slotAt('09:00'); i++) classes[i] = 2;
  const g14 = g14OptionFor(data, { operatorId: 'tauron' });

  const card = dayTariffFor({ option: g14, terms, day: flat, compass: classes, clock });
  assert.equal(card.label, `Cena na ${tariffName(g14)}`);
  assert.equal(card.onExchange, false);
  assert.match(card.note, /najtańszą dla tego domu w raporcie roku/);
  assert.match(card.note, /zalecane oszczędzanie \(S3\) od 06:00 do 09:00/);
  assert.match(card.note, /0,3881 zł\/kWh zamiast 0,0893/);

  // A day the compass leaves entirely in S2 has no window to name.
  const moving = builtDay(WORKDAY, Array.from({ length: 96 }, (_, i) => 400 + i * 10));
  const quiet = dayTariffFor({ option: g14, terms, day: moving, compass: new Array(96).fill(1), clock });
  assert.match(quiet.note, /cała doba jest w klasie S2/);

  // The CLI can price any offer; only the recommended one may claim to be it.
  const other = dayTariffFor({ option: g14, terms, day: flat, compass: classes, clock, recommended: false });
  assert.equal(other.note.startsWith('Plan liczy się pod taryfę Ceny Dynamiczne'), true);
  assert.doesNotMatch(other.note, /najtańszą/);
});

test('a compass tariff without its classes falls back to the exchange and says so', () => {
  const flat = builtDay(WORKDAY, Array.from({ length: 96 }, (_, i) => 400 + i));
  const g14 = g14OptionFor(data, { operatorId: 'tauron' });
  const card = dayTariffFor({ option: g14, terms, day: flat, compass: null });

  assert.equal(card.onExchange, true);
  assert.equal(card.label, 'Cena giełdowa');
  assert.deepEqual(card.prices, flat.prices);
  assert.match(card.note, /Kompasu PSE na tę dobę nie ma/);
  assert.match(card.note, /sieci G14dynamic nie da się wycenić/);
});

test('a day of classes reads as its runs, not as 96 numbers', () => {
  const zones = ['S2', 'S2', 'S3', 'S3', 'S3', 'S1'];
  assert.deepEqual(classWindows(zones), [
    { zone: 'S2', first: 0, last: 1 },
    { zone: 'S3', first: 2, last: 4 },
    { zone: 'S1', first: 5, last: 5 },
  ]);
});

test('the bundled day carries the compass its card prices the recommended tariff on', () => {
  assert.equal(day.compass.length, day.prices.length);
  for (const code of day.compass) {
    assert.ok(
      COMPASS_CLASSES.some((entry) => entry.code === code),
      `class ${code} is not a compass class`,
    );
  }

  const audit = auditFor({
    answers: DEFAULT_ANSWERS,
    data,
    operatorId: 'tauron',
    currentGroup: 'G11',
    phases: 'singlePhase',
    prices: pricesYear,
    terms,
    timeline: profileYear(),
    compass: compassYear,
    priceYear: pricesYear,
  });
  // The flat of four's cheapest offer is the compass one, so the card's curve is
  // the exchange plus the class network: 1 522,43 at 13:00 (S3) becomes
  // 1 522,43 + 84,20 + 388,10 + 48,50.
  assert.equal(audit.best.option.zoneSource, 'compass');
  const clock = dayClock(day.meta.startUtc, day.prices.length);
  const card = dayTariffFor({ option: audit.best.option, terms, day: { startUtc: day.meta.startUtc, prices: day.prices }, compass: day.compass, clock });

  const network = data.operators.tauron.groups.G14dynamic.distributionPlnPerKwh;
  const at = (hhmm) => card.prices[clock.slotAt(hhmm)];
  const expected = (rce, zone) => (rce / 1000 + markup + network[zone] + levies) * 1000;
  assert.ok(Math.abs(at('12:45') - expected(1257.57, 'S2')) < 1e-9);
  assert.ok(Math.abs(at('13:00') - expected(1522.43, 'S3')) < 1e-9);
  assert.ok(Math.abs(at('13:45') - expected(1734.62, 'S3')) < 1e-9);
  assert.ok(Math.abs(at('14:00') - expected(1739.38, 'S2')) < 1e-9);
  assert.match(card.note, /\(S3\) od 13:00 do 14:00/);
  assert.equal(card.flat, false);
});

test('the dynamic contract on the household’s own network group keeps its own zones', () => {
  // Ceny Dynamiczne on G11 is the offer the report prices beside the compass
  // one; its curve is the exchange shifted by a constant, so it stays movable
  // and the plan follows the exchange within it.
  const prices = Array.from({ length: 96 }, (_, i) => 400 + i * 10);
  const dayInput = builtDay(WORKDAY, prices);
  const dynamic = dynamicOptionFor(data, { operatorId: 'tauron', group: 'G11' });
  const priced = dayTariffPrices({ option: dynamic, terms, day: dayInput });

  const expected = (rce) => (rce / 1000 + markup + data.operators.tauron.groups.G11.distributionPlnPerKwh.calodobowa + levies) * 1000;
  for (const slot of [0, 40, 95]) {
    assert.ok(Math.abs(priced.prices[slot] - expected(prices[slot])) < 1e-9, `slot ${slot}`);
  }
  assert.equal(new Set(priced.zones).size, 1);
  assert.equal(priced.flat, false);
});
