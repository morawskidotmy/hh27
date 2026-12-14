import { CURRENT_GROUPS, auditFor, fairnessCopy, fairnessFor } from './lib/audit.js';
import { calendarAt, calendarFor } from './lib/calendar.js';
import { parseCarbonCsv } from './lib/carbon.js';
import { COMPASS_CLASSES, classCounts, parseCompassCsv } from './lib/compass.js';
import { dayClock } from './lib/dayclock.js';
import { dayTariffFor } from './lib/daytariff.js';
import { describeRow, explainDayPlan } from './lib/explain.js';
import { backtest, dailyLoads, dayTypeOf, describeBacktest, describeForecast, forecastForDate } from './lib/forecast.js';
import { carbon, kwh, money, num, zlPerMwh, zlPerMwhValue } from './lib/format.js';
import { parseLoadCsv } from './lib/load.js';
import { FULL_YEAR_DAYS, MeterError, parseMeterCsv } from './lib/meter.js';
import { afterPlanFor, backgroundYear, describePlanYear, planYearForOptions } from './lib/plan-year.js';
import { backtest as priceBacktest, fitPriceModel, forecastPriceDay } from './lib/priceforecast.js';
import { DEFAULT_ANSWERS, QUESTIONS, describeHousehold, profileYear, pvProductionFor } from './lib/profile.js';
import { SLOT_HOURS, priceStats } from './lib/prices.js';
import { dayRoofFor, describeRoofDay, modelSurplusDay, withRoofBill } from './lib/roofday.js';
import { scaleFor } from './lib/scale.js';
import { APPLIANCES, NAIVE_TIMES, connectionKw, planDay as solveDayPlan, planFixed } from './lib/schedule.js';
import { parsePriceCsv } from './lib/series.js';
import { resolveTariffs, tariffName } from './lib/tariff.js';
import {
  DayError,
  HISTORY_DAYS,
  compassUrl,
  describeDay,
  historyUrl,
  readPriceHistory,
  readPublishedCompass,
  readPublishedDay,
  shortDate,
  slotsInDay,
  tomorrowKey,
  tomorrowUrl,
} from './lib/tomorrow.js';
import { carbonShadowPrice, describeTradeoff, planTradeoff, planYearTradeoff } from './lib/tradeoff.js';
import { localDateKey, utcFromLocal } from './lib/warsaw.js';

/**
 * The one page: the questionnaire and the year report, then the plan for a real
 * day, then the same plan multiplied across the country.
 *
 * Two costs shape this file. The profile is 35 040 quarter-hours and the audit
 * prices it under three tariffs, so everything runs on the cached calendar in
 * `src/lib/calendar.js` and takes about 150 ms. The fairness panel prices eight
 * more households, which is another third of a second, the year plan walks 365
 * days, and the scale view needs the 316 kB national load year, so all three are
 * computed or fetched after the report has painted.
 */

const NAIVE_COLOR = '#f87171';

/** The counts the scale view offers: a village, a town, a city. */
const SCALE_COUNTS = [1_000, 10_000, 100_000];

/** One colour per appliance, so overlapping windows stay distinguishable. */
const APPLIANCE_COLORS = { washing: '#34d399', dishwasher: '#22d3ee', ev: '#a78bfa' };

const applianceColor = (id) => APPLIANCE_COLORS[id] ?? '#34d399';

/**
 * Polish names the forecast's sentence needs: the day the plan shows, in the
 * accusative ("na niedzielę 13 grudnia"), because it is a date, not a weekday.
 */
const WEEKDAY_NAMES = ['niedzielę', 'poniedziałek', 'wtorek', 'środę', 'czwartek', 'piątek', 'sobotę'];
const MONTH_NAMES = [
  'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
  'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia',
];

const state = {
  data: null,
  terms: null,
  carbon: null,
  priceYear: null,
  /** PSE's Energetyczny Kompas, the zone schedule of G14dynamic. */
  compass: null,
  load: null,
  timeline: profileYear(),
  answers: { ...DEFAULT_ANSWERS, appliances: [...DEFAULT_ANSWERS.appliances] },
  operatorId: 'tauron',
  currentGroup: 'G11',
  phases: 'singlePhase',
  scaleHouseholds: 100_000,
  audit: null,
  fairness: null,
  fairnessKey: null,
  planYear: null,
  planYearKey: null,
  /** Where the złoty/CO₂ slider stands: 0 is money only, 1 is carbon first. */
  carbonT: 0,
  /** The day on the card: {kind, date, startUtc, prices, carbon}. */
  day: null,
  /**
   * The clock of the day on the card (`src/lib/dayclock.js`): its own hour
   * labels and the slot of every wall-clock time. Built with the day, because a
   * published day is 92 or 100 quarter-hours when the clocks change and a slot
   * index is not a time then.
   */
  clock: null,
  /** The bundled day, the only one that carries both of its curves. */
  sample: null,
  /** Tomorrow's published price curve, or its forecast before PSE answers. */
  live: null,
  /** Why the card shows what it shows: the `describeDay` reason. */
  liveState: 'pending',
  /**
   * The day's price as the tariff the year plan leaves cheapest charges it, cached
   * by day and offer: an answer change moves the offer, and the slider re-plans
   * without touching either.
   */
  objective: null,
  /** The day's priced series as `renderDayHeader` last computed it. */
  dayPrices: null,
  /** The offer the day card last planned on: the year plan can move it. */
  dayOfferId: null,
  /** 'auto' until the reader picks a day by hand. */
  dayChoice: 'auto',
  prices: [],
  stats: null,
  selected: new Set(['washing', 'dishwasher']),
  /** The household's own meter export, once one is read; null means the model. */
  meter: null,
  /** The background forecast the plan's fuse is checked against, cached by answers. */
  background: null,
  /** The same forecast method on the real national load year, once it has loaded. */
  loadForecast: null,
  /** The bundled price year cut into local days, for the price forecast's backtest. */
  priceDays: null,
  /** The error the forecast day's sentence prints: its window and its share. */
  priceForecastError: null,
};

let fairnessTimer = null;
let planYearTimer = null;
let forecastTimer = null;

const el = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

async function boot() {
  const [tariffs, carbonText, pricesText, compassText, day] = await Promise.all([
    fetch('./src/data/tariffs.json').then((response) => response.json()),
    fetch('./src/data/carbon-2025.csv').then((response) => response.text()),
    fetch('./src/data/prices-2025.csv').then((response) => response.text()),
    fetch('./src/data/compass-2025.csv').then((response) => response.text()),
    fetch('./src/data/day-2026-12-13.json').then((response) => response.json()),
  ]);

  if (!Array.isArray(day.carbon) || day.carbon.length !== day.prices.length) {
    throw new Error(`doba ${day.meta.day} nie ma emisji dla każdego kwadransa ceny`);
  }

  state.data = tariffs;
  state.terms = resolveTariffs(tariffs).terms;
  state.carbon = parseCarbonCsv(carbonText);
  state.priceYear = parsePriceCsv(pricesText);
  state.compass = parseCompassCsv(compassText);
  // The bundled day is the fallback and the only day with both curves: its
  // price was published by PSE, and its emission is the mix that actually ran.
  if (!Array.isArray(day.compass) || day.compass.length !== day.prices.length) {
    throw new Error(`doba ${day.meta.day} nie ma klasy kompasu dla każdego kwadransa ceny`);
  }
  state.sample = {
    kind: 'sample',
    date: day.meta.day,
    startUtc: day.meta.startUtc,
    prices: day.prices,
    carbon: day.carbon,
    // The day's own Energetyczny Kompas, so the offline sample day prices the
    // compass tariff the year plan leaves cheapest without a request.
    compass: day.compass,
  };
  state.day = state.sample;
  state.clock = dayClock(state.sample.startUtc, state.sample.prices.length);
  state.prices = day.prices;
  state.stats = priceStats(day.prices);
  state.operatorId = Object.keys(tariffs.operators)[0] ?? 'tauron';

  renderQuestionnaire();
  renderBasis();
  renderMeter();
  initDayControls();
  renderDay();
  renderScaleControls();
  update();

  // The scale card is the last thing on the page and the national load year is
  // 316 kB, so it is fetched after the report has painted rather than held in
  // front of the first number.
  setTimeout(loadNationalLoad, 200);

  // Tomorrow's published curve is one request to PSE, made after the first
  // paint: the card is complete without it, and it has to stay complete when
  // the page is opened offline.
  setTimeout(refreshTomorrow, 300);

  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderChart(state.lastNaive, state.lastPlanned, activeAppliances()), 120);
  });
}

/* ------------------------------------------------------------------ answers */

function renderQuestionnaire() {
  el('answers').innerHTML = QUESTIONS.map((question) => {
    const current = state.answers[question.id];
    const inputs = question.options
      .map((option) => {
        const checked =
          question.kind === 'multi'
            ? Array.isArray(current) && current.includes(option.value)
            : current === option.value;
        const type = question.kind === 'multi' ? 'checkbox' : 'radio';
        return `<label class="chip">
          <input type="${type}" name="${question.id}" value="${option.value}" ${checked ? 'checked' : ''} />
          <span>${option.label}</span>
        </label>`;
      })
      .join('');

    return `<fieldset class="question">
      <legend>${question.label}</legend>
      <div class="options">${inputs}</div>
      ${question.help ? `<p class="help">${question.help}</p>` : ''}
    </fieldset>`;
  }).join('');

  el('answers').addEventListener('change', () => {
    state.answers = readAnswers();
    update();
  });
}

function readAnswers() {
  const form = el('answers');
  /** @type {Record<string, unknown>} */
  const answers = {};

  for (const question of QUESTIONS) {
    if (question.kind === 'multi') {
      answers[question.id] = [...form.querySelectorAll(`input[name="${question.id}"]:checked`)].map(
        (input) => /** @type {HTMLInputElement} */ (input).value,
      );
      continue;
    }
    const checked = form.querySelector(`input[name="${question.id}"]:checked`);
    if (checked === null) continue;
    const value = /** @type {HTMLInputElement} */ (checked).value;
    answers[question.id] = question.id === 'people' || question.id === 'pvKwp' ? Number(value) : value;
  }

  return { ...state.answers, ...answers };
}

function renderBasis() {
  const operators = Object.entries(state.data.operators);
  el('operator').innerHTML = operators
    .map(([id, operator]) => `<option value="${id}">${operator.name}</option>`)
    .join('');
  /** @type {HTMLSelectElement} */ (el('operator')).value = state.operatorId;
  renderGroupOptions();

  el('operator').addEventListener('change', (event) => {
    state.operatorId = /** @type {HTMLSelectElement} */ (event.target).value;
    renderGroupOptions();
    update();
  });

  el('current-group').addEventListener('change', (event) => {
    state.currentGroup = /** @type {HTMLSelectElement} */ (event.target).value;
    update();
  });

  el('phases').addEventListener('change', (event) => {
    state.phases = /** @type {HTMLSelectElement} */ (event.target).value;
    update();
  });
}

function renderGroupOptions() {
  const groups = groupsOf(state.operatorId);
  if (!groups.includes(state.currentGroup)) state.currentGroup = groups[0];

  el('current-group').innerHTML = groups.map((group) => `<option value="${group}">${group}</option>`).join('');
  /** @type {HTMLSelectElement} */ (el('current-group')).value = state.currentGroup;
}

/**
 * The groups the seller on this operator actually offers. The seller is the one
 * a household has a contract with, and it is the one that names the operator.
 *
 * @param {string} operatorId
 * @returns {string[]}
 */
function groupsOf(operatorId) {
  const offered = new Set();
  for (const seller of Object.values(state.data.sellers)) {
    if (seller.operator !== operatorId) continue;
    for (const group of Object.keys(seller.groups)) offered.add(group);
  }
  return CURRENT_GROUPS.filter((group) => offered.has(group));
}

/* ----------------------------------------------------------- meter import */

/**
 * The household's own export, if it has one.
 *
 * A meter beats the questionnaire: the file is the electricity the house really
 * imported, hour by hour, and every bill on the page is then priced off it. The
 * file is read in the browser and never leaves it, which is why the summary line
 * under the picker repeats what was understood — the step, the unit, the days —
 * so a wrong reading is visible before a złoty figure is believed.
 *
 * A file we cannot read is a Polish sentence in the same place, not a stack
 * trace, and the report keeps the model it had.
 */
function renderMeter() {
  const status = el('meter-status');
  const reset = /** @type {HTMLButtonElement} */ (el('meter-reset'));

  const show = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  };

  /** Read one export, from a file or from the bundled sample, the same way. */
  const apply = (text, origin) => {
    try {
      state.meter = parseMeterCsv(text);
      reset.hidden = false;
      show(`${summaryOf(state.meter)}${origin === '' ? '' : ` ${origin}`}`);
    } catch (error) {
      state.meter = null;
      reset.hidden = true;
      show(
        error instanceof MeterError
          ? error.message
          : `Nie udało się wczytać pliku: ${error instanceof Error ? error.message : String(error)}.`,
        true,
      );
    }
    update();
  };

  el('meter-file').addEventListener('change', async (event) => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    const file = input.files?.[0];
    if (file === undefined) return;

    show('Czytam plik…');
    try {
      apply(await file.text(), '');
    } finally {
      // Allow the same file to be picked again after it was fixed on disk.
      input.value = '';
    }
  });

  el('meter-sample').addEventListener('click', async () => {
    show('Wczytuję przykładowy plik…');
    try {
      const text = await fetch('./src/data/meter-sample.csv').then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      });
      apply(text, 'To plik przykładowy, wygenerowany na potrzeby demonstracji.');
    } catch (error) {
      show(`Nie udało się wczytać przykładowego pliku: ${error instanceof Error ? error.message : String(error)}.`, true);
    }
  });

  reset.addEventListener('click', () => {
    state.meter = null;
    reset.hidden = true;
    show('');
    update();
  });

  renderProfileNote();
}

/**
 * What the reader needs to know about the file it just loaded: how much of a
 * year it measured, at what step, in what unit, and whether the rest of the year
 * was filled from the model.
 *
 * @param {import('./lib/meter.js').MeterFile} meter
 * @returns {string}
 */
function summaryOf(meter) {
  const unit = { kWh: 'kWh', kW: 'moc w kW', Wh: 'Wh', reading: 'narastający odczyt' }[meter.unit];
  const days = `${meter.coverage} ${meter.coverage === 1 ? 'dzień' : 'dni'}`;
  return (
    `Wczytano ${num(meter.rows)} pomiarów co ${meter.stepMinutes} min (${unit}): ${days}, ` +
    `${meter.firstDate} – ${meter.lastDate}, ${kwh(meter.totalKwh)} zmierzone. ` +
    (meter.coverage >= FULL_YEAR_DAYS
      ? 'Profil pokrywa cały rok.'
      : 'Pozostałe miesiące uzupełnione sezonem z modelu.')
  );
}

/**
 * The line under the questions that says where the year comes from: the model,
 * or the household's own meter. It is the label the rest of the page relies on,
 * so it is written from the profile the audit actually used.
 */
function renderProfileNote() {
  const note = el('profile-note');
  const measured = state.audit?.profile.measured;

  if (measured === undefined) {
    note.textContent = 'Zużycie liczymy modelem z Twoich odpowiedzi.';
    note.classList.remove('is-measured');
    return;
  }

  note.textContent =
    `Rachunek liczony na Twoim liczniku: ${measured.coverage} dni, ` +
    `${kwh(state.audit.annualKwh)} z sieci w roku` +
    (measured.calibrated ? ' (pozostałe miesiące z modelu)' : '') +
    '.';
  note.classList.add('is-measured');
}

/* ------------------------------------------------------------------- report */

function update() {
  const audit = auditFor({
    answers: state.answers,
    data: state.data,
    carbon: state.carbon,
    priceYear: state.priceYear,
    compass: state.compass,
    operatorId: state.operatorId,
    currentGroup: state.currentGroup,
    phases: state.phases,
    timeline: state.timeline,
    meter: state.meter,
  });

  state.audit = audit;
  // The recommended tariff is what the day card plans on, and the answers just
  // changed it: drop the cached day price and repaint the curve, its stats and
  // the plan. The slider keeps its position, because this is not a new day.
  state.objective = null;
  renderReport(audit);
  renderProfileNote();
  el('report-card').setAttribute('aria-busy', 'false');
  refreshFairness();
  refreshPlanYear();
  renderDayHeader();
  renderPlan();
  renderForecast();
}

function renderReport(audit) {
  el('verdict-label').textContent = audit.verdict.label;
  el('headline').textContent = audit.verdict.amount;
  el('headline').classList.toggle('saving', audit.verdict.saving);
  el('subline').textContent = audit.verdict.caption;
  el('headline-pv').textContent = audit.pvNote;
  el('headline-pv').hidden = audit.pvNote === '';
  // The pill carries the one assumption that changes what the figure means. The
  // provenance of the year — which tariffs, which profile — belongs with the
  // table it describes rather than in the first thing a visitor reads.
  el('assumption').textContent = 'przy niezmienionym zużyciu';
  const provenance =
    `taryfy ${state.data.validFrom.slice(0, 4)} · profil na roku ` +
    `${localDateKey(state.timeline.startUtc).slice(0, 4)}` +
    (audit.profile.measured === undefined ? ' z modelu' : ' z licznika');
  el('household').textContent = describeHousehold(state.answers);
  renderLiveResult(audit);

  const pv =
    audit.profile.pvUsedKwh > 0
      ? `, ${num(Math.round(audit.profile.pvUsedKwh))} kWh z paneli zużyte na miejscu`
      : '';
  // Two bills and the two facts behind them: how much electricity it is, and
  // what it emits. The difference is the verdict above, so it is not a card.
  // When the household is already on the cheapest offer the second card would
  // print the same bill twice, so it names the next offer instead.
  const second = audit.saving > 0.01 ? audit.best : audit.rows[1] ?? audit.best;
  const secondLabel = audit.saving > 0.01 ? 'Najtaniej' : 'Następna';
  const secondNote =
    audit.saving > 0.01 ? 'brutto w roku' : `+${money(second.bill.gross - audit.current.bill.gross)} w roku`;
  el('report-stats').innerHTML = `
    <div class="stat">
      <span class="stat-label">Dziś: <span class="keep-case">${audit.currentGroup}</span></span>
      <strong>${money(audit.current.bill.gross)}</strong>
      <span class="stat-note">brutto w roku</span>
    </div>
    <div class="stat stat-accent">
      <span class="stat-label">${secondLabel}: <span class="keep-case">${tariffName(second.option)}</span></span>
      <strong>${money(second.bill.gross)}</strong>
      <span class="stat-note">${secondNote}</span>
    </div>
    <div class="stat">
      <span class="stat-label">Zużycie</span>
      <strong>${kwh(audit.annualKwh)}</strong>
      <span class="stat-note">${audit.profile.measured === undefined ? 'z sieci w roku' : 'z licznika w roku'}${pv}</span>
    </div>${
      audit.co2 === null
        ? ''
        : `
    <div class="stat">
      <span class="stat-label">CO₂ z sieci</span>
      <strong>${num(Math.round(audit.co2.kg))} kg</strong>
      <span class="stat-note">szacunek na rok</span>
    </div>`
    }
  `;

  el('tariff-rows').innerHTML = audit.rows
    .map((row) => {
      const badge = row.isCurrent
        ? ' <em class="badge">Twoja</em>'
        : row.isBest
          ? ' <em class="badge badge-best">najtaniej</em>'
          : '';
      const delta =
        row.delta === 0 ? '—' : row.delta < 0 ? `−${money(-row.delta)}` : `+${money(row.delta)}`;
      // A zone tariff shows where its kilowatt-hours landed. A dynamic contract
      // has no zones to show on the energy side, so it shows the price it would
      // have paid for them instead — unless it is billed on G14dynamic, whose
      // zones are the compass classes and are the interesting part.
      const split = Object.entries(row.bill.kwhByZone)
        .sort((a, b) => b[1] - a[1])
        .map(([zone, value]) => `${zone} ${Math.round((value / row.bill.kwh) * 100)}%`)
        .join(' · ');
      const detail =
        row.option.indexEnergy === undefined || row.option.zoneSource === 'compass'
          ? split
          : `indeks ${zlPerMwh((row.bill.indexCost / row.bill.kwh) * 1000)}`;

      return `<tr class="${row.isCurrent ? 'row-current' : ''}" role="row">
        <th scope="row" role="rowheader">${tariffName(row.option)}${badge}</th>
        <td class="col-number" role="cell"><span class="cell-label">rok</span>${money(row.bill.gross)}</td>
        <td class="col-number ${row.delta < 0 ? 'saving' : ''}" role="cell"><span class="cell-label">różnica</span>${delta}</td>
        <td class="col-zones" role="cell">${detail}</td>
      </tr>`;
    })
    .join('');

  el('tariff-caption').textContent =
    `Brutto w roku, przy niezmienionym zużyciu. Operator: ${audit.operatorName} · ${provenance}.`;

  el('elsewhere').textContent =
    audit.elsewhere.length === 0
      ? ''
      : `Inny operator: ${audit.elsewhere
          .map((entry) => `${entry.operatorName} ${tariffName(entry.option)} — ${money(entry.bill.gross)}`)
          .join('; ')}. Operatora nie wybierasz, więc to informacja, nie oferta.`;

  if (audit.co2 === null) {
    el('co2').hidden = true;
  } else {
    el('co2').hidden = false;
    // The kilograms are a card above; this block is the method behind them.
    el('co2-summary').textContent = 'Jak policzyłem CO₂';
    el('co2-body').innerHTML = `
      <p>${num(Math.round(audit.co2.gPerKwh))} g CO₂eq na każdą kWh pobraną z sieci, średnio w roku.</p>
      <p>${audit.co2.method}</p>
      <p>Wystarczająco dużo przesunięć zmienia sam sygnał, więc traktuj tę liczbę jako kierunek, nie jako rozliczenie.</p>
    `;
  }

  renderDynamic(audit);
}

/**
 * The number the answers move, pinned to the top of the form on a phone.
 *
 * Below 980 px the report sits above the questions, so an answer changed at the
 * bottom of the form would move a figure nobody can see. The strip is that
 * figure: the cheapest tariff and what the switch is worth, recomputed with the
 * report. On a wider screen the two sit side by side and the strip keeps only
 * its `aria-live` job, so a screen reader hears the new result where the eye
 * would have caught it.
 *
 * @param {ReturnType<typeof auditFor>} audit
 */
function renderLiveResult(audit) {
  const name = `<span class="keep-case">${tariffName(audit.best.option)}</span>`;
  el('live-result').innerHTML =
    audit.saving > 0
      ? `<strong class="saving">−${money(audit.saving)} w roku</strong><span>na ${name}</span>`
      : `<strong>${name}</strong><span>to najtańsza taryfa</span>`;
}

/**
 * The dynamic contract, one tap below the table: what it would cost, and the
 * facts that decide whether the number is believable — the household's own
 * average price against the year's, the resolution the contract settles at, and
 * the two network groups it can be sold with.
 *
 * The second group is the interesting one. G14dynamic replaces the clock with
 * PSE's Energetyczny Kompas, so the same cennik billed on it depends on when the
 * household uses electricity and not only on the exchange — which is why the
 * row is in the table and this block says where the household's own
 * kilowatt-hours landed.
 *
 * @param {ReturnType<typeof auditFor>} audit
 */
function renderDynamic(audit) {
  const dynamic = audit.dynamic;
  el('dynamic-details').hidden = dynamic === null;
  if (dynamic === null) return;

  const seller = Object.values(state.data.sellers).find((entry) => entry.operator === state.operatorId)?.dynamic;
  const g14 = audit.g14;
  const polish = (value, digits) => value.toFixed(digits).replace('.', ',');
  const delta = (value) => `${value >= 0 ? '+' : '−'}${money(Math.abs(value))}`;

  el('dynamic-summary').textContent =
    g14 === null
      ? `Cena dynamiczna: ${delta(dynamic.bill.gross - audit.current.bill.gross)} w roku przy Twoich nawykach`
      : `Cena dynamiczna: ${delta(dynamic.bill.gross - audit.current.bill.gross)} z siecią ${dynamic.option.networkGroup}, ` +
        `${delta(g14.bill.gross - audit.current.bill.gross)} z G14dynamic`;

  const negativeShare = dynamic.bill.kwh > 0 ? (dynamic.kwhAtNegativePrice / dynamic.bill.kwh) * 100 : 0;
  const resolution =
    Math.abs(dynamic.resolutionDiff) < 0.005
      ? '<p>Rozliczenie godzinowe i kwadransowe daje ten sam rachunek co do grosza, bo Twój profil jest godzinowy.</p>'
      : `<p>Rozliczenie godzinowe zamiast kwadransowego zmienia ten rachunek o ${money(Math.abs(dynamic.resolutionDiff))}, bo Twój profil zmienia się w ciągu godziny.</p>`;

  const published = seller?.publishedMarkupGrossPlnPerKwh ?? null;

  el('dynamic-body').innerHTML = `
    <p>
      Cena energii to notowanie <strong>${dynamic.indexLabel}</strong> plus dodatek sprzedawcy
      <strong>${polish(dynamic.markupPlnPerKwh * 100, 2)} gr/kWh netto</strong>${
        published === null ? '' : ` (z akcyzą i VAT-em cennik podaje go jako ${polish(published, 4)} zł/kWh brutto)`
      }.
      Opłaty sieciowe zostają na Twojej grupie — tu: ${dynamic.option.networkGroup} — albo przenoszą się na G14dynamic,
      która płaci za godzinę według Energetycznego kompasu PSE.
    </p>
    <p>
      Twoje kilowatogodziny kupiłbyś na giełdzie średnio za <strong>${zlPerMwh(dynamic.averageIndexPlnPerMwh)}</strong>,
      gdy cały rok 2025 kosztował średnio <strong>${zlPerMwh(dynamic.yearAveragePlnPerMwh)}</strong>. Ta różnica to Twój
      profil, nie taryfa: zużywasz prąd wieczorem, a wtedy jest najdrożej — i właśnie ją ma odrobić przesuwanie.
    </p>
    <p>
      ${num(Math.round(negativeShare * 10) / 10)}% Twoich kWh przypada na kwadranse z ujemną ceną giełdową; wtedy płacisz mniej niż dodatek
      sprzedawcy. Cennik ma cenę minimalną na średnią miesiąca, a w 2025 nie wiąże ona w żadnym miesiącu.
    </p>
    ${resolution}
    <p>Notowania to rok 2025 z PSE (RCE), nie TGE Fixing I: to ta sama giełda dnia następnego, ale inna publikowana seria, więc różnicy między nimi nie szacujemy.</p>
    ${g14 === null ? '' : compassParagraph(g14, audit)}
  `;
}

/**
 * The G14dynamic half of the dynamic block: the four rates, where the
 * household's own kilowatt-hours landed, and what the group costs it.
 *
 * @param {NonNullable<ReturnType<typeof auditFor>['g14']>} g14
 * @param {ReturnType<typeof auditFor>} audit
 * @returns {string}
 */
function compassParagraph(g14, audit) {
  const rates = state.data.operators[state.operatorId]?.groups?.G14dynamic?.distributionPlnPerKwh ?? null;
  const year = state.compass === null ? null : classCounts(state.compass).find((entry) => entry.id === 'S4');
  const split = g14.classes
    .map((entry) => `<strong>${entry.id}</strong> ${Math.round(entry.share * 100)}%`)
    .join(' · ');
  const rateLine =
    rates === null
      ? ''
      : `Stawki netto: ${COMPASS_CLASSES.map(
          (entry) => `${entry.id} ${entry.label} ${String(rates[entry.id]).replace('.', ',')} zł/kWh`,
        ).join(', ')}.`;
  const delta = g14.bill.gross - audit.current.bill.gross;
  const vat = 1 + state.terms.vat;
  const network = money(g14.bill.distribution * vat);
  const networkNow =
    audit.dynamic === null ? null : money(audit.dynamic.bill.distribution * vat);

  return `<p>
      <strong>Ta sama umowa z siecią G14dynamic:</strong> cztery stawki w miejsce godzin z zegara, a klasę każdej
      godziny publikuje PSE w Energetycznym kompasie dzień wcześniej i poprawia w ciągu doby — do rozliczenia idą
      strefy ustalone po zakończeniu doby. ${rateLine}
    </p>
    <p>
      Twoje kWh trafiły w: ${split}. Opłata sieciowa to więc <strong>${network}</strong> brutto${
        networkNow === null ? '' : ` zamiast ${networkNow}`
      },
      a cały rachunek <strong>${money(g14.bill.gross)}</strong> — o ${money(Math.abs(delta))}
      ${delta <= 0 ? 'mniej' : 'więcej'} niż na ${audit.currentGroup}.
    </p>
    <p>
      To jedyna taryfa, na której opłata sieciowa zależy od godziny włączenia pralki, więc plan jest na niej wart
      więcej niż na każdej innej. Warunki: licznik zdalnego odczytu i zgoda na to, że klasa S4 kosztuje
      ${rates === null ? '2,3756' : String(rates.S4).replace('.', ',')} zł/kWh netto — w kompasie 2025 takich kwadransów było
      ${year === null ? '12' : year.slots} (${year === null ? '3' : year.hours} h).
    </p>`;
}

function refreshFairness() {
  const key = `${state.operatorId}|${state.currentGroup}|${state.phases}`;
  // The panel prices other households, so the answers do not move it: when the
  // key is unchanged the markup on screen is already right, and re-writing it
  // would make the polite live region announce the same panel again on every
  // answer change.
  if (state.fairness !== null && state.fairnessKey === key) return;

  el('fairness-intro').textContent = 'Liczę panel innych gospodarstw…';
  el('fairness-rows').innerHTML = '';

  // After the report paints, so the first number is never held back by the
  // panel.
  clearTimeout(fairnessTimer);
  fairnessTimer = setTimeout(() => {
    state.fairness = fairnessFor({
      data: state.data,
      operatorId: state.operatorId,
      currentGroup: state.currentGroup,
      phases: state.phases,
      timeline: state.timeline,
      priceYear: state.priceYear,
      compass: state.compass,
    });
    state.fairnessKey = key;
    renderFairness();
  }, 30);
}

function renderFairness() {
  const fairness = state.fairness;
  el('fairness-intro').textContent =
    `${fairness.panelSize} typowych gospodarstw, przy niezmienionym zużyciu. ` +
    'Kto zapłaci więcej niż dziś, jest nazwany.';

  // One line per tariff: the name, how many of the panel it serves, and the
  // dearest household it hurts. The panel used to be six boxes of prose, about
  // 500 px on a phone, for five facts a reader compares down a column.
  el('fairness-rows').innerHTML = fairness.rows
    .map((row) => {
      const current = row.option.group === state.currentGroup;
      const copy = fairnessCopy(row, { panelSize: fairness.panelSize, current });

      return `<li class="fairness-row${current ? ' is-current' : ''}">
        <span class="fairness-name">${copy.name}</span>
        <span class="fairness-count">${copy.count}</span>
        ${copy.hurt === null ? '' : `<span class="fairness-hurt">${copy.hurt}</span>`}
      </li>`;
    })
    .join('');
}

/* ---------------------------------------------------------------- day plan */

/**
 * The card's copy for the day it is showing: which side of it is published, which
 * is a forecast, and why it is not tomorrow's curve when it is not.
 *
 * The reason is `liveState`, unless the reader switched back to the sample day by
 * hand — that is a choice, not a failure, and must not be described as one.
 */
function dayCopy() {
  if (state.day.kind === 'sample') {
    const reason = state.live !== null ? 'chosen' : state.liveState;
    return describeDay({ kind: 'sample', date: state.day.date, now: Date.now(), reason });
  }
  return describeDay({
    kind: state.day.kind,
    date: state.day.date,
    now: Date.now(),
    error: state.priceForecastError,
  });
}

/**
 * What the year plan was computed for. The day card reads that plan to pick its
 * offer, so it has to know whether the one in `state` still describes the
 * answers on screen: an answer change starts a new plan behind a timer, and
 * until it lands the report's own ranking stands.
 *
 * @returns {string}
 */
function planYearKey() {
  return JSON.stringify([state.answers, state.operatorId, state.currentGroup, state.phases, meterKey()]);
}

/**
 * The offer the day card plans on: the one that wins after its own plan when
 * the year plan has caught up with the answers, else the report's cheapest at
 * unchanged habits.
 *
 * @returns {import('./lib/tariff.js').TariffOption | null}
 */
function dayOffer() {
  const audit = state.audit;
  if (audit === null) return null;
  if (state.planYear !== null && state.planYearKey === planYearKey()) {
    const best = state.planYear.after?.[0];
    if (best !== undefined) return best.option;
  }
  return audit.best.option;
}

/**
 * The price the card's plan minimises: the tariff the year plan leaves on top,
 * on this day's own published price and compass (`src/lib/daytariff.js`).
 *
 * The exchange price is a price no household pays, so planning the day on it
 * tells a G12w household to run the wash at the noon hour their own tariff
 * charges as its peak, and it cannot see a compass class at all. The report
 * ranks five offers on this household's shape, and the year plan ranks the same
 * offers after each one's own plan — which is the offer the card follows, since
 * it is the one a household that moves its cycles ends up paying less on. Until
 * the year plan has run, the report's ranking stands; the card is complete
 * without it, and `refreshPlanYear` repaints it if the two disagree.
 *
 * Cached by day and tariff: the answers change the offer, and the slider
 * re-plans the same day on the same tariff.
 *
 * @returns {import('./lib/daytariff.js').DayTariff}
 */
function dayPrices() {
  const day = state.day;
  const offer = dayOffer();
  state.dayOfferId = offer === null ? null : offer.id;
  const roof = roofForDay();
  const key = `${day.kind}|${day.date}|${offer === null ? 'none' : offer.id}|${roof === null ? '0' : roof.spareKwh.toFixed(4)}`;
  if (state.objective !== null && state.objective.key === key) return state.objective.value;

  const value =
    offer === null
      ? {
          prices: day.prices,
          tariffPrices: day.prices,
          zones: [],
          min: Math.min(...day.prices),
          max: Math.max(...day.prices),
          flat: false,
          onExchange: true,
          roof: false,
          label: 'Cena giełdowa',
          name: '',
          basis: 'tylko cena giełdowa, bez sieci',
          window: null,
        }
      : dayTariffFor({
          option: offer,
          terms: state.terms,
          day,
          compass: day.compass ?? null,
          clock: state.clock,
          roof,
        });

  state.objective = { key, value };
  return value;
}

/**
 * The day card's heading, its tariff, the day's expensive window and the caption
 * under them. The answers move the recommended tariff, so `update` re-renders
 * this without touching the slider or the appliance chips the reader may be
 * holding.
 *
 * The card used to open with two paragraphs of small print — eight lines on a
 * phone, with the one fact a household can act on in the third sentence. It now
 * opens the way the report card does: a label, the tariff, the window in amber,
 * and one line saying where the numbers come from.
 */
function renderDayHeader() {
  const copy = dayCopy();
  const priced = dayPrices();
  state.dayPrices = priced;
  state.prices = priced.prices;
  state.stats = priceStats(priced.prices);

  el('day-title').textContent = copy.heading;

  // A card that is not on tomorrow's curve says so before its figures, and it is
  // the only sentence on the card that reads as a warning.
  const flag = /** @type {HTMLElement} */ (el('day-flag'));
  flag.hidden = copy.flag === null;
  flag.textContent = copy.flag === null ? '' : copy.flag.text;
  flag.dataset.tone = copy.flag === null ? '' : copy.flag.tone;

  el('day-tariff-name').textContent = priced.name;
  // Before the first report there is no recommended tariff yet, and a label
  // naming the exchange as one would be wrong.
  /** @type {HTMLElement} */ (el('day-tariff')).hidden = priced.name === '';

  const window = /** @type {HTMLElement} */ (el('day-window'));
  window.hidden = priced.window === null;
  window.textContent = priced.window === null ? '' : priced.window.text;
  window.dataset.tone = priced.window === null ? '' : priced.window.tone;

  // What the roof gives, and when: the one fact a prosumer's plan follows, and
  // the caption the chart's dip to zero needs. A household without panels has no
  // line at all, so the card is no taller for it.
  const roofCopy = describeRoofDay(roofForDay(), state.clock);
  const roofLine = /** @type {HTMLElement} */ (el('day-roof'));
  roofLine.hidden = roofCopy === null;
  roofLine.textContent = roofCopy === null ? '' : roofCopy.text;
  roofLine.dataset.tone = roofCopy === null ? '' : roofCopy.tone;

  // What the curve is made of sits beside where it came from, because the stats
  // below print one all-in price and the window above prints the network alone.
  // The household's side is a forecast on every day this card can show, and it is
  // the one assumption that changes what the numbers mean.
  el('day-source').textContent = `${copy.provenance} · ${priced.basis} · dom: prognoza`;

  el('stats').innerHTML = renderDayStats();
  if (state.day.carbon !== null) setCarbonGoal();
}

function renderDay() {
  const copy = dayCopy();
  renderDayHeader();
  renderCarbonControls(copy);
  renderDaySwitch();
  renderAppliancePicker();
  renderPlan();
}

/**
 * Show another day on the card. The background forecast is dropped rather than
 * kept, because it is fitted for one date: the fuse on a December Tuesday is not
 * the fuse on a December Sunday.
 *
 * @param {{kind: 'live'|'forecast'|'sample', date: string, startUtc: number, prices: number[], carbon: number[]|null, compass: number[]|null}} day
 */
function showDay(day) {
  state.day = day;
  state.clock = dayClock(day.startUtc, day.prices.length);
  state.carbonT = 0;
  state.background = null;
  renderDay();
  renderForecast();
}

/**
 * Ask PSE for the curve and the compass it published for tomorrow.
 *
 * Both endpoints answer a browser directly, so the card can plan tomorrow
 * instead of a fixed bundled day — and on the tariff the year plan leaves cheapest,
 * which for most households is the dynamic contract on the compass-driven
 * network group, so its network charge is the class PSE published for the hour.
 * The answers are optional: a failed price leaves the bundled day in place with
 * one sentence, and a failed compass leaves the price with the card's own
 * sentence about the missing classes, which is what lets the page work offline
 * and from a `file://` copy.
 */
async function refreshTomorrow() {
  const date = tomorrowKey();
  try {
    const [priceResponse, compassResponse] = await Promise.all([
      fetch(tomorrowUrl(date), { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } }),
      // A compass that is late, refused or offline is not a reason to lose the
      // price, so its failure is handled below rather than here.
      fetch(compassUrl(date), { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } }).catch(
        () => null,
      ),
    ]);
    if (!priceResponse.ok) throw new Error(`HTTP ${priceResponse.status}`);

    const day = readPublishedDay(await priceResponse.json(), date);
    let compass = null;
    if (compassResponse !== null && compassResponse.ok) {
      try {
        compass = readPublishedCompass(await compassResponse.json(), date).classes;
      } catch {
        compass = null;
      }
    }

    // A clock-change day is 92 or 100 quarter-hours, and the card's clock comes
    // from the day's own start instant, so it needs no special case here.
    state.live = { kind: 'live', date, startUtc: day.startUtc, prices: day.prices, carbon: null, compass };
    state.liveState = 'live';
    if (state.dayChoice === 'auto') showDay(state.live);
  } catch (error) {
    state.liveState =
      error instanceof DayError
        ? error.reason === 'unpublished'
          ? 'unpublished'
          : 'invalid'
        : 'unreachable';
    // Before the afternoon PSE has published nothing for tomorrow, which is the
    // normal state of the market and not a failure: plan the day on a forecast of
    // its price instead of on a fixed sample day.
    if (state.liveState === 'unpublished') await refreshForecast(date);
  }

  // The sentence under the card changed, and so did the button that switches days.
  if (state.day.kind === 'sample') renderDay();
}

/**
 * The bundled price year, cut into local days, computed once.
 *
 * The forecast's error is measured on it, so the number the card prints is the
 * same one `npm run price-forecast` prints rather than a constant someone typed.
 *
 * @returns {import('./lib/forecast.js').LoadDay[]}
 */
function priceDays() {
  if (state.priceDays === null) {
    const year = state.priceYear;
    state.priceDays = dailyLoads(
      year.values,
      calendarFor({ startUtc: year.startUtc, stepMinutes: year.stepMinutes, slots: year.values.length }),
    );
  }
  return state.priceDays;
}

/**
 * Plan tomorrow on a forecast of its price, when PSE has not published it yet.
 *
 * The day-ahead curve for tomorrow arrives in the afternoon of the day before, so
 * for the first half of every day the card had nothing to draw but a fixed sample
 * day. A household loading the page at 08:00 wants tomorrow, so the card now fits
 * the model in `src/lib/priceforecast.js` on the last fortnight of published
 * prices — one request — and plans the day on that. The flag above the figures
 * says the curve is a forecast and carries the error the model scores on the
 * bundled year, at the window the live history actually gave it.
 *
 * Every failure here leaves the sample day and its own sentence in place: a
 * forecast is an addition to a card that already worked.
 *
 * @param {string} date the day being planned, "YYYY-MM-DD"
 */
async function refreshForecast(date) {
  try {
    const response = await fetch(historyUrl(date), {
      signal: AbortSignal.timeout(6000),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const history = readPriceHistory(await response.json(), { end: date, days: HISTORY_DAYS });
    const days = dailyLoads(history.values, calendarFor(history));
    const model = fitPriceModel(days, days.length);

    // The target day's type is the calendar's, not the history's: a holiday is a
    // Sunday whatever weekday it falls on.
    const startUtc = utcFromLocal(date);
    const at = calendarAt(startUtc + 12 * 3_600_000);
    const clock = dayClock(startUtc, slotsInDay(date));
    const prices = clock.sample(forecastPriceDay(model, dayTypeOf(at.weekday, at.free)));

    const scored = priceBacktest(priceDays(), { shapeDays: model.shapeDays });
    state.priceForecastError = { days: model.shapeDays, share: scored.model.share };

    state.live = { kind: 'forecast', date, startUtc, prices, carbon: null, compass: null };
    state.liveState = 'forecast';
    if (state.dayChoice === 'auto') showDay(state.live);
  } catch {
    // The sample day keeps the sentence about tomorrow's price not being out.
  }
}

function renderDayStats() {
  const s = state.stats;
  const co2 = state.day.carbon;
  const n = state.prices.length;
  const hour = state.clock.label;
  // With a roof the curve is the tariff minus what the panels cover, so the
  // cheapest quarter-hour can be free — and a ratio against zero is not a
  // number. The label says which curve the figures belong to.
  const roofed = state.dayPrices?.roof === true;

  // The unit is set smaller than the figure: "1 840 zł/MWh" is the widest stat
  // on the card, and at phone width it otherwise breaks after the number.
  const price = (value) => `<strong>${zlPerMwhValue(value)}<span class="unit"> zł/MWh</span></strong>`;

  // The emission figures only exist for a day whose mix has been published, so
  // the stat is drawn with the curve it describes rather than as a dash.
  const carbonStat =
    co2 === null
      ? ''
      : `<div class="stat"><span class="stat-label">CO₂ z sieci</span><strong>${Math.round(Math.min(...co2))}–${Math.round(Math.max(...co2))}</strong><span class="stat-note">g/kWh, najczyściej o&nbsp;${hour(co2.indexOf(Math.min(...co2)))}</span></div>`;

  return `
    <div class="stat"><span class="stat-label">Najtaniej${roofed ? ' z dachem' : ''}</span>${price(s.min)}<span class="stat-note">o ${hour(s.minSlot)}</span></div>
    <div class="stat"><span class="stat-label">Najdrożej</span>${price(s.max)}<span class="stat-note">o ${hour(s.maxSlot)}</span></div>
    <div class="stat"><span class="stat-label">Średnio</span>${price(s.mean)}<span class="stat-note">z ${n} kwadransów${roofed ? ', z dachem' : ''}</span></div>
    <div class="stat stat-accent"><span class="stat-label">Szczyt / dołek</span><strong>${
      s.min > 0 ? `${num(Number((s.max / s.min).toFixed(1)))}×` : '—'
    }</strong><span class="stat-note">${s.min > 0 ? `${zlPerMwh(s.min)} → ${zlPerMwh(s.max)}` : 'dach zbija cenę do zera'}</span></div>
    ${carbonStat}
  `;
}

/**
 * The slider block: the control, its two ends, and the sentence under it.
 *
 * A day with a price and no emission has nothing to trade, so the control is not
 * drawn at all and the block says why. A slider that cannot move invites the
 * reader to try, and a plan that silently ignores it looks broken.
 *
 * @param {{carbonNote: string|null}} copy
 */
function renderCarbonControls(copy) {
  const has = state.day.carbon !== null;
  /** @type {HTMLInputElement} */ (el('carbon-slider')).hidden = !has;
  /** @type {HTMLElement} */ (el('slider-field')).hidden = !has;
  /** @type {HTMLElement} */ (el('slider-ticks')).hidden = !has;

  if (!has) {
    state.carbonT = 0;
    el('carbon-note').textContent = copy.carbonNote ?? '';
    return;
  }

  /** @type {HTMLInputElement} */ (el('carbon-slider')).value = String(Math.round(state.carbonT * 100));
  setCarbonGoal();
}

function setCarbonGoal() {
  const goal = state.carbonT === 0 ? 'najtaniej' : state.carbonT === 1 ? 'najczyściej' : 'złoty i CO₂';
  const top = carbonShadowPrice(1, { prices: state.prices, carbon: state.day.carbon });
  const price = state.carbonT * top;
  el('carbon-goal').textContent = goal;
  el('carbon-slider').setAttribute(
    'aria-valuetext',
    `${goal}: kilogram CO₂ wyceniony na ${num(Math.round(price * 100) / 100)} zł`,
  );
}

/**
 * One button, two states: to tomorrow's published curve when the card is on the
 * sample day and a live one exists, and back to the sample day otherwise. The
 * sample day is the only one with both curves, so it is where the slider lives.
 */
function renderDaySwitch() {
  const button = /** @type {HTMLButtonElement} */ (el('day-switch'));
  if (state.day.kind === 'sample' && state.live !== null) {
    button.hidden = false;
    // The button names which of the two it goes back to: a published curve and a
    // forecast are the same date and a different claim.
    button.textContent =
      state.live.kind === 'forecast'
        ? `Pokaż prognozę na jutro (${shortDate(state.live.date)})`
        : `Pokaż jutro (${shortDate(state.live.date)})`;
  } else if (state.day.kind !== 'sample') {
    button.hidden = false;
    button.textContent = `Pokaż dobę z emisją CO₂ (${shortDate(state.sample.date)})`;
  } else {
    button.hidden = true;
    button.textContent = '';
  }
}

/**
 * The day card's listeners, attached once. Each of them re-renders the card, and
 * a listener added on every render would plan the day twice for one move of the
 * slider or one click on a chip.
 */
function initDayControls() {
  const slider = /** @type {HTMLInputElement} */ (el('carbon-slider'));
  slider.addEventListener('input', () => {
    state.carbonT = Number(slider.value) / 100;
    setCarbonGoal();
    renderPlan();
  });

  el('appliances').addEventListener('change', (event) => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    if (input.type !== 'checkbox') return;
    if (input.checked) state.selected.add(input.value);
    else state.selected.delete(input.value);
    renderPlan();
  });

  el('day-switch').addEventListener('click', () => {
    if (state.day.kind !== 'sample') {
      state.dayChoice = 'sample';
      showDay(state.sample);
    } else if (state.live !== null) {
      state.dayChoice = 'live';
      showDay(state.live);
    }
  });
}

function renderAppliancePicker() {
  el('appliances').innerHTML = APPLIANCES.map(
    (a) => `
      <label class="chip">
        <input type="checkbox" value="${a.id}" ${state.selected.has(a.id) ? 'checked' : ''} />
        <span>${a.name}</span>
        <em>${num(a.kwh)} kWh · ${num(a.minutes / 60)} h</em>
      </label>`,
  ).join('');
}

function activeAppliances() {
  return APPLIANCES.filter((a) => state.selected.has(a.id));
}

/**
 * The day the plan shows, as the forecast needs it: its month, its day, the
 * shape a day like it belongs to, and the Polish date the card prints.
 */
function planDay() {
  const [year, month, day] = state.day.date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    month,
    day,
    type: dayTypeOf(weekday, weekday === 0 || weekday === 6),
    label: `${WEEKDAY_NAMES[weekday]} ${day} ${MONTH_NAMES[month - 1]}`,
    date: `${day} ${MONTH_NAMES[month - 1]} ${year}`,
  };
}

/**
 * The household's draw in each quarter-hour of the plan's day that it cannot
 * move, forecast from its own year.
 *
 * The scheduler needs a background to add its cycles to, and until now it used
 * the year's mean day — a December Sunday checked against a July average. The
 * forecast is fitted on the background year, on the fortnight ending nearest the
 * plan's date, so the level is the season of the day and not the year.
 *
 * The background year itself comes from `backgroundYear`: the answers' model,
 * or — when the household uploaded a meter — the meter's own year with the
 * cycles the plan moves taken out at the hours the household actually runs
 * them. The forecast's error is then the household's own, and the fuse is
 * checked against the house that was measured rather than the one the answers
 * imply.
 *
 * `dayForecast` is the same forecast on this day's own quarter-hours: a
 * clock-change day has 92 or 100 of them, so the mean local day is sampled
 * through the day's clock and the fuse, the sparkline and the sentence all use
 * the day rather than the mean.
 *
 * @returns {{key: string, background: ReturnType<typeof backgroundYear>, days: import('./lib/forecast.js').LoadDay[], dayForecast: ReturnType<typeof forecastForDate>, baselineKw: number[], score: ReturnType<typeof backtest>|null}}
 */
function backgroundForDay() {
  const key = JSON.stringify([state.answers, state.day.date, meterKey()]);
  if (state.background !== null && state.background.key === key) return state.background;

  const background = backgroundYear({
    answers: state.answers,
    timeline: state.timeline,
    measured: state.audit?.measuredYear?.kwhPerSlot ?? null,
  });
  const days = dailyLoads(background.kwhPerSlot, calendarFor(state.timeline));
  const forecast = forecastForDate(days, planDay());
  // The forecast is a mean local day of 96 quarter-hours; the fuse and the card
  // need the quarter-hours this day actually has, so a clock-change day skips
  // the hour it does not have and counts the one it has twice.
  const kwhPerSlot = state.clock.sample(forecast.kwhPerSlot);
  let peakSlot = 0;
  for (let i = 1; i < kwhPerSlot.length; i++) if (kwhPerSlot[i] > kwhPerSlot[peakSlot]) peakSlot = i;
  const dayForecast = {
    ...forecast,
    kwhPerSlot,
    totalKwh: kwhPerSlot.reduce((sum, value) => sum + value, 0),
    peakSlot,
    peakKwh: kwhPerSlot[peakSlot],
  };

  state.background = {
    key,
    background,
    days,
    dayForecast,
    score: null,
    baselineKw: kwhPerSlot.map((value) => value / SLOT_HOURS),
    roof: roofOf(background),
  };
  return state.background;
}

/**
 * The roof the day card plans on: the model's spare energy for the plan's month
 * and day type, or nothing at all.
 *
 * The surplus is the same series the year plan spends — `backgroundYear`'s
 * `surplus`, which is production less the background's own draw — read at the
 * plan's month and day type, because that is the resolution the model has. A
 * metered household has none: an export is energy already imported, and
 * `backgroundYear` says the same thing with an empty surplus.
 *
 * @param {ReturnType<typeof backgroundYear>} background
 * @returns {import('./lib/roofday.js').DayRoof|null}
 */
function roofOf(background) {
  const pvKwp = state.answers.pvKwp ?? 0;
  if (!(pvKwp > 0) || background.source !== 'model') return null;

  const date = state.day.date;
  const month = Number(date.slice(5, 7));
  const free = calendarAt(utcFromLocal(date) + 12 * 3_600_000).free === 1;
  const shape = modelSurplusDay({ surplus: background.surplus, calendar: calendarFor(state.timeline), month, free });
  return dayRoofFor({
    productionKwh: pvProductionFor({ date, clock: state.clock, pvKwp }),
    surplusKwh: state.clock.sample(shape),
  });
}

/** The roof of the day on the card, once `backgroundForDay` has built it. */
function roofForDay() {
  return backgroundForDay().roof;
}

/**
 * Which year the page is pricing, as a cache key: the model, or the file the
 * reader loaded. A meter changes the background and the plan without changing
 * the answers, so it has to be part of every key that guards them.
 */
function meterKey() {
  return state.meter === null ? 'model' : `${state.meter.coverage}:${state.meter.firstDate}:${state.meter.lastDate}`;
}

/**
 * The backtest, deferred: 351 fits cost about 27 ms, which is most of the budget
 * a changed answer has, and the card paints its forecast without it.
 */
function refreshForecastScore() {
  const background = backgroundForDay();
  if (background.score !== null) return;
  clearTimeout(forecastTimer);
  forecastTimer = setTimeout(() => {
    background.score = backtest(background.days);
    // Only the sentence changes: re-rendering the card would close a `<details>`
    // the reader may have opened in the meantime.
    const node = el('forecast-error');
    if (state.background === background && node !== null) node.textContent = describeBacktest(background.score, 'tła domu');
  }, 60);
}

/**
 * The forecast's shape as a row of bars. The evening peak is the point of a
 * forecast, and 96 numbers in a sentence are not a shape.
 *
 * @param {number[]} kwhPerSlot
 * @returns {string}
 */
function forecastSparkline(kwhPerSlot) {
  const max = Math.max(...kwhPerSlot) || 1;
  const bars = kwhPerSlot
    .map((value, slot) => {
      const height = Math.max(1, (value / max) * 34);
      return `<rect x="${slot}" y="${(36 - height).toFixed(2)}" width="0.8" height="${height.toFixed(2)}" class="${
        value === max ? 'bar-peak' : 'bar'
      }" />`;
    })
    .join('');
  return `<svg viewBox="0 0 ${kwhPerSlot.length} 36" preserveAspectRatio="none" focusable="false">${bars}</svg>
    <div class="forecast-hours" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>`;
}

/**
 * The forecast card: the day's expected background, the peak the fuse has to
 * carry, and the error the model was measured at — next to the baseline's, so a
 * reader can see what the model is worth rather than take its word.
 */
function renderForecast() {
  const { dayForecast, score, background } = backgroundForDay();
  const day = planDay();
  const national = state.loadForecast;
  const measured = score === null ? '' : describeBacktest(score, 'tła domu');
  refreshForecastScore();
  // The hours the meter says this household runs each appliance: the sentence
  // that makes the metered background checkable against the reader's own week.
  const usualHours =
    background.hours === null
      ? ''
      : Object.entries(background.hours)
          .map(([id, at]) => `${APPLIANCES.find((appliance) => appliance.id === id)?.name.toLowerCase() ?? id} o ${at}`)
          .join(', ');

  const anchor = dayForecast.anchorDate;
  const country =
    national === null
      ? ''
      : ` Na prawdziwym zapotrzebowaniu kraju (PSE, 2025) ta sama metoda myli się o ${share(
          national.model.mape,
        )} dziennie, a naiwna o ${share(national.naive.mape)} — na ${national.days} dniach, wygrywając ${national.model.wins}.`;

  el('forecast').innerHTML = `
    <h3 class="subhead">Prognoza tła domu</h3>
    <p class="forecast-line">
      ${describeForecast(dayForecast, day.label, 15, state.clock.label)} Bez pralki, zmywarki i auta — to część doby, której plan nie przesuwa.
    </p>
    <div class="forecast-shape" aria-hidden="true">${forecastSparkline(dayForecast.kwhPerSlot)}</div>
    <p class="fineprint" id="forecast-error">${measured || 'Liczę błąd modelu na odłożonych dniach…'}</p>
    <details class="explain">
      <summary>Skąd ta prognoza i jak bardzo można jej wierzyć?</summary>
      <div>
        <p>
          Kształt doby to średnia z ostatnich dwóch tygodni tego samego typu dnia — dnia pracy, soboty,
          niedzieli — a poziom to linia poprowadzona przez ostatni tydzień i przedłużona na dobę planu.
          Model dopasowuję na tym samym sezonie roku 2025, tu na oknie kończącym się
          ${anchor.day} ${MONTH_NAMES[anchor.month - 1]}: to jedyny rok w pakiecie, a prognoza na
          ${day.date} potrzebuje grudnia, nie średniej roku.
        </p>
        <p>
          Błąd liczę na odłożonych dniach: każdy dzień roku prognozuję tylko z dni przed nim i porównuję
          z tym, co naprawdę zużył. Naiwna prognoza „tak jak tydzień temu” to ta sama doba tydzień wcześniej;
          na domu, którego rok powtarza się co tydzień, jest w środku miesiąca dokładna, więc porównanie jest
          uczciwe, a nie wygodne.${country}
        </p>
        <p>
          ${
            background.source !== 'meter'
              ? `Tło domu liczę z modelu — z Twojego roku bez pralki, zmywarki i auta. Wgraj eksport
          z licznika, a tło będzie Twoje: odejmę cykle tam, gdzie naprawdę chodzą, i policzę błąd
          na Twoich dniach.`
              : usualHours === ''
                ? `Tło domu to Twój licznik bez zmian: w pytaniach nie ma pralki, zmywarki ani auta,
          więc nie ma czego odjąć.`
                : `Tło domu liczę z Twojego licznika: odjąłem od niego cykle, które plan przenosi, w godzinach,
          w których zwykle chodzą (${usualHours}), i nigdy poniżej najcichszego kwadransa doby. Rachunek,
          plan w roku i błąd wyżej są więc Twoje, nie modelu.`
          }
        </p>
      </div>
    </details>
  `;
}

function renderPlan() {
  const appliances = activeAppliances();
  const prices = state.prices;
  const carbonDay = state.day.carbon;
  const clock = state.clock;
  const audit = state.audit;
  if (audit === null) return;

  const fuseKw = connectionKw(audit.answers);
  // The background the plan cannot move, in kW: the forecast for this day, not
  // the year's mean day, on the day's own clock. `renderForecast` prints it and
  // the error behind it. Its `hours` are the household's own, when a meter said
  // them, so the arm the card measures against is that household's day.
  const { baselineKw, background, roof } = backgroundForDay();
  const baseline = baselineKw;
  // The roof's spare energy, and the tariff's own price the cycles are billed on:
  // `state.prices` is that price minus what the panels cover, which is what the
  // search minimises, and the money is computed on the placements instead
  // (`withRoofBill`), so two cycles in one sunny quarter-hour share the surplus.
  const surplusKwh = roof !== null && roof.spareKwh > 0 ? roof.surplusKwh : null;
  const tariffPrices = state.dayPrices?.tariffPrices ?? prices;
  const roofed = (arm) =>
    surplusKwh === null ? arm : withRoofBill(arm, { appliances, prices: tariffPrices, surplusKwh });
  const naive = roofed(planFixed(prices, background.hours ?? NAIVE_TIMES, appliances, { baseline, carbon: carbonDay, clock }));

  el('empty').hidden = appliances.length > 0;
  if (appliances.length === 0) {
    el('plan-card').hidden = true;
    // On a day with no emission curve there is no slider to hint at, so the
    // sentence stays the one that explains the missing curve.
    el('carbon-note').textContent =
      carbonDay === null ? dayCopy().carbonNote ?? '' : 'Wybierz urządzenie, żeby zobaczyć, co suwak może z nim zrobić.';
    renderChart(naive, { placements: [] }, appliances);
    return;
  }

  const trade =
    carbonDay === null
      ? null
      : planTradeoff({
          prices,
          carbon: carbonDay,
          appliances,
          fuseKw,
          baseline,
          t: state.carbonT,
          clock,
        });
  // A day with a price and no mix has one objective: the search then minimises
  // the bill alone, which is exactly what the card can defend.
  const searched = trade === null ? solveDayPlan(prices, appliances, { fuseKw, baseline, clock }) : trade.plan;
  // A tariff with one price all day gives the search nothing to win, and its
  // cheapest start would be an arbitrary slot dressed up as advice. The
  // household's own times stay unless the connection is what has to give, which
  // the plan still has to find. A roof is never flat: it breaks the tie.
  const flat = state.dayPrices?.flat === true;
  const planned = roofed(flat && naive.peakKw <= fuseKw + 1e-9 ? naive : searched);
  state.lastNaive = naive;
  state.lastPlanned = planned;

  renderChart(naive, planned, appliances);
  el('carbon-note').textContent =
    trade === null
      ? dayCopy().carbonNote ?? ''
      : describeTradeoff(
          { ...trade, plan: roofed(trade.plan), cheapest: roofed(trade.cheapest), cleanest: roofed(trade.cleanest) },
          clock.label,
        );

  const why = audit.answers.car !== 'none' ? 'auto elektryczne wymaga 11 kW' : audit.answers.building === 'house' ? 'dom, 3×16 A' : 'mieszkanie, 1×25 A';
  el('fuse').textContent =
    `Przyłącze ${num(fuseKw)} kW (${why}). Cykle planuję razem z ` +
    (state.meter === null ? 'prognozowanym tłem domu pod tabelą.' : 'tłem domu z Twojego licznika, pod tabelą.');

  el('plan-card').hidden = !planned.feasible;

  if (!planned.feasible) {
    el('plan-error').hidden = false;
    const heaviest = appliances.reduce((a, b) => (a.peakKw >= b.peakKw ? a : b));
    const fix =
      audit.answers.car === 'none'
        ? 'To gospodarstwo nie ma auta w pytaniach, więc jego przyłącze to 5,75 kW; po zaznaczeniu auta rośnie do 11 kW.'
        : 'Zmniejsz wybór urządzeń.';
    el('plan-error').textContent = `Tego zestawu nie da się zmieścić pod przyłączem ${num(fuseKw)} kW: ${heaviest.name.toLowerCase()} sam pobiera ${num(
      heaviest.peakKw,
    )} kW, a do tego dochodzi tło domu. ${fix}`;
    return;
  }
  el('plan-error').hidden = true;

  // The table loses its emission column with the curve, so the same plan reads
  // the same way on a day that has only a price.
  el('plan-table').classList.toggle('no-co2', carbonDay === null);
  el('plan').innerHTML = planned.placements
    .map(
      (p) => `
      <tr>
        <th scope="row">${p.name}</th>
        <td>${clock.label(p.startSlot)}–${clock.label(p.startSlot + p.slots)}</td>
        <td class="col-energy">${kwh(p.kwh)}</td>
        <td>${money(p.cost)}</td>
        <td class="col-co2">${p.carbonKg === null ? '—' : carbon(p.carbonKg)}</td>
      </tr>`,
    )
    .join('');

  const saving = naive.cost - planned.cost;
  const percent = naive.cost > 0 ? Math.round((saving / naive.cost) * 100) : 0;
  const overFuse = naive.peakKw > fuseKw + 1e-9;
  const savedKg = naive.carbonKg === null || planned.carbonKg === null ? null : naive.carbonKg - planned.carbonKg;
  const carbonPercent = savedKg !== null && naive.carbonKg > 0 ? Math.round((savedKg / naive.carbonKg) * 100) : 0;

  // Why each cycle stands where it stands, on the same objective the search
  // minimised: the usual hour it beat, the start that came second, and the one
  // the fuse ruled out. The rows add up to the saving above them.
  const reasons = explainDayPlan({
    naive,
    planned,
    prices: tariffPrices,
    appliances,
    fuseKw,
    baseline,
    carbon: carbonDay,
    carbonPrice: trade === null ? 0 : trade.carbonPrice,
    clock,
    surplusKwh,
  });
  el('why').innerHTML = reasons.rows
    .map((row) => {
      // A joint optimum can make one cycle dearer so that another gains more, so
      // the row's own change carries its sign rather than assuming a saving.
      const change = row.saving > 0.005 ? `−${money(row.saving)}` : row.saving < -0.005 ? `+${money(-row.saving)}` : money(0);
      return `
      <li class="why-row">
        <div class="why-head">
          <strong>${row.name}</strong>
          <span>${row.startSlot === row.usualSlot ? clock.label(row.startSlot) : `${clock.label(row.startSlot)} zamiast ${clock.label(row.usualSlot)}`}</span>
          <em class="${row.saving < -0.005 ? 'is-cost' : ''}">${change}</em>
        </div>
        <p>${describeRow(row, clock.label)}</p>
      </li>`;
    })
    .join('');

  const savingCell = flat
    ? `<div class="saving"><span class="stat-label">Tego dnia</span><strong>${money(0)}</strong><span class="stat-note">jedna cena</span></div>`
    : `<div class="saving"><span class="stat-label">Tego dnia</span><strong>−${money(saving)}</strong><span class="stat-note">${percent}% mniej</span></div>`;

  // The baseline is the household's own day when a meter said when it runs the
  // wash, so the label cannot call it the evening.
  const baselineLabel = state.meter === null ? 'Wieczorem, bez planu' : 'Bez planu';

  const carbonRow =
    savedKg === null
      ? ''
      : `<div class="summary-row summary-carbon">
      <div><span class="stat-label">CO₂ ${state.meter === null ? 'wieczorem' : 'bez planu'}</span><strong>${carbon(naive.carbonKg)}</strong></div>
      <div class="arrow" aria-hidden="true">→</div>
      <div><span class="stat-label">CO₂ z planem</span><strong>${carbon(planned.carbonKg)}</strong></div>
      <div class="saving"><span class="stat-label">Tego dnia</span><strong>−${carbon(savedKg)}</strong><span class="stat-note">${carbonPercent}% mniej</span></div>
    </div>`;

  el('summary').innerHTML = `
    <div class="summary-row">
      <div><span class="stat-label">${baselineLabel}</span><strong>${money(naive.cost)}</strong></div>
      <div class="arrow" aria-hidden="true">→</div>
      <div><span class="stat-label">Z planem</span><strong>${money(planned.cost)}</strong></div>
      ${savingCell}
    </div>
    ${carbonRow}
    <p class="fineprint">
      Szczyt w tej dobie: bez planu ${num(naive.peakKw)} kW${overFuse ? ' — ponad przyłączem' : ''}, z planem
      ${num(planned.peakKw)} kW przy przyłączu ${num(fuseKw)} kW. ${
        state.dayPrices?.onExchange === true
          ? 'Liczby to energia czynna w cenie giełdowej, więc pokazują sam efekt przesunięcia; sieć, opłaty stałe i VAT są w raporcie roku.'
          : 'Liczby to cena tej taryfy w każdej godzinie — energia, sieć i opłaty zmienne, netto — więc pokazują, co przesunięcie zmienia w rachunku; opłaty stałe, mocowa i VAT są w raporcie roku.'
      }${
        planned.roofKwh === undefined || planned.roofKwh <= 0.005
          ? ''
          : ` Dach pokrywa ${kwh(planned.roofKwh)} z ${kwh(planned.kwh)} cykli, a resztę kupujesz w cenie tej godziny.`
      }${
        savedKg === null ? '' : ' Emisja to szacunek z miksem wytwórczym tej doby, nie marginalna elektrownia.'
      }
    </p>
  `;
}

/**
 * The year the day plan is a sample of: the same 365 days the audit prices, the
 * same cycles, the same fuse. Deferred like the fairness panel, because a year
 * of days takes about a tenth of a second and the report should paint first.
 *
 * Every tariff is solved on its own marginal price, so a row says what the best
 * plan on that offer is worth on that offer. The cards around this one — the scale
 * view, the carbon sentence — read the row of the tariff the household is on,
 * which is the exchange-priced plan for a flat group.
 */
function refreshPlanYear() {
  const key = planYearKey();
  if (state.planYear !== null && state.planYearKey === key) return;

  el('plan-year').textContent = 'Liczę, ile plan jest wart w całym roku…';
  clearTimeout(planYearTimer);
  planYearTimer = setTimeout(() => {
    // The fuse is checked against the same background the day card forecasts: the
    // answers' model, or the household's own year with the plan's cycles taken
    // out. One array for every row, so a metered household's plan is priced and
    // constrained by the house it measured — and its usual hours travel with the
    // array, so "bez planu" is the year the meter measured rather than the model's
    // evening.
    const { kwhPerSlot: background, surplus, hours, loads } = backgroundYear({
      answers: state.answers,
      timeline: state.timeline,
      measured: state.audit?.measuredYear?.kwhPerSlot ?? null,
    });
    const { rows } = planYearForOptions({
      answers: state.answers,
      prices: state.priceYear,
      options: state.audit.rows.map((row) => row.option),
      terms: state.terms,
      timeline: state.timeline,
      phases: state.phases,
      compass: state.compass,
      background,
      naiveTimes: hours,
      surplus,
      loads,
    });
    const currentOption = state.audit.rows.find((row) => row.isCurrent)?.option;
    const current = rows.find((row) => row.option.id === currentOption?.id) ?? rows[0];
    // What each offer costs once the household follows that offer's own plan.
    // The audit's bill is the household at unchanged habits, and a plan moves the
    // same energy, so the bill falls by exactly the plan's saving on that offer.
    const after = afterPlanFor({
      rows,
      bills: Object.fromEntries(state.audit.rows.map((row) => [row.option.id, row.bill.gross])),
    });
    // Both ends of the slider over the whole year, on the objective of the row the
    // cards quote: its money-first plan is the plan above, and the clean-first one
    // is what the sentence under the slider is measured against.
    const trade = planYearTradeoff({
      answers: state.answers,
      prices: state.priceYear,
      carbon: state.carbon,
      timeline: state.timeline,
      objective: current.objective,
      background,
      naiveTimes: hours,
      surplus,
      loads,
    });
    state.planYear = { plan: current.plan, current, rows, trade, hours, after };
    state.planYearKey = key;
    // The day card follows the offer that wins after the plan, so this is the
    // moment it may have to move. Only when it does: the header and the plan are
    // a repaint, not a new day, and the chips and the slider stay where they are.
    const offer = dayOffer();
    if (offer !== null && state.dayOfferId !== offer.id) {
      state.objective = null;
      renderDayHeader();
      renderPlan();
    }
    renderPlanYear();
  }, 60);
}

function renderPlanYear() {
  const { plan, current, rows, trade, hours } = state.planYear;

  if (plan.loads.length === 0) {
    el('plan-year').textContent = 'Bez pralki, zmywarki i auta nie ma czego przesuwać — plan w roku nie istnieje.';
    renderScale();
    return;
  }

  const audit = state.audit;
  el('plan-year').textContent = describePlanYear({
    plan,
    rows,
    current,
    premium: audit.dynamic === null ? null : audit.dynamic.bill.gross - audit.current.bill.gross,
    trade,
    metered: state.meter !== null,
    naiveHours: hours,
    afterPlan: state.planYear.after ?? null,
    pv: audit.profile.pvUsedKwh > 0,
  });
  renderScale();
}

/* -------------------------------------------------------------------- scale */

/**
 * The scale card's slider: a thousand, ten thousand or a hundred thousand
 * households like the one on screen. The value is an index because the counts
 * are three stops rather than a range, so `aria-valuetext` carries the number a
 * screen reader would otherwise announce as "two".
 */
function renderScaleControls() {
  const slider = /** @type {HTMLInputElement} */ (el('scale-slider'));
  const index = SCALE_COUNTS.indexOf(state.scaleHouseholds);
  slider.value = String(index < 0 ? SCALE_COUNTS.length - 1 : index);
  setScaleCount(state.scaleHouseholds);

  slider.addEventListener('input', () => {
    state.scaleHouseholds = SCALE_COUNTS[Number(slider.value)] ?? SCALE_COUNTS[SCALE_COUNTS.length - 1];
    setScaleCount(state.scaleHouseholds);
    renderScale();
  });
}

function setScaleCount(count) {
  const label = `${num(count)} gospodarstw`;
  el('scale-count').textContent = num(count);
  el('scale-slider').setAttribute('aria-valuetext', label);
}

/**
 * A share of something, in per cent: one decimal once it is worth a per cent,
 * two below, so a thousand households does not read as "0%".
 *
 * @param {number} fraction
 * @returns {string}
 */
function share(fraction) {
  const value = fraction * 100;
  return `${(value >= 1 ? value.toFixed(1) : value.toFixed(2)).replace('.', ',')}%`;
}

/**
 * Energy with the unit that keeps the number readable: 344 MWh, 34,4 GWh.
 *
 * @param {number} mwh
 * @returns {string}
 */
function energy(mwh) {
  return mwh >= 1000 ? `${num(Math.round(mwh / 100) / 10)} GWh` : `${num(Math.round(mwh))} MWh`;
}

/**
 * The national load year, fetched once. Until it arrives the card says so
 * instead of showing a number it cannot divide.
 */
async function loadNationalLoad() {
  try {
    const text = await fetch('./src/data/load-2025.csv').then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    });
    state.load = parseLoadCsv(text);
    // The same forecast method, on the only real quarter-hour year in the
    // package: the household card prints this error beside its own, because a
    // generated house is easier to forecast than a real one.
    state.loadForecast = backtest(dailyLoads(state.load.values, calendarFor(state.timeline)));
    renderScale();
    renderForecast();
  } catch (error) {
    el('scale-note').textContent = `Nie udało się wczytać krajowego zapotrzebowania: ${error.message}.`;
  }
}

/**
 * What the plan on screen takes off the grid when a thousand, or a hundred
 * thousand, households run it. Every figure is computed by `src/lib/scale.js`
 * from the same plan and the same national curve, and the note under it says
 * what the number is not: a forecast of the Polish system.
 */
function renderScale() {
  const intro = el('scale-intro');
  const stats = el('scale-stats');
  const note = el('scale-note');

  if (state.load === null || state.planYear === null) {
    intro.textContent =
      'Ile z wieczoru zdejmuje nie jedna pralka, a tysiąc — liczone na prawdziwej krajowej krzywej zapotrzebowania PSE.';
    stats.innerHTML = '';
    note.textContent = state.load === null ? 'Wczytuję krajowe zapotrzebowanie…' : '';
    return;
  }

  const plan = state.planYear.plan;
  if (plan.loads.length === 0) {
    el('scale-slider').disabled = true;
    intro.textContent = '';
    stats.innerHTML = '';
    note.textContent = 'Bez pralki, zmywarki i auta nie ma czego przesuwać, więc nie ma czego skalować.';
    return;
  }
  el('scale-slider').disabled = false;

  const scale = scaleFor({ plan, load: state.load, timeline: state.timeline, households: state.scaleHouseholds });
  const hour = `${String(Math.floor(scale.relief.minutes / 60)).padStart(2, '0')}:${String(scale.relief.minutes % 60).padStart(2, '0')}`;
  const recordHour = `${String(Math.floor(scale.record.minutes / 60)).padStart(2, '0')}:${String(scale.record.minutes % 60).padStart(2, '0')}`;
  const perHousehold = Math.round((scale.eveningMwh * 1000) / scale.households);

  intro.textContent =
    `Ten sam plan w ${num(scale.households)} gospodarstwach naraz, na krajowej krzywej zapotrzebowania PSE z 2025 roku.`;

  stats.innerHTML = `
    <div class="stat stat-accent">
      <span class="stat-label">Największa chwilowa ulga</span>
      <strong>−${num(scale.relief.mw >= 100 ? Math.round(scale.relief.mw) : Math.round(scale.relief.mw * 10) / 10)} MW</strong>
      <span class="stat-note">o ${hour}, gdy kraj zużywa przeciętnie ${num(Math.round(scale.relief.meanLoadMw))} MW — ${share(
        scale.relief.share,
      )}</span>
    </div>
    <div class="stat">
      <span class="stat-label">Z wieczora 17:00–21:00</span>
      <strong>${energy(scale.eveningMwh)}</strong>
      <span class="stat-note">w ciągu roku, ${kwh(perHousehold)} na gospodarstwo</span>
    </div>
    <div class="stat">
      <span class="stat-label">Skala</span>
      <strong>${share(scale.shareOfPoland)}</strong>
      <span class="stat-note">gospodarstw w Polsce (ok. 15 mln)</span>
    </div>
  `;

  const record =
    Math.abs(scale.recordReliefMw) < 0.05
      ? `Krajowy szczyt 2025 wypadł o ${recordHour} (${num(Math.round(scale.record.mw))} MW) i te plany go nie obniżają — o tej godzinie te gospodarstwa nie pobierają prądu elastycznego.`
      : `Krajowy szczyt 2025 wypadł o ${recordHour} (${num(Math.round(scale.record.mw))} MW) i te plany zdejmują z niego ${num(
          Math.round(scale.recordReliefMw),
        )} MW.`;

  note.textContent =
    `${record} To symulacja: reszta kraju stoi w miejscu, a przy takiej skali cena i emisje w nocy też by się przesunęły.`;
}

function renderChart(naive, planned, appliances) {
  const prices = state.prices;
  const carbonSeries = state.day.carbon;
  const n = prices.length;
  // Draw at the container's real width so labels keep their size on phones
  // instead of shrinking with a fixed viewBox.
  const width = Math.max(320, Math.round(el('chart').clientWidth) || 960);
  const height = width < 560 ? 260 : 300;
  // A day without a mix has one curve and one axis, so the frame gives the
  // right-hand axis back to the plot instead of leaving an empty gutter.
  const pad = {
    top: 18,
    right: carbonSeries === null ? (width < 560 ? 14 : 18) : width < 560 ? 38 : 52,
    bottom: 30,
    left: width < 560 ? 44 : 58,
  };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const lo = Math.min(...prices, 0);
  const hi = Math.max(...prices);
  const x = (i) => pad.left + (i / (n - 1)) * plotW;
  const y = (v) => pad.top + plotH - ((v - lo) / (hi - lo)) * plotH;

  const line = prices.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' ');
  const area = `${line} L${x(n - 1).toFixed(1)},${y(lo).toFixed(1)} L${x(0).toFixed(1)},${y(lo).toFixed(1)} Z`;

  // The carbon curve on its own axis, so a day whose price moves fourfold and
  // whose intensity moves by a third is drawn as it is instead of as two lines
  // that look unrelated. Five per cent of headroom keeps it off the frame.
  let co2Min = Infinity;
  let co2Max = -Infinity;
  for (const value of carbonSeries ?? []) {
    if (value < co2Min) co2Min = value;
    if (value > co2Max) co2Max = value;
  }
  const margin = (co2Max - co2Min) * 0.05 || 1;
  const co2Lo = co2Min - margin;
  const co2Hi = co2Max + margin;
  const yc = (v) => pad.top + plotH - ((v - co2Lo) / (co2Hi - co2Lo)) * plotH;
  const carbonPath =
    carbonSeries === null
      ? ''
      : `<path d="${carbonSeries.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${yc(v).toFixed(1)}`).join(' ')}" class="carbon-line" />`;
  const carbonLabels =
    carbonSeries === null
      ? ''
      : [co2Max, co2Min]
          .map(
            (v) => `<text class="axis axis-carbon" x="${width - pad.right + 6}" y="${(yc(v) + 4).toFixed(1)}">${Math.round(v)}</text>`,
          )
          .join('');

  const band = (slot, slots, color, opacity) =>
    `<rect x="${x(slot).toFixed(1)}" y="${pad.top}" width="${((slots / (n - 1)) * plotW).toFixed(1)}" height="${plotH}"
       fill="${color}" fill-opacity="${opacity}" stroke="${color}" stroke-opacity="0.55" />`;

  const naiveBands = naive.placements.map((p) => band(p.startSlot, p.slots, NAIVE_COLOR, 0.14)).join('');
  const plannedBands = planned.placements
    .map((p) => band(p.startSlot, p.slots, applianceColor(p.id), 0.2))
    .join('');

  // The grid follows the day's own clock: on a clock-change day 06:00 is not
  // slot 24, and 02:00 on the spring-forward day does not exist at all, so a
  // tick whose hour the day does not have is dropped rather than drawn a column
  // away from where it belongs.
  const clock = state.clock;
  const tickHours = width < 560 ? [0, 6, 12, 18] : [0, 3, 6, 9, 12, 15, 18, 21];
  const ticks = tickHours.flatMap((h) => {
    const hour = `${String(h).padStart(2, '0')}:00`;
    const i = clock.slotAt(hour);
    if (i >= n || clock.label(i) !== hour) return [];
    return [
      `<g><line class="grid" x1="${x(i).toFixed(1)}" y1="${pad.top}" x2="${x(i).toFixed(1)}" y2="${pad.top + plotH}" />
      <text class="axis" x="${x(i).toFixed(1)}" y="${height - 8}" text-anchor="middle">${hour}</text></g>`,
    ];
  });

  const yTicks = [lo, (lo + hi) / 2, hi].map(
    (v) => `<g><line class="grid" x1="${pad.left}" y1="${y(v).toFixed(1)}" x2="${width - pad.right}" y2="${y(v).toFixed(1)}" />
      <text class="axis" x="${pad.left - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${Math.round(v)}</text></g>`,
  );

  const curve = state.dayPrices?.label ?? 'Cena energii';
  // A curve that dips to zero needs a caption: the dip is the roof, not a
  // tariff, and the aria-label is what a reader who cannot see it is told.
  const roofNote =
    state.dayPrices?.roof === true ? '; kwadranse, w których dach pokrywa cały cykl, liczą się jak zero' : '';
  const label =
    carbonSeries === null
      ? `${curve} co kwadrans, ${state.day.date}${roofNote}`
      : `${curve} i emisja CO₂ co kwadrans, ${state.day.date}: cena na lewej osi, emisja na prawej${roofNote}`;

  el('chart').innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">
      <defs>
        <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.35" />
          <stop offset="100%" stop-color="#f59e0b" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${yTicks.join('')}
      ${ticks.join('')}
      ${naiveBands}
      ${plannedBands}
      <path d="${area}" fill="url(#fill)" />
      <path d="${line}" class="price-line" />
      ${carbonPath}
      ${carbonLabels}
      ${
        carbonSeries === null
          ? ''
          : `<text class="axis axis-unit axis-carbon" x="${width - pad.right}" y="12" text-anchor="end">g CO₂/kWh</text>`
      }
      <text class="axis axis-unit" x="${pad.left}" y="12">zł/MWh</text>
    </svg>
    <div class="legend">
      <span><i class="swatch swatch-naive"></i>bez planu</span>
      ${appliances
        .map(
          (a) =>
            `<span><i class="swatch" style="background:${applianceColor(a.id)}33;border:1px solid ${applianceColor(a.id)}"></i>${a.name.toLowerCase()}</span>`,
        )
        .join('')}
      ${carbonSeries === null ? '' : '<span><i class="swatch swatch-carbon"></i>emisja CO₂ (prawa oś)</span>'}
    </div>
  `;
}

boot().catch((error) => {
  el('app').innerHTML = `<p class="error">Nie udało się wczytać danych: ${error.message}</p>`;
});
