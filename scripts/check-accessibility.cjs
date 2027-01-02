'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { source } = require('axe-core');
const { runChecks } = require('./run-checks.cjs');

const baseURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const fixture = readFileSync(join(__dirname, '../apps/web/__tests__/fixtures/responsive.webm'));
const controlOrder = [
  'Seek', 'Previous video', 'Play', 'Next video', 'Mute', 'Volume',
  'Subtitles', 'Playback speed', 'Settings', 'Fullscreen',
];

async function scan(page, label) {
  // Reduced motion leaves transitions of 1 ms. Until they have run, axe sees the colours from before.
  await page.evaluate(async () => {
    const running = () => document.getAnimations().filter(({ playState, effect }) =>
      playState === 'running' && Number.isFinite(effect.getComputedTiming().endTime));
    while (running().length) await Promise.allSettled(running().map(({ finished }) => finished));
  });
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

/** Keyboard, focus, announcement, and caption checks on the React player with a video loaded. */
async function checkReactPlayer(browser, failures) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const video = page.locator('.lb-video-surface video');
  const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
  const waitForFocus = (label) => page.waitForFunction(
    (expected) => document.activeElement?.getAttribute('aria-label') === expected, label,
  );
  const waitForAnnouncement = (pattern) => page.waitForFunction(
    (source) => new RegExp(source).test(document.querySelector('[data-testid="lb-announcer"]').textContent.trim()),
    pattern.source,
  );
  // A popover fades in. Until it is opaque, axe does not count it as an open
  // dialog and reports the page behind it, which is hidden on purpose.
  const opened = async (dialog) => {
    await dialog.waitFor();
    // An animation that is cancelled, as when the popover is placed anew, rejects and may be replaced.
    await dialog.evaluate(async (element) => {
      const running = () => element.getAnimations().filter(({ playState }) => playState === 'running');
      while (running().length) await Promise.allSettled(running().map(({ finished }) => finished));
    });
  };
  // Reach a control the way a keyboard user does, so it has keyboard focus.
  const tabTo = async (label) => {
    await page.getByRole('slider', { name: 'Seek' }).focus();
    for (let presses = 0; presses < controlOrder.length; presses++) {
      if (await focusedLabel() === label) return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`Tab never reached the ${label} control`);
  };

  const home = await page.goto(baseURL);
  assert.equal(home.status(), 200, '/ response');
  const controls = page.locator('.lb-controls');
  assert.equal(await controls.evaluate((element) => element.inert), true, 'Empty player controls are inert');
  assert.equal(await controls.locator('button').first().evaluate((button) => {
    button.focus();
    return document.activeElement === button;
  }), false, 'Empty player controls cannot receive keyboard focus');
  await page.locator('input[aria-label="Open video files"]').setInputFiles({
    name: 'Sample.webm', mimeType: 'video/webm', buffer: fixture,
  });
  await page.waitForFunction(() => document.querySelector('.lb-video-surface video').readyState >= 2);
  await video.evaluate((el) => { el.pause(); el.currentTime = 0; });
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
  assert.equal(await controls.evaluate((element) => element.inert), false, 'Loading a video enables the controls');
  await page.addScriptTag({ content: source });
  failures.push(...await scan(page, '/ (React player, video loaded)'));

  // Every control is a Tab stop, in reading order.
  await page.getByRole('slider', { name: 'Seek' }).focus();
  const order = [];
  for (let presses = 0; presses <= controlOrder.length; presses++) {
    const label = await page.evaluate(() => {
      const element = document.activeElement;
      return element?.closest('.lb-controls') ? element.getAttribute('aria-label') : null;
    });
    if (label === null) break;
    order.push(label);
    await page.keyboard.press('Tab');
  }
  assert.deepEqual(order, controlOrder, 'React player control Tab order');

  // Space belongs to the button that has keyboard focus. Letter shortcuts still work there.
  await tabTo('Mute');
  await page.keyboard.press('Space');
  assert.deepEqual(await video.evaluate((el) => [el.muted, el.paused]), [true, true],
    'Space activates the focused Mute button and leaves playback alone');
  await page.keyboard.press('m');
  assert.equal(await video.evaluate((el) => el.muted), false, 'M works while a button has focus');

  // One arrow press on a focused slider is one step, and it is not also a seek.
  await video.evaluate((el) => { el.volume = 0.5; });
  await page.waitForFunction(() => document.querySelector('.lb-volume [role="slider"]').getAttribute('aria-valuetext') === '50%');
  await tabTo('Volume');
  await page.keyboard.press('ArrowRight');
  const [level, position] = await video.evaluate((el) => [el.volume, el.currentTime]);
  assert(Math.abs(level - 0.55) < 0.001, `one arrow press is one volume step, got ${level}`);
  assert.equal(position, 0, 'an arrow key on the volume slider does not seek');
  // The slider's text follows the video on the next render, so wait for it.
  await page.waitForFunction(() => document.querySelector('.lb-volume [role="slider"]').getAttribute('aria-valuetext') === '55%');

  // The seek slider moves in useful steps and reports its position as text.
  const duration = await video.evaluate((el) => el.duration);
  await page.getByRole('slider', { name: 'Seek' }).focus();
  await page.keyboard.press('ArrowRight');
  const forward = Math.min(duration, 5);
  await page.waitForFunction(
    (expected) => Math.abs(document.querySelector('.lb-video-surface video').currentTime - expected) < 0.04, forward,
  );
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.querySelector('.lb-video-surface video').currentTime === 0);
  assert.match(await page.getByRole('slider', { name: 'Seek' }).getAttribute('aria-valuetext'), /^\d\d:\d\d of \d\d:\d\d$/);

  // Focus stays on the play button through play and pause.
  await tabTo('Play');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.lb-video-surface video').paused);
  await waitForFocus('Pause');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.lb-video-surface video').paused);
  await waitForFocus('Play');

  // Shortcuts pressed with nothing focused are announced.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('m');
  await waitForAnnouncement(/^Muted$/);
  await page.keyboard.press('m');
  await waitForAnnouncement(/^Unmuted$/);
  await page.keyboard.press('ArrowDown');
  await waitForAnnouncement(/^Volume 50%$/);
  await page.keyboard.press('Space');
  await waitForAnnouncement(/^Playing$/);
  await page.keyboard.press('Space');
  await waitForAnnouncement(/^Paused$/);
  await page.keyboard.press('l');
  await waitForAnnouncement(/^Loop on$/);

  // Settings: opens from the keyboard, passes axe while open, and returns focus.
  await tabTo('Settings');
  await page.keyboard.press('Enter');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await opened(settings);
  failures.push(...await scan(page, '/ (React player, Settings open)'));
  const loop = settings.getByRole('button', { name: 'Loop', exact: true });
  assert.equal(await loop.getAttribute('aria-pressed'), 'true', 'Loop reflects the shortcut');
  await loop.focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.querySelector('.lb-video-surface video').loop);
  assert.equal(await loop.getAttribute('aria-pressed'), 'false');
  await settings.getByRole('button', { name: 'A-B loop: set start', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'hidden' });
  await waitForFocus('Settings');

  // WebVTT cues reach the page as text.
  await page.locator('input[accept=".vtt,.srt,.ass,.ssa"]').setInputFiles({
    name: 'captions.vtt', mimeType: 'text/vtt',
    buffer: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nAccessible captions\n'),
  });
  await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
  const subtitles = page.getByRole('dialog', { name: 'Subtitles' });
  await opened(subtitles);
  await subtitles.getByRole('radio', { name: /captions/ }).click();
  failures.push(...await scan(page, '/ (React player, Subtitles open)'));
  await subtitles.getByRole('button', { name: 'Subtitle settings' }).press('Enter');
  await waitForFocus('Back to subtitles');
  failures.push(...await scan(page, '/ (React player, subtitle settings)'));
  await page.keyboard.press('Enter');
  const settingsButton = subtitles.getByRole('button', { name: 'Subtitle settings' });
  await settingsButton.waitFor();
  await page.waitForFunction((button) => document.activeElement === button, await settingsButton.elementHandle());
  await page.keyboard.press('Escape');
  await subtitles.waitFor({ state: 'hidden' });
  await video.evaluate((el) => { el.currentTime = 1; });
  await page.locator('.lb-video-surface').getByText('Accessible captions', { exact: true }).waitFor();
  console.log('PASS React player keyboard, focus, announcements, and captions');
  await page.close();
}

/** The pages around the player: axe, the skip link, and keys that belong to the page rather than the player. */
async function checkSiteShell(browser, failures) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const video = page.locator('.lb-video-surface video');
  // Sections further down appear as they scroll into view, so visit them before a scan.
  const scrollThrough = async () => {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let top = 0; top < height; top += 400) await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), top);
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  };

  const home = await page.goto(baseURL);
  assert.equal(home.status(), 200, '/ response');
  await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();

  // The skip link is the first Tab stop and leads past the navigation.
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content', exact: true });
  assert(await skip.evaluate((link) => document.activeElement === link), 'The skip link is the first Tab stop');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.hash === '#content');
  await page.keyboard.press('Tab');
  assert(await page.evaluate(() => Boolean(document.activeElement.closest('main'))), 'Tab after the skip link lands in the main content');
  assert.equal(await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link').count(), 4, 'navigation links');

  // With no video open, Space scrolls the page: the player has nothing to play.
  await page.evaluate(() => { document.activeElement.blur(); scrollTo({ top: 0, behavior: 'instant' }); });
  await page.keyboard.press('Space');
  await page.waitForFunction(() => scrollY > 0);
  // "?" is typed with Shift on most keyboards.
  await page.keyboard.press('Shift+?');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  await shortcuts.waitFor();
  await page.keyboard.press('Escape');
  await shortcuts.waitFor({ state: 'hidden' });

  await scrollThrough();
  await page.addScriptTag({ content: source });
  failures.push(...await scan(page, '/ (empty player, whole page)'));

  // With a video open, keys pressed on the page's own controls stay with those controls.
  await page.locator('input[aria-label="Open video files"]').setInputFiles({
    name: 'Sample.webm', mimeType: 'video/webm', buffer: fixture,
  });
  await page.waitForFunction(() => document.querySelector('.lb-video-surface video').readyState >= 2);
  await video.evaluate((el) => { el.pause(); el.currentTime = 0; });
  const sample = page.locator('main pre[tabindex="0"]').first();
  await sample.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await video.evaluate((el) => el.currentTime), 0, 'An arrow key on a focused code sample does not seek the video');
  const sync = page.getByRole('group', { name: 'Subtitle sync demo' });
  const offset = () => sync.locator('output').innerText();
  const start = await offset();
  await sync.getByRole('button', { name: 'Earlier', exact: true }).click();
  await page.waitForFunction((before) => document.querySelector('[aria-label="Subtitle sync demo"] output').innerText !== before, start);
  const clicked = await offset();
  await page.keyboard.press('Space');
  await page.waitForFunction((before) => document.querySelector('[aria-label="Subtitle sync demo"] output').innerText !== before, clicked);
  assert.equal(await video.evaluate((el) => el.paused), true, 'Space on a clicked page button does not start the video');
  console.log('PASS site shell skip link, page scrolling, shortcut help, and keys outside the player');

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileHome = await page.goto(baseURL);
  assert.equal(mobileHome.status(), 200, '/ response');
  await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
  await scrollThrough();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '/ fits the mobile viewport');
  await page.addScriptTag({ content: source });
  failures.push(...await scan(page, '/ (mobile, empty player, whole page)'));

  for (const [width, height] of [[1280, 720], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const guide = await page.goto(new URL('/mkv-player', baseURL).href);
    assert.equal(guide.status(), 200, '/mkv-player response');
    await page.locator('main details').evaluateAll((entries) => {
      for (const entry of entries) entry.open = true;
    });
    await scrollThrough();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `/mkv-player fits ${width}px`);
    await page.addScriptTag({ content: source });
    failures.push(...await scan(page, `/mkv-player (${width}x${height}, questions open)`));
  }
  await page.close();
}

async function checkDocsAndPlayground(browser, failures) {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const docs = await page.goto(new URL('/docs', baseURL).href);
  assert.equal(docs.status(), 200, '/docs response');
  await page.addScriptTag({ content: source });
  failures.push(...await scan(page, '/docs'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#api details').evaluateAll((entries) => {
    for (const entry of entries) entry.open = true;
  });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '/docs fits the mobile viewport');
  failures.push(...await scan(page, '/docs (mobile, expanded API reference)'));
  await page.setViewportSize({ width: 1280, height: 720 });

  const playground = await page.goto(new URL('/playground', baseURL).href);
  assert.equal(playground.status(), 200, '/playground response');
  await page.addScriptTag({ content: source });
  // The page opens on the Web Component. Once its player is up the page answers clicks,
  // and the React player is asked for before its scan.
  const integration = page.getByRole('group', { name: 'Integration target' });
  await integration.getByRole('button', { name: 'Web Component', pressed: true }).waitFor();
  await page.locator('lightbird-player').getByRole('button', { name: 'Play', exact: true }).waitFor();
  await integration.getByRole('button', { name: 'React', exact: true }).click();
  await integration.getByRole('button', { name: 'React', exact: true, pressed: true }).waitFor();
  await page.locator('main .lb-player').waitFor();
  failures.push(...await scan(page, '/playground (React)'));

  await integration.getByRole('button', { name: 'Web Component' }).click();
  await integration.getByRole('button', { name: 'Web Component', pressed: true }).waitFor();
  await page.locator('lightbird-player').getByRole('button', { name: 'Play', exact: true }).waitFor();
  const fileInput = page.getByLabel('Drop or browse a video');
  await page.getByRole('button', { name: 'Big Buck Bunny', exact: true }).press('Shift+Tab');
  assert(await fileInput.evaluate((input) => document.activeElement === input), 'The file input accepts keyboard focus');
  failures.push(...await scan(page, '/playground (Web Component)'));
  const player = page.locator('lightbird-player');
  await player.evaluate((element) => {
    element.setAttribute('role', 'region');
    element.setAttribute('aria-label', 'Demo player');
  });
  await page.getByRole('region', { name: 'Demo player' }).waitFor();
  const settings = player.getByRole('button', { name: 'Settings', exact: true });
  await settings.press('Enter');
  const dialog = player.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  assert.equal(await settings.getAttribute('aria-expanded'), 'true');
  const firstControl = dialog.getByRole('button').first();
  const lastControl = dialog.getByRole('button', { name: 'Reset display' });
  const isFocused = (locator) => locator.evaluate((element) => element.getRootNode().activeElement === element);
  assert(await isFocused(firstControl), 'Settings takes focus on open');
  await page.keyboard.press('Shift+Tab');
  assert(await isFocused(lastControl), 'Shift+Tab wraps to the last settings control');
  await page.keyboard.press('Tab');
  assert(await isFocused(firstControl), 'Tab wraps to the first settings control');
  failures.push(...await scan(page, '/playground (Web Component settings)'));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await settings.getAttribute('aria-expanded'), 'false');
  assert(await isFocused(settings), 'Escape returns focus to Settings');
  assert.equal(
    await player.getByRole('slider', { name: 'Volume' }).getAttribute('aria-valuetext'), '100%',
    'The Web Component volume slider reports a percentage',
  );
  await fileInput.setInputFiles({ name: 'Sample.webm', mimeType: 'video/webm', buffer: fixture });
  await page.waitForFunction(() => {
    const video = document.querySelector('lightbird-player')?.mediaElement;
    return video?.currentSrc.startsWith('blob:') && video.readyState >= 2;
  });
  const seek = player.getByRole('slider', { name: 'Seek' });
  await seek.focus();
  for (const [key, position] of [['ArrowRight', 5], ['Shift+ArrowRight', 8], ['PageDown', 0], ['End', 8], ['Home', 0]]) {
    await page.keyboard.press(key);
    const actual = await player.evaluate((element) => element.mediaElement.currentTime);
    assert(Math.abs(actual - position) < 0.04, `Web Component ${key} seeks to ${position}s, got ${actual}s`);
    assert.equal(await seek.getAttribute('aria-valuetext'), `0:0${position} of 0:08`);
  }
  assert(await isFocused(seek), 'Keyboard seeking keeps focus on the seek slider');
  console.log('PASS Web Component keyboard seek and value text');

  await player.evaluate((element) => {
    element.subtitles = [{ src: 'data:text/vtt,WEBVTT%0A%0A00:00.000 --> 00:07.000%0AHello', label: 'English', srclang: 'en' }];
  });
  const subtitles = player.getByRole('button', { name: 'Subtitles', exact: true });
  await subtitles.press('Enter');
  await player.getByRole('button', { name: 'English', exact: true }).press('Enter');
  await subtitles.press('Enter');
  const subtitleMenu = player.getByRole('dialog', { name: 'Subtitles' });
  await subtitleMenu.getByRole('button', { name: 'Subtitle settings' }).press('Enter');
  const back = subtitleMenu.getByRole('button', { name: 'Back to subtitles' });
  assert(await isFocused(back), 'The subtitle settings take the focus');
  await page.keyboard.press('Shift+Tab');
  assert(await isFocused(subtitleMenu.getByRole('button', { name: 'Reset style and position' })), 'Shift+Tab wraps in the subtitle settings');
  failures.push(...await scan(page, '/playground (Web Component subtitle settings)'));
  await page.keyboard.press('Escape');
  await subtitleMenu.waitFor({ state: 'hidden' });
  assert(await isFocused(subtitles), 'Escape returns focus to Subtitles');
  console.log('PASS Web Component subtitle settings');
  await page.close();
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  const failures = [];
  try {
    await runChecks([
      ['docs and playground', () => checkDocsAndPlayground(browser, failures)],
      ['React player', () => checkReactPlayer(browser, failures)],
      ['site shell', () => checkSiteShell(browser, failures)],
    ]);
  } finally {
    await browser.close();
  }
  assert.equal(failures.length, 0, failures.join('\n'));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
