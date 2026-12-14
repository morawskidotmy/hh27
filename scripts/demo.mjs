#!/usr/bin/env node
/**
 * Rehearse the five-minute demo: perform the beats of `docs/DEMO.md` in a
 * headless browser and read every figure the script quotes.
 *
 *   npm run demo
 *
 * Needs Playwright and a Chromium it can launch, neither of which the product
 * uses: the page has no dependencies at all. Install them once with
 *
 *   npm i --no-save playwright && npx playwright install chromium
 *
 * The walk blocks every request but the page's own, so the card is the bundled
 * day and the figures are the ones the script promises, with or without a
 * network.
 */

import { readFile } from 'node:fs/promises';

import { DEMO_FIGURES, missingFromScript, startDemoServer, walkDemo } from './lib/demo.mjs';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is not installed. Install it with:');
  console.error('  npm i --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

const server = await startDemoServer();
let browser;

try {
  browser = await chromium.launch();
} catch (error) {
  server.stop();
  console.error(`No browser to launch: ${String(error.message).split('\n')[0]}`);
  console.error('Install one with: npx playwright install chromium');
  process.exit(1);
}

try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const record = await walkDemo(page, server.url);
  const figures = Object.entries(DEMO_FIGURES);
  const moved = figures.filter(([, [source, expected]]) => !record[source]?.includes(expected));

  console.log(`Przesuń Prąd — demo rehearsal on ${server.url}\n`);
  for (const [label, [, expected]] of figures) console.log(`${label.padEnd(32)} ${expected}`);

  if (moved.length > 0) {
    console.error(`\n${moved.length} figure(s) moved since the script was written:`);
    for (const [label, [source, expected]] of moved) {
      console.error(`  ${label}\n    script: ${expected}\n    page:   ${record[source] ?? '(missing)'}`);
    }
    process.exitCode = 1;
  } else {
    console.log(`\nAll ${figures.length} figures match the page.`);
  }

  const missing = missingFromScript(await readFile(new URL('../docs/DEMO.md', import.meta.url), 'utf8'));
  if (missing.length > 0) {
    console.error(`\ndocs/DEMO.md does not carry ${missing.length} of them:`);
    for (const { label, expected } of missing) console.error(`  ${label}: ${expected}`);
    process.exitCode = 1;
  } else {
    console.log('docs/DEMO.md carries every one.');
  }

  if (record.pageErrors !== '') {
    console.error(`\nThe page threw: ${record.pageErrors}`);
    process.exitCode = 1;
  }
  if (record.pageWidth !== '390') {
    console.error(`\nThe page is ${record.pageWidth} px wide on a 390 px screen.`);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.stop();
}
