import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * The terminal half of the product, run as a reader runs it.
 *
 * `npm run plan` is quoted in `PLAN.md` and in the README, and it is the way a
 * number is checked without trusting the screen. The modules under it are
 * covered by their own tests, but the script itself is not: when the metered
 * background landed, the plain run threw on `Object.entries(null)` and nothing
 * noticed, because a suite that imports the library never starts the CLI. These
 * two runs are the cheapest guard that the documented command still prints the
 * documented year — with the model, and with the sample export whose usual hours
 * the plan has to read.
 */

const root = fileURLToPath(new URL('..', import.meta.url));

/** `node scripts/plan.mjs <args>`, as `npm run plan -- <args>` runs it. */
async function plan(args = []) {
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/plan.mjs', ...args], { cwd: root });
  return stdout;
}

test('npm run plan prints the year for a household known from its answers', async () => {
  const out = await plan();

  assert.match(out, /Plan na rok 2025, ceny PSE co kwadrans, 365 dni\./);
  assert.match(out, /Bez planu: 380 kWh, szczyt 2,64 kW, bez przekroczenia przyłącza/);
  // The baseline is the model's evening, and the sentence says so.
  assert.match(out, /Emisja cykli \(szacunek z miksu wytwórczego\): 272 kg wieczorem, 197 kg z planem — 75,1 kg mniej, 28%\./);
  assert.match(out, /Ceny Dynamiczne · sieć G11\s+731,94\s+526,87\s+205,07/);
});

test('npm run plan -- --meter measures against the household\'s own hours', async () => {
  const out = await plan(['--meter', 'src/data/meter-sample.csv']);

  assert.match(out, /pralka zwykle o 07:00, zmywarka zwykle o 20:00/);
  // The meter runs the wash in the morning, so the baseline is the cheaper and
  // cleaner one, and the plan is worth less against it.
  assert.match(out, /Bez planu: 380 kWh, szczyt 2,14 kW, bez przekroczenia przyłącza/);
  assert.match(out, /Emisja cykli \(szacunek z miksu wytwórczego\): 262 kg o zwykłych godzinach, 197 kg z planem/);
  assert.match(out, /Ceny Dynamiczne · sieć G11\s+688,32\s+526,87\s+161,45/);
});
