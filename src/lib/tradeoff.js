/**
 * The złoty/CO₂ slider: one shadow price, two plans.
 *
 * The product's headline claim is money, and the carbon figure is a second
 * objective that a household may want to weigh. The scheduler takes both
 * (`src/lib/schedule.js`): it minimises `price + carbonPrice × intensity`, so a
 * slider only has to supply one number — what a kilogram of CO₂ is worth in
 * złoty — and the search answers with the cheapest plan at that price.
 *
 * **What the slider's far end means.** The price is worth at most `priceSpread`
 * and the intensity at most `carbonSpread`, so a kilogram worth
 * `priceSpread / carbonSpread` makes the whole carbon range as heavy as the whole
 * price range. That is the top of the slider: past it, price is a tie-break.
 * Normalising this way means the control needs no invented policy number (the EU
 * ETS price would be one, but a household's decision is not a permit purchase),
 * and the two ends are two sentences: at zero the plan follows złoty alone, at
 * one it follows grams and lets the price break ties.
 *
 * **What the bundled data says, and why the slider is still worth shipping.**
 * Over 2025 the cheapest plan is already within 3% of the cleanest: the cheap
 * hours are the solar and windy ones, which is the r = 0.67 correlation between
 * price and intensity, so the slider usually changes nothing. That is the honest
 * result — the money signal already carries most of the carbon signal — and the
 * tool shows it instead of claiming a trade-off the year does not have. Where
 * the two do part (294 days move at all, a handful by more than a few grams),
 * this module is what names them; `test/tradeoff.test.js` pins both the
 * agreement and the days that break it.
 */

import { carbon, money, num } from './format.js';
import { planYearFor } from './plan-year.js';
import { slotLabel } from './prices.js';
import { planDay } from './schedule.js';

/**
 * How much a kilogram of CO₂ is worth at position `t` of the slider, in zł/kg.
 *
 * `t` runs from 0 (money only) to 1 (the whole carbon range weighs as much as
 * the whole price range). The series passed in decide what "the range" is, so
 * the day card and the year card can each ask about the data in front of them.
 *
 * @param {number} t
 * @param {{prices: number[], carbon: number[]}} series
 * @returns {number} zł per kg CO2eq
 */
export function carbonShadowPrice(t, { prices, carbon }) {
  if (!(t >= 0 && t <= 1)) throw new Error(`the slider runs from 0 to 1, not ${t}`);
  if (prices.length === 0 || carbon.length !== prices.length) {
    throw new Error(`${carbon.length} carbon values for ${prices.length} prices`);
  }

  let priceMin = Infinity;
  let priceMax = -Infinity;
  let carbonMin = Infinity;
  let carbonMax = -Infinity;
  for (let i = 0; i < prices.length; i++) {
    if (prices[i] < priceMin) priceMin = prices[i];
    if (prices[i] > priceMax) priceMax = prices[i];
    if (carbon[i] < carbonMin) carbonMin = carbon[i];
    if (carbon[i] > carbonMax) carbonMax = carbon[i];
  }

  const carbonSpread = carbonMax - carbonMin;
  // A flat grid has no carbon to trade, so any shadow price buys the same plan.
  if (!(carbonSpread > 0)) return 0;
  return (t * (priceMax - priceMin)) / carbonSpread;
}

/**
 * The day's plan at slider position `t`, with both ends of the slider priced so
 * the card can say what the control would change even when it changes nothing.
 *
 * @param {object} input
 * @param {number[]} input.prices
 * @param {number[]} input.carbon
 * @param {import('./schedule.js').Appliance[]} input.appliances
 * @param {number} [input.fuseKw]
 * @param {number[]|null} [input.baseline]
 * @param {number} [input.t]
 * @param {import('./dayclock.js').DayClock|null} [input.clock] the day's own wall clock
 * @returns {{
 *   t: number,
 *   top: number,
 *   carbonPrice: number,
 *   plan: ReturnType<typeof planDay>,
 *   cheapest: ReturnType<typeof planDay>,
 *   cleanest: ReturnType<typeof planDay>,
 * }}
 */
export function planTradeoff({ prices, carbon, appliances, fuseKw = Infinity, baseline = null, t = 0, clock = null }) {
  const top = carbonShadowPrice(1, { prices, carbon });
  const carbonPrice = t * top;
  const planAt = (price) =>
    planDay(prices, appliances, { fuseKw, baseline, carbon, carbonPrice: price, clock });

  const cheapest = planAt(0);
  const cleanest = top === 0 ? cheapest : planAt(top);
  const plan = t === 0 ? cheapest : t === 1 ? cleanest : planAt(carbonPrice);

  return { t, top, carbonPrice, plan, cheapest, cleanest };
}

/**
 * One Polish sentence under the slider: what the control is worth at this
 * position, with the day's own numbers. Three cases, because the honest answer
 * differs: nothing to trade, a plan that would move but is not worth it yet, and
 * a plan that moved.
 *
 * The copy lives here rather than in the page so that the same sentence can be
 * printed by a test with a day that has a trade-off — the bundled day does not,
 * which is itself the finding. `label` is the day's own clock, because a slot
 * index is a time only on a day that has 96 of them.
 *
 * @param {ReturnType<typeof planTradeoff>} trade
 * @param {(slot: number) => string} [label]
 * @returns {string}
 */
export function describeTradeoff(trade, label = slotLabel) {
  const at = num(Math.round(trade.carbonPrice * 100) / 100);
  const same = (a, b) => a.placements.every((placement, index) => placement.startSlot === b.placements[index].startSlot);

  if (trade.t === 0) {
    return `Suwak wycenia kilogram CO₂ od 0 do ${num(Math.round(trade.top * 100) / 100)} zł: tyle na końcu suwaka wynosi rozpiętość cen podzielona przez rozpiętość emisji na wykresie. Przy 0 zł plan idzie wyłącznie za rachunkiem.`;
  }
  if (same(trade.cheapest, trade.cleanest)) {
    const first = trade.cheapest.placements[0];
    const hour = first === undefined ? '' : ` (${label(first.startSlot)})`;
    return `Przy ${at} zł za kilogram CO₂ plan się nie zmienia: najtańsza godzina w oknie jest też najczystszą${hour}. W tej dobie nie ma czego sprzedać.`;
  }
  if (same(trade.plan, trade.cheapest)) {
    return `Najczystszy plan tej doby kosztowałby ${money(trade.cleanest.cost - trade.cheapest.cost)} więcej i wyemitowałby ${carbon(
      trade.cheapest.carbonKg - trade.cleanest.carbonKg,
    )} mniej; przy ${at} zł za kilogram to jeszcze za mało, żeby go wybrać.`;
  }

  const changes = [];
  trade.plan.placements.forEach((placement, index) => {
    const before = trade.cheapest.placements[index];
    if (placement.startSlot !== before.startSlot) {
      changes.push(`${placement.name.toLowerCase()} o ${label(placement.startSlot)} zamiast ${label(before.startSlot)}`);
    }
  });
  const extra = trade.plan.cost - trade.cheapest.cost;
  const saved = trade.cheapest.carbonKg - trade.plan.carbonKg;
  // A roof makes sunny quarter-hours free, so two placements can tie on both
  // money and grams and the search still moves for the tie-break: the plan
  // changed, the day did not.
  if (Math.abs(extra) < 0.005 && Math.abs(saved) < 0.05) {
    return `Przy ${at} zł za kilogram CO₂ plan się zmienia: ${changes.join(', ')} — ale kosztuje tyle samo i emituje tyle samo co najtańszy. W tej dobie nie ma czego sprzedać.`;
  }
  return `Przy ${at} zł za kilogram CO₂ plan się zmienia: ${changes.join(', ')}. To ${money(extra)} więcej i ${carbon(
    saved,
  )} mniej niż plan najtańszy.`;
}

/**
 * The same slider over a whole year: two year plans, one that follows the money
 * and one that follows the grams, and what the difference is worth.
 *
 * The money here is the energy at the exchange price, the same basis the day
 * card quotes, because the point of the pair is the timing and not the invoice;
 * the page bills both arms under the household's tariff when it needs a bill.
 *
 * @param {object} input
 * @param {Partial<import('./profile.js').Answers>} input.answers
 * @param {{startUtc: number, values: number[]}} input.prices
 * @param {{startUtc: number, values: number[]}} input.carbon
 * @param {{startUtc: number, stepMinutes: number, slots?: number}} input.timeline
 * @param {number} [input.fuseKw]
 * @param {number[]|null} [input.objective] PLN/MWh per slot the money arm minimises,
 *   which is the tariff's marginal price when the plan is described on one
 * @param {number[]|null} [input.background] kWh per slot the plan cannot move, default the model's
 * @param {number[]|null} [input.surplus] kWh per slot the roof produces beyond the
 *   background's own draw, default the background profile's own
 * @param {{id: string, cycles: number, kwh: number}[]|null} [input.loads] the
 *   cycles to place, default `flexibleLoads(answers)`; a metered household's
 *   counts come from `backgroundYear`
 * @returns {{
 *   carbonPrice: number,
 *   cheapest: import('./plan-year.js').PlanYear,
 *   cleanest: import('./plan-year.js').PlanYear,
 *   extraCost: number,
 *   savedKg: number,
 *   cyclesMoved: number,
 * }}
 */
export function planYearTradeoff({
  answers,
  prices,
  carbon,
  timeline,
  fuseKw = null,
  objective = null,
  background = null,
  naiveTimes = null,
  surplus = null,
  loads = null,
}) {
  const carbonPrice = carbonShadowPrice(1, { prices: prices.values, carbon: carbon.values });
  const cheapest = planYearFor({ answers, prices, carbon, timeline, fuseKw, objective, background, naiveTimes, surplus, loads, carbonPrice: 0 });
  const cleanest =
    carbonPrice === 0
      ? cheapest
      : planYearFor({ answers, prices, carbon, timeline, fuseKw, objective, background, naiveTimes, surplus, loads, carbonPrice });

  // A cycle counts as moved when it starts in a different slot on its day.
  let cyclesMoved = 0;
  const byDay = new Map();
  for (const placement of cheapest.planned.placements) byDay.set(`${placement.day}:${placement.id}`, placement.startSlot);
  for (const placement of cleanest.planned.placements) {
    if (byDay.get(`${placement.day}:${placement.id}`) !== placement.startSlot) cyclesMoved++;
  }

  return {
    carbonPrice,
    cheapest,
    cleanest,
    extraCost: cleanest.planned.cost - cheapest.planned.cost,
    savedKg: cheapest.planned.carbonKg - cleanest.planned.carbonKg,
    cyclesMoved,
  };
}
