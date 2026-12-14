/**
 * The command-line flags both scripts accept, in one place.
 *
 * `npm run audit` and `npm run plan` describe the same household, so a flag
 * spelled one way in one script and another way in the other would make the two
 * numbers incomparable. The names are the questionnaire's, in kebab case, and the
 * defaults are the flat of four from `docs/CONCEPT.md`.
 */

import { DEFAULT_ANSWERS, normalizeAnswers } from '../../src/lib/profile.js';

/**
 * @param {string[]} args process.argv.slice(2)
 * @returns {{answers: import('../../src/lib/profile.js').Answers, operator: string, phases: 'singlePhase'|'threePhase', targetKwh: number|null, fuseKw: number|null}}
 */
export function answersFromArgs(args) {
  const flag = (name, fallback) => {
    const at = args.indexOf(`--${name}`);
    return at === -1 ? fallback : args[at + 1];
  };

  const phases = flag('phases', 'single');
  if (phases !== 'single' && phases !== 'three') {
    console.error('--phases needs "single" or "three"');
    process.exit(1);
  }

  const appliances = flag('appliances', null);
  const answers = normalizeAnswers({
    people: Number(flag('people', DEFAULT_ANSWERS.people)),
    building: flag('building', DEFAULT_ANSWERS.building),
    heating: flag('heating', DEFAULT_ANSWERS.heating),
    hotWater: flag('hot-water', DEFAULT_ANSWERS.hotWater),
    cooking: flag('cooking', DEFAULT_ANSWERS.cooking),
    appliances: appliances === null ? DEFAULT_ANSWERS.appliances : appliances.split(',').map((id) => id.trim()).filter(Boolean),
    car: flag('car', DEFAULT_ANSWERS.car),
    pvKwp: Number(flag('pv', DEFAULT_ANSWERS.pvKwp)),
  });

  const scale = flag('kwh', null);
  const targetKwh = scale === null ? null : Number(scale);
  if (targetKwh !== null && (!Number.isFinite(targetKwh) || targetKwh <= 0)) {
    console.error('--kwh needs a positive number');
    process.exit(1);
  }

  const fuse = flag('fuse', null);
  const fuseKw = fuse === null ? null : Number(fuse);
  if (fuseKw !== null && (!Number.isFinite(fuseKw) || fuseKw <= 0)) {
    console.error('--fuse needs a positive number of kW');
    process.exit(1);
  }

  return {
    answers,
    operator: flag('operator', 'tauron'),
    phases: phases === 'three' ? 'threePhase' : 'singlePhase',
    targetKwh,
    fuseKw,
  };
}

/**
 * Polish number with two decimals, grouped, and a normal space as the separator.
 *
 * @param {number} value
 * @returns {string}
 */
export function pln(value) {
  return new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' })
    .format(value)
    .replace(/\u00a0/g, ' ');
}

/**
 * @param {number} value
 * @returns {string}
 */
export function whole(value) {
  return new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0, useGrouping: 'always' }).format(value).replace(/\u00a0/g, ' ');
}
