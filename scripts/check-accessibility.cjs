'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { source } = require('axe-core');

const baseURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function scan(page, label) {
  const { violations } = await page.evaluate(
    (tags) => window.axe.run({ runOnly: { type: 'tag', values: tags } }),
    wcagTags,
  );
  if (!violations.length) {
    console.log(`PASS accessibility ${label}`);
  }
  return violations.flatMap(({ id, help, nodes }) =>
    nodes.map(({ target, failureSummary }) =>
      `${label} [${id}] ${help}\n  ${target.join(' → ')}\n  ${failureSummary}`,
    ),
  );
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  const failures = [];
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const docs = await page.goto(new URL('/docs', baseURL).href);
    assert.equal(docs.status(), 200, '/docs response');
    await page.addScriptTag({ content: source });
    failures.push(...await scan(page, '/docs'));

    const playground = await page.goto(new URL('/playground', baseURL).href);
    assert.equal(playground.status(), 200, '/playground response');
    await page.addScriptTag({ content: source });
    failures.push(...await scan(page, '/playground (React)'));

    const integration = page.getByRole('group', { name: 'Integration target' });
    await integration.getByRole('button', { name: 'Web Component' }).click();
    await integration.getByRole('button', { name: 'Web Component', pressed: true }).waitFor();
    await page.locator('lightbird-player').getByRole('button', { name: 'Play', exact: true }).waitFor();
    const fileInput = page.getByLabel('Drop or browse a video');
    await page.getByRole('button', { name: 'Big Buck Bunny', exact: true }).press('Shift+Tab');
    assert(await fileInput.evaluate((input) => document.activeElement === input), 'The file input accepts keyboard focus');
    failures.push(...await scan(page, '/playground (Web Component)'));
  } finally {
    await browser.close();
  }
  assert.equal(failures.length, 0, failures.join('\n'));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
