'use strict';

/**
 * Plays the example in `examples/private-media` in a real browser, while addresses expire and accounts
 * lose access. The site and its bucket are two origins on this computer. Nothing leaves it.
 *
 * Run after building the packages. Needs Playwright's Chromium. Wired into CI via
 * `.github/workflows/test.yml`. An argument runs only the checks with that text in their name.
 */

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { runChecks } = require('./run-checks.cjs');

const ROOT = join(__dirname, '..');
const CORE = join(ROOT, 'packages/lightbird/dist');
/** What must not show up in errors, logs and diagnostics. */
const PRIVATE = /https?:|X-Amz|accounts\/|film\.mp4|\.m3u8|\.m4s|session=|DEMO[0-9A-F]{16}/;
/** A file plays in the video element, a stream in hls.js. */
const KINDS = [['file', 'Harbour (one file)', 'harbour'], ['stream', 'Lecture (stream)', 'lecture']];
/** A time that no player has loaded ahead of its start. */
const FAR = 110;

async function main() {
  const { startDemo } = await import(pathToFileURL(join(ROOT, 'examples/private-media/demo/site.mjs')).href);
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required'],
  });

  const checks = [];
  /** Each check has a site, a bucket, a clock and a browser profile of its own. */
  const check = (name, run) => {
    if (process.argv[2] && !name.includes(process.argv[2])) return;
    checks.push([name, async () => {
      const log = [];
      const site = await startDemo({ log: entry => log.push(entry) });
      try {
        const context = await browser.newContext();
        await run({ site, context, log, page: await openSite(context, site) });
        await context.close();
        console.log(`ok  ${name}`);
      } finally {
        await site.close();
      }
    }]);
  };

  async function openSite(context, site) {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.messages = [];
    page.on('console', message => page.messages.push(message.text()));
    page.on('pageerror', error => page.messages.push(`uncaught: ${error.message}`));
    // Only for the check of the diagnostics. The site itself does not serve them.
    await page.route(`${site.url}/core/*`, route => route.fulfill({
      contentType: 'text/javascript', body: readFileSync(join(CORE, new URL(route.request().url()).pathname.slice(6))),
    }));
    await page.goto(site.url);
    await page.waitForFunction(() => customElements.get('lightbird-player'));
    await page.evaluate(() => {
      window.player = document.querySelector('lightbird-player');
      window.video = window.player.mediaElement;
      window.failures = [];
      window.player.addEventListener('error', ({ detail }) => window.failures.push(detail));
      window.player.muted = true;
      window.player.autoplay = true;
    });
    return page;
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
  const signIn = async (page, name) => {
    await button(page, `Sign in as ${name}`).click();
    await page.getByText(`Signed in as ${name.toLowerCase()}`).waitFor();
  };
  const plays = (page, from) => page.waitForFunction(start => {
    const { video } = window;
    return !video.paused && !video.seeking && video.readyState >= 3 && video.videoWidth && video.currentTime > start + 0.3 && video.currentTime < start + 5;
  }, from);
  const says = (page, text) => page.locator('#message').filter({ hasText: text }).waitFor();
  const failed = async page => {
    await page.waitForFunction(() => window.failures.length);
    const failures = await page.evaluate(() => window.failures);
    assert.doesNotMatch(JSON.stringify(failures), PRIVATE);
    return failures.at(-1).playbackError;
  };
  const jump = (page, seconds) => page.evaluate(time => { window.video.currentTime = time; }, seconds);
  const refused = site => site.store.requests.filter(({ status }) => status === 403).length;
  const addresses = log => log.filter(({ kind }) => kind === 'address').map(({ outcome }) => outcome);
  const start = async (page, title) => {
    await signIn(page, 'Ana');
    await button(page, title).click();
    await plays(page, 0);
  };

  for (const [kind, title, id] of KINDS) {
    check(`${kind}: plays, seeks, and goes on when its address expires`, async ({ page, site, log }) => {
      await start(page, title);
      await jump(page, 20);
      await plays(page, 20);
      assert.equal(refused(site), 0);
      await page.evaluate(() => { window.video.playbackRate = 1.5; });
      site.expireAddresses();
      await jump(page, FAR);
      await plays(page, FAR);
      assert(refused(site) > 0, 'the old address was refused');
      assert.deepEqual(addresses(log), ['ok', 'ok']);

      // Again, as in a long film, and with a viewer who has paused.
      await page.evaluate(() => window.video.pause());
      site.expireAddresses();
      await jump(page, 75);
      await page.waitForFunction(() => !window.video.seeking && window.video.readyState >= 3);
      assert.deepEqual(addresses(log), ['ok', 'ok', 'ok']);
      const { time, ...after } = await page.evaluate(() => {
        const { video, failures } = window;
        return { time: video.currentTime, paused: video.paused, rate: video.playbackRate, failures };
      });
      assert(Math.abs(time - 75) < 0.1, `it is at ${time}`);
      assert.deepEqual(after, { paused: true, rate: 1.5, failures: [] });
      assert.equal(await page.locator('#message').textContent(), '');
    });

    check(`${kind}: a sign-in that ends stops it, and it goes on after the next one`, async ({ page, site, log }) => {
      await start(page, title);
      site.endSessions('ana');
      // An address works until it expires, whatever happens to the account.
      assert.equal(refused(site), 0);
      site.expireAddresses();
      await jump(page, FAR);
      await says(page, 'Your sign-in has ended');
      assert.equal((await failed(page)).retryable, true);
      assert.equal(await page.locator('#player-error').textContent(), 'Your sign-in has ended. Sign in again to go on.');
      assert.deepEqual(addresses(log), ['ok', 'signed_out']);
      await signIn(page, 'Ana');
      await plays(page, FAR);
      assert.equal(await page.locator('#message').textContent(), '');
    });

    check(`${kind}: access that was taken away is final`, async ({ page, site, log }) => {
      await start(page, title);
      site.removeMedia(id);
      site.expireAddresses();
      await jump(page, FAR);
      await says(page, 'You do not have access');
      // The video element does not say that a request was refused, so a file is merely unavailable to it.
      assert.equal((await failed(page)).code, kind === 'file' ? 'unavailable' : 'authorization');
      await page.waitForTimeout(300);
      assert.deepEqual(addresses(log), ['ok', 'not_found']);
    });

    check(`${kind}: the next account in the same browser gets nothing of the last one`, async ({ page, site, context }) => {
      const used = [];
      const answers = [];
      page.on('request', request => { if (/\/address|X-Amz-|\/playlist\//.test(request.url())) used.push(request.url()); });
      page.on('response', response => { if (used.includes(response.url())) answers.push(response.headers()['cache-control']); });
      await start(page, title);
      await button(page, 'Sign out').click();
      await page.getByText('Signed out').waitFor();
      assert.equal(await page.evaluate(() => window.player.getAttribute('src')), null);
      await signIn(page, 'Ben');
      assert.equal(await button(page, title).count(), 0);
      assert(answers.length > 1 && answers.every(value => value === 'private, no-store'), answers.join());

      const status = url => page.evaluate(address => fetch(address, { cache: 'force-cache' }).then(response => response.status), url);
      const own = used.filter(url => url.startsWith(site.url));
      for (const url of own) assert.equal(await status(url), 404, 'an address of the site is for one account');
      const signed = used.find(url => url.startsWith(site.store.url));
      assert.equal(await status(signed), 200, 'a signed address works for whoever has it, until it expires');
      site.expireAddresses();
      assert.equal(await status(signed), 403, 'and the browser kept no copy');
      assert.equal((await context.cookies()).filter(({ httpOnly }) => !httpOnly).length, 0);
    });

    check(`${kind}: the bucket gets no cookie and no address of the page`, async ({ page, site }) => {
      await start(page, title);
      const got = site.store.requests.filter(({ headers }) => headers['user-agent'].startsWith('Mozilla'));
      assert(got.length > 0);
      for (const { headers } of got) {
        assert.deepEqual([headers.cookie, headers.authorization, headers.referer, headers.origin], [undefined, undefined, undefined, site.url]);
      }
      if (kind === 'stream') return;
      // Without the rule of the page it would: this shows that the check can tell.
      await page.evaluate(() => {
        const { src } = window.video;
        window.player.requests = null;
        window.player.mediaId = '';
        window.player.src = `${src}#again`;
      });
      await plays(page, 0);
      assert.match(site.store.requests.at(-1).headers.cookie, /session=/);
    });

    check(`${kind}: errors, logs and diagnostics name no address, file or secret`, async ({ page, site, log }) => {
      await signIn(page, 'Ana');
      await page.evaluate(async () => {
        const { PlaybackDiagnostics } = await import('/core/diagnostics.js');
        window.diagnostics = new PlaybackDiagnostics();
        window.diagnostics.start(window.video, { backend: 'native', network: true });
      });
      await button(page, title).click();
      await plays(page, 0);
      site.removeMedia(id);
      site.expireAddresses();
      await jump(page, FAR);
      await failed(page);
      const report = await page.evaluate(() => JSON.stringify(window.diagnostics.export()));
      assert(report.length > 200);
      assert.doesNotMatch(report, PRIVATE);
      assert(log.length > 1);
      assert.doesNotMatch(JSON.stringify(log), PRIVATE);
      // The browser itself writes failed requests to its console, with their address. The page cannot stop that.
      assert.doesNotMatch(page.messages.filter(text => !/^Failed to load resource/.test(text)).join('\n'), PRIVATE);
    });
  }

  check('a viewer who is signed out, or opens media of somebody else, is told so', async ({ page, site, log }) => {
    const open = id => page.evaluate(async name => {
      const { playPrivateMedia } = await import('/private-player.js');
      const outcomes = [];
      await playPrivateMedia(window.player, outcome => outcomes.push(outcome)).open(name);
      return outcomes;
    }, id);
    assert.deepEqual(await open('harbour'), [null, 'signed_out']);
    await signIn(page, 'Ben');
    assert.deepEqual(await open('harbour'), [null, 'no_access']);
    assert.deepEqual(await open('https://elsewhere.test/film.mp4'), [null, 'no_access']);
    assert.deepEqual(addresses(log), ['signed_out', 'not_found', 'not_found']);
    assert.equal(site.store.requests.length, 0);
  });

  check('a message goes once the video loads again', async ({ page, site }) => {
    await start(page, 'Lecture (stream)');
    let fail = true;
    await page.route('**/address', route => fail ? route.fulfill({ status: 502, body: '{}' }) : route.continue());
    site.expireAddresses();
    await jump(page, FAR);
    await says(page, 'cannot be opened right now');
    await failed(page);
    fail = false;
    await page.evaluate(() => window.player.retry());
    await page.waitForFunction(() => !document.getElementById('message').textContent && window.video.readyState >= 3);
  });

  check('a late answer about the last account changes nothing', async ({ page }) => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    let count = 0;
    await page.route('**/api/library', async route => {
      const response = await route.fetch();
      if (++count === 1) await held;
      await route.fulfill({ response });
    });
    await button(page, 'Sign in as Ana').click();
    await page.waitForResponse(response => response.url().endsWith('/demo/sign-in/ana'));
    while (!count) await page.waitForTimeout(20);
    await signIn(page, 'Ben');
    await button(page, 'Garden (one file)').click();
    await plays(page, 0);
    const late = page.waitForResponse('**/api/library');
    release();
    await late;
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#account').textContent(), 'Signed in as ben');
    assert(await page.evaluate(() => window.player.getAttribute('src')), 'the video stays open');
  });

  check('a page of another site can read neither the site nor the bucket', async ({ page, site, context }) => {
    const signed = page.waitForRequest(request => request.url().startsWith(site.store.url));
    await start(page, 'Lecture (stream)');
    const elsewhere = createServer((_, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Elsewhere</title>'));
    await new Promise(resolve => { elsewhere.listen(0, '127.0.0.1', resolve); });
    try {
      const other = await context.newPage();
      await other.goto(`http://127.0.0.1:${elsewhere.address().port}`);
      const reads = (from, url) => from.evaluate(async address => {
        const read = credentials => fetch(address, { credentials }).then(() => true, () => false);
        return [await read('omit'), await read('include')];
      }, url);
      const address = (await signed).url();
      // The site can read the bucket without cookies, so the check can tell.
      assert.deepEqual(await reads(page, address), [true, false], 'the bucket, from the site');
      assert.deepEqual(await reads(other, address), [false, false], 'the bucket');
      assert.deepEqual(await reads(other, `${site.url}/api/media/lecture/address`), [false, false], 'the site');
    } finally {
      elsewhere.closeAllConnections();
      await new Promise(resolve => { elsewhere.close(resolve); });
    }
  });

  try {
    assert(checks.length, `no check has "${process.argv[2]}" in its name`);
    await runChecks(checks, 3);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error.message, error.cause ?? '');
  process.exitCode = 1;
});
