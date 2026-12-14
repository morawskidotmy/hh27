import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { parseCarbonCsv } from '../src/lib/carbon.js';
import { planYearFor } from '../src/lib/plan-year.js';
import { DEFAULT_ANSWERS, profileYear } from '../src/lib/profile.js';
import { APPLIANCES, planDay, planFixed, schedule } from '../src/lib/schedule.js';
import { instantOfSlot, parsePriceCsv } from '../src/lib/series.js';
import { carbonShadowPrice, describeTradeoff, planTradeoff, planYearTradeoff } from '../src/lib/tradeoff.js';
import { localClock, localDateKey } from '../src/lib/warsaw.js';

const day = JSON.parse(await readFile(new URL('../src/data/day-2026-12-13.json', import.meta.url), 'utf8'));
const carbon = parseCarbonCsv(await readFile(new URL('../src/data/carbon-2025.csv', import.meta.url), 'utf8'));
const prices = parsePriceCsv(await readFile(new URL('../src/data/prices-2025.csv', import.meta.url), 'utf8'));
const timeline = profileYear();

/** The flat of four, which is the household every figure in PLAN.md quotes. */
const ANSWERS = { ...DEFAULT_ANSWERS, appliances: ['washing', 'dishwasher'] };

const WASH_AND_DISHWASHER = APPLIANCES.filter((appliance) => appliance.id === 'washing' || appliance.id === 'dishwasher');

/** A hand-sized series: one 2 kW quarter-hour costs 0.5 kWh wherever it runs. */
const HAND = {
  prices: [800, 100, 900, 950],
  carbon: [400, 900, 100, 150],
  loads: [{ id: 'x', name: 'X', shape: [2], first: 0, last: 4 }],
};

test('the shadow price spans the whole price range over the whole carbon range', () => {
  // 800 PLN/MWh of price over 500 g/kWh of intensity: a kilogram is worth 1.6 zł
  // at the far end of the slider, and nothing at the near one.
  const series = { prices: [100, 900], carbon: [200, 700] };
  assert.equal(carbonShadowPrice(0, series), 0);
  assert.equal(carbonShadowPrice(1, series), 1.6);
  assert.equal(carbonShadowPrice(0.5, series), 0.8);

  // A grid that emits the same every quarter-hour has nothing to trade.
  assert.equal(carbonShadowPrice(1, { prices: [100, 900], carbon: [500, 500] }), 0);

  assert.throws(() => carbonShadowPrice(1.5, series), /0 to 1/);
  assert.throws(() => carbonShadowPrice(-0.1, series), /0 to 1/);
  assert.throws(() => carbonShadowPrice(0.5, { prices: [100, 900], carbon: [500] }), /1 carbon values for 2 prices/);
});

test('a carbon price moves the load, and the money reported is the money', () => {
  // The cheap quarter-hour is the dirty one: 0,05 zł at 900 g/kWh against
  // 0,45 zł at 100 g/kWh for the same half kilowatt-hour.
  const cheap = schedule({ prices: HAND.prices, carbon: HAND.carbon, loads: HAND.loads });
  assert.equal(cheap.placements[0].startSlot, 1);
  assert.ok(Math.abs(cheap.cost - 0.05) < 1e-12, `cost was ${cheap.cost}`);
  assert.ok(Math.abs(cheap.carbonKg - 0.45) < 1e-12, `carbon was ${cheap.carbonKg}`);

  const clean = schedule({ prices: HAND.prices, carbon: HAND.carbon, loads: HAND.loads, carbonPrice: 2 });
  assert.equal(clean.placements[0].startSlot, 2);
  // The search minimised 1 100 PLN/MWh of objective; the household pays 0,45 zł.
  // A scheduler that returned the blended score would say 0,55 here.
  assert.ok(Math.abs(clean.cost - 0.45) < 1e-12, `cost was ${clean.cost}`);
  assert.ok(Math.abs(clean.carbonKg - 0.05) < 1e-12, `carbon was ${clean.carbonKg}`);

  // The placement carries its own share, so a table can print it per appliance.
  assert.ok(Math.abs(clean.placements[0].carbonKg - 0.05) < 1e-12);
});

test('two starts that cost the same at the shadow price resolve to the cleaner one', () => {
  // 500 + 400 and 400 + 500 are the same objective; the grams are not.
  const result = schedule({
    prices: [500, 400],
    carbon: [400, 500],
    carbonPrice: 1,
    loads: [{ id: 'x', name: 'X', shape: [2], first: 0, last: 2 }],
  });
  assert.equal(result.placements[0].startSlot, 0);
  assert.ok(Math.abs(result.carbonKg - 0.2) < 1e-12);
});

test('without a carbon series nothing is claimed about grams', () => {
  const result = schedule({ prices: HAND.prices, loads: HAND.loads });
  assert.equal(result.carbonKg, null);
  assert.equal(result.placements[0].carbonKg, null);
  assert.throws(() => schedule({ prices: HAND.prices, loads: HAND.loads, carbonPrice: 1 }), /needs the carbon series/);
  assert.throws(
    () => schedule({ prices: HAND.prices, loads: HAND.loads, carbon: [1, 2] }),
    /2 carbon values for 4 slots/,
  );
});

test('the usual evening has a carbon bill of its own', () => {
  const appliance = { id: 'x', name: 'X', kwh: 0.5, peakKw: 2, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '23:45' };
  const result = planFixed(HAND.prices, { x: '00:15' }, [appliance], { carbon: HAND.carbon });
  assert.equal(result.placements[0].startSlot, 1);
  assert.ok(Math.abs(result.cost - 0.05) < 1e-12);
  assert.ok(Math.abs(result.carbonKg - 0.45) < 1e-12);
});

test('the bundled day carries both series on the same 96 quarter-hours', () => {
  assert.equal(day.prices.length, 96);
  assert.equal(day.carbon.length, 96);
  assert.equal(day.meta.slots, 96);
  assert.equal(day.meta.startUtc, Date.parse('2026-12-12T23:00:00Z'));
  assert.equal(day.meta.carbonUnit, 'g CO2eq/kWh');
  assert.match(day.meta.carbonLicence, /CC BY 4\.0/);

  // The extremes of the day, pinned: a re-fetch that moved them would change
  // every number the plan card prints.
  assert.equal(Math.min(...day.carbon), 616.99);
  assert.equal(Math.max(...day.carbon), 804.39);
  assert.equal(day.carbon.indexOf(616.99), 0);
  assert.equal(day.carbon.indexOf(804.39), 85);
});

test('on the bundled day the cheap hour is the clean hour, so the slider does not move it', () => {
  // This is the finding, not a gap: the day's cheapest quarter-hour (00:00) is
  // also its cleanest, and for both appliances the earliest hour of the window
  // wins on both objectives. The control has to say so instead of inventing a
  // trade-off.
  for (const appliance of WASH_AND_DISHWASHER) {
    const first = Math.round((Number(appliance.earliest.slice(0, 2)) * 60 + Number(appliance.earliest.slice(3))) / 15);
    let cheapSlot = first;
    let cleanSlot = first;
    for (let i = first; i < 96; i++) {
      if (day.prices[i] < day.prices[cheapSlot]) cheapSlot = i;
      if (day.carbon[i] < day.carbon[cleanSlot]) cleanSlot = i;
    }
    assert.equal(cheapSlot, cleanSlot, `${appliance.id} splits its objectives`);
    assert.equal(cheapSlot, first, `${appliance.id} does not start at the window's first hour`);
  }

  const trade = planTradeoff({ prices: day.prices, carbon: day.carbon, appliances: WASH_AND_DISHWASHER, t: 0 });
  assert.ok(trade.carbonPrice === 0);
  const top = planTradeoff({ prices: day.prices, carbon: day.carbon, appliances: WASH_AND_DISHWASHER, t: 1 });
  assert.ok(top.carbonPrice > 8, `the day's shadow price was ${top.carbonPrice}`);

  for (const other of [trade.cheapest, planTradeoff({ prices: day.prices, carbon: day.carbon, appliances: WASH_AND_DISHWASHER, t: 0.5 }).plan, top.cleanest]) {
    assert.deepEqual(
      other.placements.map((placement) => placement.startSlot),
      trade.cheapest.placements.map((placement) => placement.startSlot),
    );
    assert.ok(Math.abs(other.cost - trade.cheapest.cost) < 1e-12);
    assert.ok(Math.abs(other.carbonKg - trade.cheapest.carbonKg) < 1e-12);
  }
});

test('a year of following the money already follows most of the carbon', () => {
  const trade = planYearTradeoff({ answers: ANSWERS, prices, carbon, timeline });

  assert.ok(Math.abs(trade.carbonPrice - 3.9297) < 0.001, `the year's shadow price was ${trade.carbonPrice}`);

  // The evening's cycles emit 271,7 kg; the cheapest plan 203,7 kg; the cleanest
  // 197,4 kg. The slider buys the last 6,3 kg for 4,92 zł a year, which is 3% of
  // the 166,73 zł that moving the cycles at all is worth in money.
  assert.ok(Math.abs(trade.cheapest.naive.carbonKg - 271.7) < 0.1, `naive ${trade.cheapest.naive.carbonKg}`);
  assert.ok(Math.abs(trade.cheapest.planned.carbonKg - 203.7) < 0.1, `cheapest ${trade.cheapest.planned.carbonKg}`);
  assert.ok(Math.abs(trade.cleanest.planned.carbonKg - 197.4) < 0.1, `cleanest ${trade.cleanest.planned.carbonKg}`);
  assert.ok(Math.abs(trade.extraCost - 4.92) < 0.02, `extra cost ${trade.extraCost}`);
  assert.ok(Math.abs(trade.savedKg - 6.33) < 0.02, `saved ${trade.savedKg}`);

  // Both arms are the same energy under the same constraints: the slider moves
  // cycles, it does not buy or drop any.
  assert.ok(Math.abs(trade.cleanest.planned.kwh - trade.cheapest.planned.kwh) < 1e-9);
  for (const plan of [trade.cheapest, trade.cleanest]) {
    assert.equal(plan.planned.capacityViolations, 0);
    assert.equal(plan.planned.deadlineViolations, 0);
    assert.equal(plan.infeasibleDays, 0);
  }

  // The claim the card makes in one sentence: moving the cycles is worth 167 zł
  // and 68 kg, and the last 9% of those grams costs 4,92 zł.
  const captured = (trade.cheapest.naive.carbonKg - trade.cheapest.planned.carbonKg) /
    (trade.cheapest.naive.carbonKg - trade.cleanest.planned.carbonKg);
  assert.ok(captured > 0.9, `the money-first plan captured ${(captured * 100).toFixed(1)}% of the carbon`);
});

test('the year moves monotonically as the slider does', () => {
  // A linear blend has this property for one exact solve; the year is 365 of
  // them, so the test is what makes the claim safe rather than assumed.
  const top = carbonShadowPrice(1, { prices: prices.values, carbon: carbon.values });
  let previousCost = -Infinity;
  let previousCarbon = Infinity;

  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const plan = planYearFor({ answers: ANSWERS, prices, timeline, carbon, carbonPrice: t * top });
    assert.ok(plan.planned.cost >= previousCost - 1e-9, `t=${t}: ${plan.planned.cost} < ${previousCost}`);
    assert.ok(plan.planned.carbonKg <= previousCarbon + 1e-9, `t=${t}: ${plan.planned.carbonKg} > ${previousCarbon}`);
    previousCost = plan.planned.cost;
    previousCarbon = plan.planned.carbonKg;
  }
});

test('the days where the cheapest quarter-hour is not the cleanest, named', () => {
  // At quarter-hour resolution the two objectives part on 344 of the year's 365
  // days — 2025-01-01 is cheapest at 10:00 (−282 zł/MWh, 589 g) and cleanest at
  // 19:30 (50 zł/MWh, 449 g) — and the year's plan still barely moves between
  // them. Both are true: a cycle needs two hours, and the hours a cycle can take
  // are mostly cheap and clean together. The slider's job is to show this, not
  // to sell a bigger trade-off than the data has.
  const days = Math.round(prices.values.length / 96);
  let split = 0;
  const named = [];
  for (let d = 0; d < days; d++) {
    const from = d * 96;
    const to = Math.min(from + 96, prices.values.length);
    let cheap = from;
    let clean = from;
    for (let i = from; i < to; i++) {
      if (prices.values[i] < prices.values[cheap]) cheap = i;
      if (carbon.values[i] < carbon.values[clean]) clean = i;
    }
    if (cheap === clean) continue;
    split++;
    if (named.length === 0) named.push({ cheap, clean });
  }

  assert.equal(split, 344);
  assert.equal(days, 365);

  const { cheap, clean } = named[0];
  assert.equal(localDateKey(instantOfSlot(prices, cheap)), '2025-01-01');
  assert.equal(localClock(instantOfSlot(prices, cheap)), '10:00');
  assert.equal(prices.values[cheap], -282.14);
  assert.equal(localClock(instantOfSlot(prices, clean)), '19:30');
  assert.equal(carbon.values[clean], 449.14);
});

test('the slider says the same thing at every position, in one sentence', () => {
  // A day built to have a trade-off: the cheap quarter-hour is the dirty one.
  // The bundled day does not have one, so this is where the moved-plan copy is
  // exercised at all.
  const trade = (t) =>
    planTradeoff({
      prices: [800, 100, 900, 950, 900, 900, 900, 900],
      carbon: [400, 900, 100, 150, 200, 200, 200, 200],
      appliances: [{ id: 'x', name: 'X', kwh: 0.5, peakKw: 2, peakMinutes: 15, minutes: 15, earliest: '00:00', latest: '01:45' }],
      t,
    });

  // Money only: the sentence explains the control and its far end.
  const rest = describeTradeoff(trade(0));
  assert.match(rest, /^Suwak wycenia kilogram CO₂ od 0 do 1,06 zł: tyle na końcu suwaka wynosi rozpiętość cen podzielona przez rozpiętość emisji na wykresie\./);
  assert.match(rest, /Przy 0 zł plan idzie wyłącznie za rachunkiem\.$/);

  // Halfway: the cleaner plan exists, costs 0,40 zł more and emits 0,4 kg less,
  // and the shadow price is still too low to choose it.
  const half = describeTradeoff(trade(0.5));
  assert.match(half, /^Najczystszy plan tej doby kosztowałby 0,40\u00a0zł więcej i wyemitowałby 0,4 kg mniej/);
  assert.match(half, /przy 0,53 zł za kilogram to jeszcze za mało, żeby go wybrać\.$/);

  // At the far end the plan moves, and the sentence says where.
  const top = describeTradeoff(trade(1));
  assert.match(top, /^Przy 1,06 zł za kilogram CO₂ plan się zmienia: x o 00:30 zamiast 00:15\./);
  assert.match(top, /To 0,40\u00a0zł więcej i 0,4 kg mniej niż plan najtańszy\.$/);
});

test('on the bundled day the sentence says there is nothing to sell', () => {
  const trade = planTradeoff({ prices: day.prices, carbon: day.carbon, appliances: WASH_AND_DISHWASHER, t: 1 });
  assert.equal(
    describeTradeoff(trade),
    'Przy 8,83 zł za kilogram CO₂ plan się nie zmienia: najtańsza godzina w oknie jest też najczystszą (06:00). W tej dobie nie ma czego sprzedać.',
  );
});

test('the far end is where the next gram stops being worth its price', () => {
  // The top is a shadow price, not a lexicographic switch, so it does not sit on
  // the mathematical floor: ten times further buys 0,8 kg a year for 7,4 zł, and
  // a hundred times buys 0,02 kg more. The slider stops at the point where the
  // trade is no longer one a household would make, and the test says so rather
  // than pretending the end is the minimum.
  const top = carbonShadowPrice(1, { prices: prices.values, carbon: carbon.values });
  const at = (price) => planYearFor({ answers: ANSWERS, prices, timeline, carbon, carbonPrice: price });
  const edge = at(top);
  const far = at(top * 10);
  const farther = at(top * 100);

  assert.ok(far.planned.carbonKg < edge.planned.carbonKg, 'a higher price should not emit more');
  assert.ok(edge.planned.carbonKg - far.planned.carbonKg < 1, `t=1 is ${edge.planned.carbonKg - far.planned.carbonKg} kg above the floor`);
  assert.ok(far.planned.carbonKg - farther.planned.carbonKg < 0.05, 'ten times further should buy almost nothing');
  assert.ok(far.planned.cost - edge.planned.cost > 5, 'and it should cost real money');

  // On the day card the far end is the floor outright: the bundled day has one
  // plan at every shadow price, which is the whole point of the finding.
  const dayTop = carbonShadowPrice(1, { prices: day.prices, carbon: day.carbon });
  const dayAt = (price) => planDay(day.prices, WASH_AND_DISHWASHER, { carbon: day.carbon, carbonPrice: price });
  assert.ok(Math.abs(dayAt(dayTop).carbonKg - dayAt(dayTop * 100).carbonKg) < 1e-9);
});
