import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { DEMO_FIGURES, missingFromScript, startDemoServer, walkDemo } from '../scripts/lib/demo.mjs';

const scriptUrl = new URL('../docs/DEMO.md', import.meta.url);

test('the demo script carries every figure the walk reads', async () => {
  const missing = missingFromScript(await readFile(scriptUrl, 'utf8'));

  assert.deepEqual(
    missing,
    [],
    `docs/DEMO.md is missing: ${missing.map(({ label, expected }) => `${label} ("${expected}")`).join(', ')}`,
  );
});

/**
 * The browser half of the check. A clean clone has no browser and no reason to
 * get one — the product has no dependencies — so this skips with the reason
 * instead of failing the suite; `npm run demo` is the strict version.
 */
test('the demo beats hold in a browser', async (t) => {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    t.skip('playwright is not installed; npm run demo needs it');
    return;
  }

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    t.skip(`no browser to launch: ${String(error.message).split('\n')[0]}`);
    return;
  }

  const server = await startDemoServer();
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const record = await walkDemo(page, server.url);

    assert.equal(record.pageErrors, '', 'the page threw while the demo ran');
    assert.equal(record.pageWidth, '390', 'the page is wider than a 390 px phone');

    for (const [label, [source, expected]] of Object.entries(DEMO_FIGURES)) {
      assert.ok(
        record[source]?.includes(expected),
        `${label}: expected "${expected}" in "${record[source] ?? '(missing)'}"`,
      );
    }
  } finally {
    await browser.close();
    server.stop();
  }
});
