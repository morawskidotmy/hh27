import { priceStats, slotLabel } from './lib/prices.js';
import { APPLIANCES, planDay, planFixed } from './lib/schedule.js';
import { kwh, money, num, zlPerMwh } from './lib/format.js';

/** Evening times a household without a plan tends to use. */
const NAIVE_TIMES = { washing: '19:00', dishwasher: '20:00', ev: '18:00' };

const NAIVE_COLOR = '#f87171';

/** One colour per appliance, so overlapping windows stay distinguishable. */
const APPLIANCE_COLORS = { washing: '#34d399', dishwasher: '#22d3ee', ev: '#a78bfa' };

const applianceColor = (id) => APPLIANCE_COLORS[id] ?? '#34d399';

const state = {
  day: null,
  prices: [],
  stats: null,
  selected: new Set(['washing', 'dishwasher']),
};

const el = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

async function boot() {
  const response = await fetch('./src/data/day-2026-12-13.json');
  const day = await response.json();
  state.day = day;
  state.prices = day.prices;
  state.stats = priceStats(day.prices);

  el('source').textContent = `${day.meta.source}, ${day.meta.day}`;
  renderStats();
  renderAppliancePicker();
  render();

  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  });
}

function renderStats() {
  const s = state.stats;
  el('stats').innerHTML = `
    <div class="stat"><span class="stat-label">Najtaniej</span><strong>${zlPerMwh(s.min)}</strong><span class="stat-note">o ${slotLabel(s.minSlot)}</span></div>
    <div class="stat"><span class="stat-label">Najdrożej</span><strong>${zlPerMwh(s.max)}</strong><span class="stat-note">o ${slotLabel(s.maxSlot)}</span></div>
    <div class="stat"><span class="stat-label">Średnio</span><strong>${zlPerMwh(s.mean)}</strong><span class="stat-note">z 96 kwadransów</span></div>
    <div class="stat stat-accent"><span class="stat-label">Szczyt / dołek</span><strong>${(s.max / s.min).toFixed(1)}×</strong><span class="stat-note">${zlPerMwh(s.min)} → ${zlPerMwh(s.max)}</span></div>
  `;
}

function renderAppliancePicker() {
  el('appliances').innerHTML = APPLIANCES.map(
    (a) => `
      <label class="chip">
        <input type="checkbox" value="${a.id}" ${state.selected.has(a.id) ? 'checked' : ''} />
        <span>${a.name}</span>
        <em>${num(a.powerKw)} kW · ${num(a.hours)} h</em>
      </label>`,
  ).join('');

  el('appliances').addEventListener('change', (event) => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    if (input.type !== 'checkbox') return;
    if (input.checked) state.selected.add(input.value);
    else state.selected.delete(input.value);
    render();
  });
}

function activeAppliances() {
  return APPLIANCES.filter((a) => state.selected.has(a.id));
}

function render() {
  const appliances = activeAppliances();
  const prices = state.prices;

  const naive = planFixed(prices, NAIVE_TIMES, appliances);
  const planned = planDay(prices, appliances);
  const saving = naive.cost - planned.cost;

  renderChart(naive, planned, appliances);

  el('plan').innerHTML = planned.placements
    .map(
      (p) => `
      <tr>
        <th scope="row">${p.name}</th>
        <td>${slotLabel(p.startSlot)}–${slotLabel(p.startSlot + p.slots)}</td>
        <td class="col-energy">${kwh(p.kwh)}</td>
        <td>${money(p.cost)}</td>
      </tr>`,
    )
    .join('');

  const percent = naive.cost > 0 ? Math.round((saving / naive.cost) * 100) : 0;
  el('summary').innerHTML = `
    <div class="summary-row">
      <div><span class="stat-label">Wieczorem, bez planu</span><strong>${money(naive.cost)}</strong></div>
      <div class="arrow" aria-hidden="true">→</div>
      <div><span class="stat-label">Z planem</span><strong>${money(planned.cost)}</strong></div>
      <div class="saving"><span class="stat-label">Tego dnia</span><strong>−${money(saving)}</strong><span class="stat-note">${percent}% mniej</span></div>
    </div>
    <p class="fineprint">Liczby dotyczą wyłącznie energii czynnej w cenie RCE. Opłaty sieciowe i stałe dochodzą osobno — patrz plan w PLAN.md.</p>
  `;

  el('empty').hidden = appliances.length > 0;
  el('plan-card').hidden = appliances.length === 0;
}

function renderChart(naive, planned, appliances) {
  const prices = state.prices;
  const n = prices.length;
  // Draw at the container's real width so labels keep their size on phones
  // instead of shrinking with a fixed viewBox.
  const width = Math.max(320, Math.round(el('chart').clientWidth) || 960);
  const height = width < 560 ? 260 : 300;
  const pad = { top: 18, right: 18, bottom: 30, left: width < 560 ? 44 : 58 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const lo = Math.min(...prices, 0);
  const hi = Math.max(...prices);
  const x = (i) => pad.left + (i / (n - 1)) * plotW;
  const y = (v) => pad.top + plotH - ((v - lo) / (hi - lo)) * plotH;

  const line = prices.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' ');
  const area = `${line} L${x(n - 1).toFixed(1)},${y(lo).toFixed(1)} L${x(0).toFixed(1)},${y(lo).toFixed(1)} Z`;

  const band = (slot, slots, color, opacity) =>
    `<rect x="${x(slot).toFixed(1)}" y="${pad.top}" width="${((slots / (n - 1)) * plotW).toFixed(1)}" height="${plotH}"
       fill="${color}" fill-opacity="${opacity}" stroke="${color}" stroke-opacity="0.55" />`;

  const naiveBands = naive.placements.map((p) => band(p.startSlot, p.slots, NAIVE_COLOR, 0.14)).join('');
  const plannedBands = planned.placements
    .map((p) => band(p.startSlot, p.slots, applianceColor(p.id), 0.2))
    .join('');

  const tickHours = width < 560 ? [0, 6, 12, 18] : [0, 3, 6, 9, 12, 15, 18, 21];
  const ticks = tickHours.map((h) => {
    const i = h * 4;
    return `<g><line class="grid" x1="${x(i).toFixed(1)}" y1="${pad.top}" x2="${x(i).toFixed(1)}" y2="${pad.top + plotH}" />
      <text class="axis" x="${x(i).toFixed(1)}" y="${height - 8}" text-anchor="middle">${String(h).padStart(2, '0')}:00</text></g>`;
  });

  const yTicks = [lo, (lo + hi) / 2, hi].map(
    (v) => `<g><line class="grid" x1="${pad.left}" y1="${y(v).toFixed(1)}" x2="${width - pad.right}" y2="${y(v).toFixed(1)}" />
      <text class="axis" x="${pad.left - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${Math.round(v)}</text></g>`,
  );

  el('chart').innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Cena energii co kwadrans, ${state.day.meta.day}">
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
      <text class="axis axis-unit" x="${pad.left}" y="12">zł/MWh</text>
    </svg>
    <div class="legend">
      <span><i class="swatch swatch-naive"></i>bez planu</span>
      ${appliances
        .map((a) => `<span><i class="swatch" style="background:${applianceColor(a.id)}33;border:1px solid ${applianceColor(a.id)}"></i>${a.name.toLowerCase()}</span>`)
        .join('')}
    </div>
  `;
}

boot().catch((error) => {
  el('app').innerHTML = `<p class="error">Nie udało się wczytać danych: ${error.message}</p>`;
});
