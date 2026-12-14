import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { auditFor } from '../src/lib/audit.js';
import { calendarAt, calendarFor } from '../src/lib/calendar.js';
import { MeterError, MIN_DAYS, measuredProfile, meterYear, parseMeterCsv } from '../src/lib/meter.js';
import { profileFor, profileYear } from '../src/lib/profile.js';
import { billFor, resolveTariffs } from '../src/lib/tariff.js';
import { warsawOffsetMinutes } from '../src/lib/warsaw.js';

const pad = (n) => String(n).padStart(2, '0');
const timeline = profileYear();
const calendar = calendarFor(timeline);

/**
 * A local stamp with its offset, "2026-01-01T00:00:00+01:00". Writing the
 * offset makes the file unambiguous on the two days the Polish clock changes,
 * which is how a UTC-settled portal exports.
 *
 * @param {number} utcMs
 * @returns {string}
 */
function stamp(utcMs) {
  const moment = calendarAt(utcMs);
  const offset = warsawOffsetMinutes(utcMs);
  const sign = offset < 0 ? '-' : '+';
  return (
    `${moment.year}-${pad(moment.month)}-${pad(moment.day)}` +
    `T${pad(Math.floor(moment.minutes / 60))}:${pad(moment.minutes % 60)}:00` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  );
}

/**
 * A synthetic export built from the bundled timeline, so every row lands on a
 * quarter-hour the product knows.
 *
 * @param {object} input
 * @param {number} [input.from] first slot of the timeline to include
 * @param {number} [input.to] last slot, exclusive
 * @param {(slot: number) => number} input.energy kWh the row covers
 * @param {string} [input.header]
 * @param {boolean} [input.reading] write a cumulative register instead of energy
 * @param {(value: number) => string} [input.write] how to print a number
 * @returns {string}
 */
function buildExport({ from = 0, to = timeline.slots, energy, header = 'Okres;Energia [kWh]', reading = false, write = (v) => v.toFixed(4).replace('.', ',') }) {
  const lines = header === '' ? [] : [header];
  let counter = 0;
  for (let slot = from; slot < to; slot++) {
    const utcMs = timeline.startUtc + slot * timeline.stepMinutes * 60_000;
    const value = energy(slot);
    if (reading) {
      counter += value;
      lines.push(`${stamp(utcMs)};${write(counter)}`);
    } else {
      lines.push(`${stamp(utcMs)};${write(value)}`);
    }
  }
  return lines.join('\n');
}

/** The slots of one local date on the bundled timeline. */
function slotsOf(dateKey) {
  const slots = [];
  for (let i = 0; i < timeline.slots; i++) {
    const moment = calendarAt(timeline.startUtc + i * timeline.stepMinutes * 60_000);
    if (`${moment.year}-${pad(moment.month)}-${pad(moment.day)}` === dateKey) slots.push(i);
  }
  return slots;
}

/* ------------------------------------------------------------------ reading */

test('reads a 15-minute export into quarter-hour days', () => {
  // 40 days at 1 kW, except a 1 kWh burst at 18:00-19:00: 27 kWh a day.
  const csv = buildExport({
    from: 0,
    to: 40 * 96,
    energy: (slot) => (slot % 96 >= 72 && slot % 96 < 76 ? 1 : 0.25),
  });
  const file = parseMeterCsv(csv);

  assert.equal(file.stepMinutes, 15);
  assert.equal(file.unit, 'kWh');
  assert.equal(file.coverage, 40);
  assert.equal(file.days.length, 40);
  assert.equal(file.rows, 40 * 96);
  assert.equal(file.firstDate, '2025-01-01');
  assert.equal(file.lastDate, '2025-02-09');
  assert.ok(Math.abs(file.totalKwh - 40 * 27) < 1e-9, `${file.totalKwh}`);

  const first = file.days[0];
  assert.equal(first.weekday, 3, '2025-01-01 was a Wednesday');
  assert.ok(Math.abs(first.total - 27) < 1e-9);
  assert.equal(first.kwh[0], 0.25);
  assert.equal(first.kwh[72], 1);
});

test('an hourly export carries the same year as a 15-minute one', () => {
  const quarter = parseMeterCsv(buildExport({ to: 40 * 96, energy: () => 0.25, header: 'Data;Energia [kWh]' }));

  const lines = ['Data;Energia [kWh]'];
  for (let slot = 0; slot < 40 * 96; slot += 4) {
    lines.push(`${stamp(timeline.startUtc + slot * 900_000)};1,000`);
  }
  const hourly = parseMeterCsv(lines.join('\n'));

  assert.equal(hourly.stepMinutes, 60);
  assert.equal(quarter.stepMinutes, 15);
  assert.ok(Math.abs(hourly.totalKwh - quarter.totalKwh) < 1e-9, `${hourly.totalKwh} vs ${quarter.totalKwh}`);

  const quarterYear = meterYear(quarter, timeline);
  const hourlyYear = meterYear(hourly, timeline);
  assert.ok(
    Math.abs(hourlyYear.annualKwh - quarterYear.annualKwh) < 1e-6,
    `${hourlyYear.annualKwh} vs ${quarterYear.annualKwh}`,
  );
});

test('a kW column is read as power, not as energy', () => {
  const kwh = parseMeterCsv(buildExport({ to: 40 * 96, energy: () => 0.25, header: 'Okres;Energia [kWh]' }));
  const kw = parseMeterCsv(
    buildExport({ to: 40 * 96, energy: () => 1, header: 'Okres;Moc [kW]', write: (value) => String(value) }),
  );

  assert.equal(kw.unit, 'kW');
  assert.ok(Math.abs(kw.totalKwh - kwh.totalKwh) < 1e-9, `${kw.totalKwh} vs ${kwh.totalKwh}`);
  assert.ok(Math.abs(kw.days[0].kwh[5] - 0.25) < 1e-9, 'one kW for a quarter-hour is a quarter of a kWh');
});

test('a cumulative register becomes energy per quarter-hour', () => {
  const energy = parseMeterCsv(buildExport({ to: 40 * 96, energy: () => 0.25, header: 'Okres;Energia [kWh]' }));
  const reading = parseMeterCsv(
    buildExport({
      to: 40 * 96,
      energy: () => 0.25,
      header: 'Okres;Odczyt licznika [kWh]',
      reading: true,
      write: (value) => value.toFixed(4).replace('.', ','),
    }),
  );

  assert.equal(reading.unit, 'reading');
  assert.equal(reading.rows, 40 * 96, 'every row is read; the first is the opening position');
  // The opening reading carries no energy, so the register is one quarter-hour
  // short of the energy file — and that is the honest result.
  assert.ok(Math.abs(reading.totalKwh - (energy.totalKwh - 0.25)) < 1e-6, `${reading.totalKwh} vs ${energy.totalKwh}`);
  assert.ok(Math.abs(reading.days[0].kwh[1] - 0.25) < 1e-9);
});

test('reads a Polish portal file with a separate date and time column', () => {
  const lines = ['Data;Godzina;Energia [kWh]'];
  for (let slot = 0; slot < 40 * 96; slot++) {
    const utcMs = timeline.startUtc + slot * 900_000;
    const moment = calendarAt(utcMs);
    const date = `${pad(moment.day)}.${pad(moment.month)}.${moment.year}`;
    const clock = `${pad(Math.floor(moment.minutes / 60))}:${pad(moment.minutes % 60)}`;
    lines.push(`${date};${clock};0,25`);
  }
  const file = parseMeterCsv(lines.join('\r\n'));

  assert.equal(file.coverage, 40);
  assert.equal(file.stepMinutes, 15);
  assert.ok(Math.abs(file.days[0].kwh[0] - 0.25) < 1e-9);
});

/* ------------------------------------------------------------------- a year */

test('a full-year export is reproduced slot for slot', () => {
  const model = profileFor({ people: 4, building: 'house', heating: 'heatPump', hotWater: 'heatPump' }, timeline);
  const file = parseMeterCsv(buildExport({ energy: (slot) => model.kwhPerSlot[slot], write: (v) => v.toFixed(6) }));
  const year = meterYear(file, timeline, { model });

  assert.equal(file.coverage, 365);
  assert.equal(year.calibrated, false, 'a year needs no calibration');
  assert.equal(year.factor, 1);
  // The year has four quarter-hours more than the file: the hour the clock
  // repeats in October appears twice on the timeline and once in a local stamp.
  const gap = year.annualKwh - model.annualKwh;
  assert.ok(Math.abs(gap / model.annualKwh) < 0.001, `${gap} kWh over ${model.annualKwh}`);

  const june = slotsOf('2025-06-15');
  for (const slot of june.slice(40, 44)) {
    assert.ok(Math.abs(year.kwhPerSlot[slot] - model.kwhPerSlot[slot]) < 1e-6);
  }
});

test('a slot takes the value measured on the same weekday', () => {
  // Sundays idle, every other day 2 kW around the clock: 48 kWh a weekday.
  const csv = buildExport({
    to: 60 * 96,
    energy: (slot) => {
      const moment = calendarAt(timeline.startUtc + slot * 900_000);
      return moment.weekday === 0 ? 0 : 0.5;
    },
  });
  const file = parseMeterCsv(csv);
  const year = meterYear(file, timeline);

  let sundayKwh = 0;
  let weekdayKwh = 0;
  let weekdaySlots = 0;
  for (let i = 0; i < timeline.slots; i++) {
    if (calendar.weekday[i] === 0) sundayKwh += year.kwhPerSlot[i];
    else {
      weekdayKwh += year.kwhPerSlot[i];
      weekdaySlots++;
    }
  }

  assert.equal(sundayKwh, 0, 'a Sunday never borrows a working day');
  // Every weekday slot carries the same value: the shape came from the file's
  // weekdays and nowhere else.
  const perSlot = weekdayKwh / weekdaySlots;
  for (let i = 0; i < timeline.slots; i++) {
    if (calendar.weekday[i] === 0) continue;
    assert.ok(Math.abs(year.kwhPerSlot[i] - perSlot) < 1e-9);
  }
  // No model was given, so the year is the file's mean day times 365 — the rule
  // for a bare file, and the reason the page always passes the model.
  const meanDay = file.totalKwh / file.coverage;
  assert.ok(Math.abs(year.annualKwh - meanDay * 365) < 1e-6, `${year.annualKwh} vs ${meanDay * 365}`);
});

test('a partial export is calibrated to the model it replaces', () => {
  const model = profileFor({ people: 4, building: 'house', heating: 'heatPump', hotWater: 'heatPump', car: 'ev' }, timeline);
  // November and December only: the half of the year a heat pump dominates.
  const from = slotsOf('2025-11-01')[0];
  const winter = buildExport({
    from,
    to: from + 60 * 96,
    energy: (slot) => model.kwhPerSlot[slot],
    write: (v) => v.toFixed(6),
  });
  const year = meterYear(parseMeterCsv(winter), timeline, { model });

  assert.equal(year.calibrated, true);
  assert.ok(year.factor > 0 && year.factor < 3, `factor ${year.factor}`);
  const error = Math.abs(year.annualKwh / model.annualKwh - 1);
  assert.ok(error < 0.06, `importing the model's own winter gives ${year.annualKwh} against ${model.annualKwh}`);
  assert.ok(year.winterSummerRatio > 1.5, `the winter stays heavy: ${year.winterSummerRatio}`);
});

test('the measured profile keeps the answers and drops photovoltaic self-use', () => {
  const model = profileFor({ people: 4, pvKwp: 6 }, timeline);
  const file = parseMeterCsv(buildExport({ to: 40 * 96, energy: () => 0.3 }));
  const year = meterYear(file, timeline, { model });
  const profile = measuredProfile(model, year, file);

  assert.equal(profile.answers.pvKwp, 6, 'the answers still describe the house');
  assert.equal(profile.pvUsedKwh, 0, 'a meter export is already net of the panels');
  assert.equal(profile.annualKwh, year.annualKwh);
  assert.equal(profile.consumptionKwh, year.annualKwh);
  assert.equal(profile.measured.coverage, 40);
  assert.equal(profile.measured.unit, 'kWh');
  assert.ok(profile.byComponent.appliances > 0, 'the day view still knows what can move');
});

/* ------------------------------------------------------------------- errors */

const shortExport = () => buildExport({ to: 10 * 96, energy: () => 0.25 });

test('a file with too few days is refused with the count', () => {
  assert.throws(() => parseMeterCsv(shortExport()), (error) => {
    assert.ok(error instanceof MeterError);
    assert.match(error.message, new RegExp(`10 dni`));
    assert.match(error.message, new RegExp(`${MIN_DAYS}`));
    return true;
  });
});

test('an empty file, a header-only file and a file without dates are refused', () => {
  assert.throws(() => parseMeterCsv(''), /Plik jest pusty/);
  assert.throws(() => parseMeterCsv('Data;Energia [kWh]\n'), /tylko nagłówek/);
  assert.throws(() => parseMeterCsv('a;b\nc;d\n'), /kolumny z datą/);
});

test('a broken value names its line', () => {
  const lines = shortExport().split('\n');
  lines[3] = `${lines[3].split(';')[0]};nie ma`;
  assert.throws(() => parseMeterCsv(lines.join('\n')), /wierszu 4/);
});

test('a negative value is refused rather than billed', () => {
  const lines = shortExport().split('\n');
  lines[5] = `${lines[5].split(';')[0]};-0,5`;
  assert.throws(() => parseMeterCsv(lines.join('\n')), /ujemna|Wartość ujemna/);
});

test('a resolution we cannot place is refused with the step it found', () => {
  const lines = ['Okres;Energia [kWh]'];
  for (let at = 0; at < 40 * 96 * 6; at++) {
    lines.push(`${stamp(timeline.startUtc + at * 600_000)};0,1`);
  }
  assert.throws(() => parseMeterCsv(lines.join('\n')), /10 minut/);
});

test('a decreasing register is refused', () => {
  const rows = ['Okres;Odczyt [kWh]'];
  for (let slot = 0; slot < 40 * 96; slot++) {
    const utcMs = timeline.startUtc + slot * 900_000;
    rows.push(`${stamp(utcMs)};${slot === 20 ? 1 : slot * 0.25}`);
  }
  assert.throws(() => parseMeterCsv(rows.join('\n')), /Licznik maleje/);
});

/* -------------------------------------------------------------------- audit */

test('the audit prices the meter, not the model', async () => {
  const data = JSON.parse(await readFile(new URL('../src/data/tariffs.json', import.meta.url), 'utf8'));
  const { terms } = resolveTariffs(data);
  const answers = { people: 4, building: 'flat', heating: 'district', hotWater: 'district' };

  // A household that uses three times the model's energy, spread evenly.
  const csv = buildExport({ to: 365 * 96, energy: () => 0.9, write: (v) => v.toFixed(4) });
  const meter = parseMeterCsv(csv);

  const audit = auditFor({ answers, data, timeline, meter });
  const model = auditFor({ answers, data, timeline });

  assert.ok(Math.abs(audit.annualKwh - 365 * 24 * 3.6) / audit.annualKwh < 0.001, `${audit.annualKwh}`);
  assert.notEqual(audit.current.bill.gross, model.current.bill.gross);

  // The bill is the measured year under the tariff, nothing else.
  const option = audit.current.option;
  const direct = billFor(audit.kwhPerSlot, timeline, option, terms, { phases: 'singlePhase' });
  assert.ok(Math.abs(direct.gross - audit.current.bill.gross) < 0.005);
  assert.equal(audit.profile.measured.coverage, 365);
  // The measured year leaves the audit with the bill, so the page can build the
  // background and the year plan from the same numbers the report priced.
  assert.equal(model.measuredYear, null);
  assert.deepEqual(audit.measuredYear.kwhPerSlot, audit.kwhPerSlot);
});
