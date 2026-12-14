/**
 * The five-minute demo as a headless walk.
 *
 * `docs/DEMO.md` is the script a person performs: the beats of `CONCEPT.md` §4,
 * the clicks, the figure each beat shows and the sentence to say. This module
 * performs the same beats in a browser and reads the same figures, so a data
 * refresh that moves one of them fails a check instead of a recording.
 *
 * `scripts/demo.mjs` runs it for a rehearsal and prints the transcript;
 * `test/demo.test.js` keeps the script and `DEMO_FIGURES` in step.
 *
 * The walk is offline on purpose: it blocks every request that is not the page
 * itself, so the card is the bundled day — the only one with both curves, and
 * the day every figure in the script is priced on.
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

/** The four answers that turn the page's default flat into the demo house. */
export const DEMO_ANSWERS = Object.freeze([
  ['building', 'house'],
  ['heating', 'heatPump'],
  ['hotWater', 'heatPump'],
  ['car', 'ev'],
]);

/** The appliance the demo adds on the day card: the car is the load worth moving. */
export const DEMO_APPLIANCE = 'ev';

/**
 * Every figure the script quotes, in the order the beats use it: the record key
 * the walk reads it from, and the text that must be in it. Each of these must
 * also appear in `docs/DEMO.md`, which `missingFromScript` checks.
 *
 * @type {Record<string, [string, string]>}
 */
export const DEMO_FIGURES = Object.freeze({
  '0:00 · cheapest quarter-hour': ['dayStats', '646 zł/MWh'],
  '0:00 · dearest quarter-hour': ['dayStats', '2 301 zł/MWh'],
  '0:00 · peak over trough': ['dayStats', '3,6×'],
  '0:00 · the day': ['daySource', 'krzywa PSE na 13 grudnia'],

  '0:30 · the household': [
    'reportHousehold',
    '4 osoby · dom · pompa ciepła · płyta elektryczna · pralka i zmywarka · auto elektryczne',
  ],
  '0:30 · the saving': ['reportVerdict', '473,26 zł'],
  '0:30 · the phone strip': ['reportStrip', '−473,26 zł w roku'],

  '1:15 · today on G11': ['reportStats', '10 149,07 zł'],
  '1:15 · the best offer': ['reportStats', 'Ceny Dynamiczne · sieć G14dynamic'],
  '1:15 · the best bill': ['reportStats', '9 675,81 zł'],
  '1:15 · G12w bill': ['reportRows', '9 848,74 zł'],
  '1:15 · G12w gap': ['reportRows', '−300,34 zł'],
  '1:15 · the dynamic premium': ['reportRows', '+1 048,76 zł'],
  '1:15 · the year’s CO₂': ['reportStats', '6 658 kg'],
  '1:15 · who loses': ['fairness', '5 osób, dom, pompa ciepła, PV 6 kWp +152,23 zł'],

  '2:15 · the plan’s tariff': ['dayTariff', 'Ceny Dynamiczne · sieć G14dynamic'],
  '2:15 · the expensive window': [
    'dayWindow',
    'Sieć droższa od 13:00 do 14:00: 0,3881 zł/kWh (S3) zamiast 0,0893',
  ],
  '2:15 · the car': ['plan', 'Samochód elektryczny 04:15–06:45'],
  '2:15 · the wash': ['plan', 'Pralka 06:15–08:15'],
  '2:15 · the dishwasher': ['plan', 'Zmywarka 06:00–07:30'],
  '2:15 · the usual evening': ['summary', 'WIECZOREM, BEZ PLANU 32,50 zł'],
  '2:15 · the plan': ['summary', 'Z PLANEM 13,96 zł'],
  '2:15 · what it saves': ['summary', '−18,53 zł'],
  '2:15 · how much less': ['summary', '57% mniej'],
  '2:15 · the fuse': [
    'summary',
    'bez planu 11,03 kW — ponad przyłączem, z planem 10,83 kW przy przyłączu 11 kW',
  ],
  '2:15 · the year plan': ['planYear', '949,95 zł'],
  '2:15 · the premium it wins back': ['planYear', '1 048,76 zł'],
  '2:15 · how much of it': ['planYear', '91%'],

  '3:00 · the car at the carbon end': ['carbonNote100', 'samochód elektryczny o 00:00 zamiast 04:15'],
  '3:00 · the price of carbon': ['carbonNote100', '0,14 zł więcej i 0,79 kg mniej'],
  '3:00 · the day’s CO₂': ['summaryCarbon', '12,6 kg'],
  '3:00 · the day’s bill': ['summaryCarbon', '14,11 zł'],

  '3:40 · the car’s alternative': ['why', '04:15 zamiast 18:00'],
  '3:40 · the car’s price': ['why', '705 zł/MWh o 04:15 zamiast 1 728 zł/MWh o 18:00'],
  '3:40 · the car’s cost': ['why', '12,58 zł zamiast 29,45 zł'],
  '3:40 · the fuse took the hour': [
    'why',
    '06:00, jest zajęta: stoją tam zmywarka i samochód elektryczny',
  ],

  '4:15 · the relief': ['scaleStats', '923 MW'],
  '4:15 · its share of the country': ['scaleStats', '4,6%'],
  '4:15 · the year’s energy': ['scaleStats', '245 GWh'],

  '4:30 · the forecast’s error': ['forecast', '2,3%'],
  '4:30 · the baseline’s error': ['forecast', '5,0%'],
});

const normalize = (text) => text.replace(/\s+/g, ' ').trim();

/** The figures `docs/DEMO.md` does not carry, in the order the script quotes them. */
export function missingFromScript(script, figures = DEMO_FIGURES) {
  const text = normalize(script);
  return Object.entries(figures)
    .filter(([, [, expected]]) => !text.includes(normalize(expected)))
    .map(([label, [, expected]]) => ({ label, expected }));
}

async function text(page, selector) {
  return normalize(await page.locator(selector).innerText());
}

async function waitFor(page, predicate, what) {
  try {
    await page.waitForFunction(predicate, null, { timeout: 30000 });
  } catch {
    throw new Error(`the page never showed ${what}`);
  }
}

/**
 * Perform the script's beats on one page and return the text each figure is read
 * from. The caller navigates nothing: the walk opens `baseUrl` itself.
 *
 * @param {import('playwright').Page} page
 * @param {string} baseUrl  the origin the page is served from, such as http://127.0.0.1:5173
 */
export async function walkDemo(page, baseUrl) {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await page.route('**/*', (route) => {
    const url = route.request().url();
    return url.startsWith(baseUrl) ? route.continue() : route.abort();
  });

  await page.goto(baseUrl, { waitUntil: 'load' });
  await waitFor(
    page,
    () => document.getElementById('headline')?.textContent?.includes('zł') === true,
    'the first report',
  );

  // 0:30 — the four answers that describe the demo house. The other four are the
  // page's defaults, which the script reads out as the family's.
  for (const [name, value] of DEMO_ANSWERS) {
    await page.locator(`input[name="${name}"][value="${value}"]`).check();
  }
  await waitFor(
    page,
    () => document.getElementById('household')?.textContent?.includes('auto elektryczne') === true,
    'the demo household',
  );
  // The panel and the year plan are deferred behind the first paint.
  await waitFor(
    page,
    () => {
      const node = document.getElementById('plan-year');
      return node !== null && node.textContent.length > 80 && !node.textContent.startsWith('Liczę');
    },
    'the year plan',
  );
  await waitFor(
    page,
    () => document.querySelectorAll('#fairness-rows li').length > 0,
    'the fairness panel',
  );
  await waitFor(
    page,
    () => document.getElementById('day-tariff-name')?.textContent?.includes('G14dynamic') === true,
    'the day on the tariff the report recommends',
  );

  const record = {
    dayStats: await text(page, '#stats'),
    daySource: await text(page, '#day-source'),
    reportVerdict: await text(page, '#headline'),
    reportHousehold: await text(page, '#household'),
    reportStats: await text(page, '#report-stats'),
    reportRows: await text(page, '#tariff-rows'),
    fairness: await text(page, '#fairness-rows'),
    dayTariff: await text(page, '#day-tariff'),
    dayWindow: await text(page, '#day-window'),
    forecast: await text(page, '#forecast'),
  };

  // 2:15 — the car, the load worth moving.
  await page.locator(`#appliances input[value="${DEMO_APPLIANCE}"]`).check();
  await waitFor(
    page,
    () => document.getElementById('plan')?.textContent?.includes('Samochód elektryczny') === true,
    'the car in the day plan',
  );
  Object.assign(record, {
    plan: await text(page, '#plan'),
    summary: await text(page, '#summary'),
    why: await text(page, '#why'),
    planYear: await text(page, '#plan-year'),
  });

  // 3:00 — the slider at the carbon end.
  await page.locator('#carbon-slider').fill('100');
  await waitFor(
    page,
    () => document.getElementById('carbon-note')?.textContent?.includes('plan się zmienia') === true,
    'the carbon end of the slider',
  );
  Object.assign(record, {
    carbonNote100: await text(page, '#carbon-note'),
    summaryCarbon: await text(page, '#summary'),
    whyCarbon: await text(page, '#why'),
  });

  // 4:15 — the scale view needs the national load year, fetched after the first paint.
  await waitFor(
    page,
    () => document.getElementById('scale-stats')?.textContent?.includes('GWh') === true,
    'the scale view',
  );
  record.scaleStats = await text(page, '#scale-stats');

  // The phone: the report first, the questions after it, and the saving pinned
  // to the top of the form, where a reader who changed an answer can see it.
  await page.setViewportSize({ width: 390, height: 844 });
  record.reportStrip = await text(page, '#live-result');
  record.pageWidth = String(await page.evaluate(() => document.documentElement.scrollWidth));
  record.pageErrors = pageErrors.join(' | ');

  return record;
}

/** A free TCP port, closed again before the server that will use it starts. */
async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (probe.address());
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * The repository's own static server on a free port, so a walk never depends on
 * one already running and never fights the developer's `npm run dev`.
 *
 * @param {string} [root]  the directory to serve; the repository root by default
 */
export async function startDemoServer(root = fileURLToPath(new URL('../..', import.meta.url))) {
  const port = await freePort();
  const child = spawn(process.execPath, ['scripts/serve.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  const url = `http://127.0.0.1:${port}`;

  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${url}/index.html`);
      if (response.ok) return { url, stop: () => child.kill() };
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  child.kill();
  throw new Error('the static server did not start');
}
