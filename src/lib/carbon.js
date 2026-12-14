/**
 * How dirty the Polish grid is in a given quarter-hour, from what is running.
 *
 * The mix moves as much as the price does. On 2025-06-30 at noon the grid ran
 * at 295 g CO2eq/kWh; on 2025-01-15 at 20:45 it reached 905. A wash moved from
 * the evening into the solar hours is cleaner as well as cheaper, and the
 * planner needs a number per slot to trade the two against each other.
 *
 * The number is an **estimate**, and every surface that shows it says so (see
 * `docs/DECISIONS.md`). It is the average intensity of the electricity
 * generated in that slot: the sum of each source's output times its lifecycle
 * emission factor, divided by the output of every source counted. It is not the
 * marginal plant that would have ramped if the load had not moved, and
 * arXiv:2504.07248 is why that distinction is stated rather than hidden.
 *
 * The factors are lifecycle CO2eq per kWh: they include the fuel chain and the
 * construction of the plant, which is what "the emissions of a kWh" means for a
 * household comparing two hours. Each row names the table it came from. Coal
 * gets two rows because it is half of Polish generation and lignite is
 * materially worse than hard coal, which the IPCC's single "Coal - PC" row
 * cannot express.
 *
 * Two series only the 2026 mixes carry get the same treatment as their 2025
 * neighbours: offshore wind a lifecycle median of its own, and a grid battery
 * zero, because the energy it discharges was bought at the charging slot, where
 * its emissions are counted. `PLAN.md` carried that as an open question until a
 * 2026 day was needed for the plan screen; the answer is here and in the tests.
 */

import { parseDenseCsv, serializeDenseCsv } from './series.js';

/** Value column of the bundled carbon file. */
export const CARBON_COLUMN = 'co2_g_per_kwh';

/** The bundled carbon file's format. */
export const CARBON_FILE = {
  column: CARBON_COLUMN,
  label: 'carbon intensity',
  title: [
    'Przesuń Prąd: szacowana intensywność emisji energii elektrycznej, Polska, co 15 minut, g CO₂eq/kWh',
    'Dense series: one value per row, no timestamps. Slot i starts at',
    'start-utc + i * step-minutes. Local time is Europe/Warsaw.',
  ],
};

/**
 * One fuel or technology: its lifecycle emission factor and the table it came
 * from.
 *
 * @typedef {object} EmissionFactor
 * @property {number} factor   g CO2eq per kWh, lifecycle
 * @property {string} source   the published table this value is quoted from
 */

/**
 * Every generation source energy-charts reports for Poland, with its factor.
 * A source missing from this table is refused rather than skipped, so a new
 * fuel in the upstream data cannot silently leave the sum.
 *
 * @type {Record<string, EmissionFactor>}
 */
export const EMISSION_FACTORS = {
  fossil_hard_coal: {
    factor: 1001,
    source: 'UNECE 2021, Life Cycle Assessment of Electricity Generation Options, §3.1: hard coal PC, 39% net efficiency',
  },
  fossil_brown_coal_lignite: {
    factor: 1093,
    source: 'UNECE 2021, §3.1: lignite, 38% net efficiency',
  },
  fossil_gas: {
    factor: 490,
    source: 'IPCC AR5 WGIII Annex III, table A.III.2: gas, combined cycle, median',
  },
  fossil_oil: {
    factor: 700,
    source: 'IPCC AR5 Annex III, as the other-fossil median quoted by Ember (2024)',
  },
  fossil_coal_derived_gas: {
    factor: 700,
    source: 'IPCC AR5 Annex III, other fossil median: coke-oven gas sits between gas and coal',
  },
  others: {
    factor: 700,
    source: 'IPCC AR5 Annex III, other fossil median quoted by Ember (2024); waste and process gas',
  },
  biomass: {
    factor: 230,
    source: 'IPCC AR5 Annex III, table A.III.2: dedicated biomass, median',
  },
  other_renewables: {
    factor: 38,
    source: 'IPCC AR5 Annex III, table A.III.2: geothermal median, the closest "other renewable" row',
  },
  wind_onshore: {
    factor: 11,
    source: 'IPCC AR5 Annex III, table A.III.2: wind onshore, median',
  },
  wind_offshore: {
    factor: 12,
    source: 'IPCC AR5 Annex III, table A.III.2: wind offshore, median',
  },
  solar: {
    factor: 48,
    source: 'IPCC AR5 Annex III, table A.III.2: utility-scale PV, median',
  },
  hydro_run_of_river: {
    factor: 24,
    source: 'IPCC AR5 Annex III, table A.III.2: hydropower, median',
  },
  hydro_water_reservoir: {
    factor: 24,
    source: 'IPCC AR5 Annex III, table A.III.2: hydropower, median',
  },
  hydro_pumped_storage: {
    factor: 0,
    source: 'pumped storage: the energy was bought at the charging slot, where its emissions are counted',
  },
  battery: {
    factor: 0,
    source: 'grid battery discharge: the energy was bought at the charging slot, where its emissions are counted',
  },
};

/**
 * Series in the same response that are not generation, and must not enter the
 * sum. Each carries the reason, so a reader of a wrong number can find the
 * assumption that produced it.
 *
 * @type {Record<string, string>}
 */
export const NOT_GENERATION = {
  load: 'demand, not supply',
  residual_load: 'derived: load minus wind and solar, not a source',
  renewable_share_of_load: 'a share in per cent, not megawatts',
  renewable_share_of_generation: 'a share in per cent, not megawatts',
  cross_border_electricity_trading: 'net imports; the neighbouring mix is not in this file',
  hydro_pumped_storage_consumption: 'consumption, and its emissions sit at the charging slot',
  battery_consumption: 'charging a grid battery, and its emissions sit at the charging slot',
};

/**
 * Carbon intensity of one quarter-hour, in g CO2eq/kWh.
 *
 * @param {Record<string, number>} mix one slot of generation, in MW, keyed by source
 * @returns {number}
 */
export function carbonIntensity(mix) {
  let emitted = 0; // MW x g CO2eq/kWh, which is proportional to t CO2 per hour
  let generated = 0; // MW

  for (const [id, mw] of Object.entries(mix)) {
    const entry = EMISSION_FACTORS[id];
    if (entry === undefined) {
      if (NOT_GENERATION[id] !== undefined) continue;
      throw new Error(`no emission factor for "${id}": decide what it is before summing`);
    }
    if (!Number.isFinite(mw)) throw new Error(`"${id}" is not a number: ${mw}`);
    if (mw < 0) throw new Error(`"${id}" is negative (${mw} MW), so this is not a generation series`);
    emitted += mw * entry.factor;
    generated += mw;
  }

  if (generated <= 0) throw new Error('no generation in the mix');
  return emitted / generated;
}

/**
 * @param {string} text
 * @returns {import('./series.js').DenseSeries}
 */
export function parseCarbonCsv(text) {
  return parseDenseCsv(text, CARBON_FILE);
}

/**
 * @param {import('./series.js').DenseSeries} series
 * @param {string[]} [notes]
 * @returns {string}
 */
export function serializeCarbonCsv(series, notes = []) {
  return serializeDenseCsv(series, CARBON_FILE, notes);
}

/**
 * The comment lines that record how the file was computed. They go into the
 * file itself, next to the factors, so the method travels with the numbers
 * instead of living only in a document that can fall out of date.
 *
 * @returns {string[]}
 */
export function describeMethod() {
  const factors = Object.entries(EMISSION_FACTORS).map(
    ([id, { factor, source }]) => `factor ${id}: ${factor} (${source})`,
  );
  const ignored = Object.entries(NOT_GENERATION).map(
    ([id, why]) => `not counted ${id}: ${why}`,
  );
  return [
    'method: intensity = sum(MW x factor) / sum(MW) over the sources below, per quarter-hour',
    'method: average lifecycle intensity of the generation in the slot, not the marginal plant',
    'method: net imports are excluded, so this is the domestic mix',
    ...factors,
    ...ignored,
  ];
}
