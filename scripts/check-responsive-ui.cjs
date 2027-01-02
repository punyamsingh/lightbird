'use strict';

// Run against a development or production server. See README.md.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { runChecks } = require('./run-checks.cjs');
const baseURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const fixture = readFileSync(join(__dirname, '../apps/web/__tests__/fixtures/responsive.webm'));
const viewports = [[320, 568], [375, 667], [390, 844], [768, 1024], [1024, 768], [1440, 900], [844, 390]];

async function poll(check, message, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(message);
}
async function fits(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page overflow');
  const box = await page.locator('.lb-video-surface').boundingBox();
  assert(box.width > 0 && box.height > 0, 'video has no usable space');
}
async function bounded(locator, page) {
  const { width, height } = page.viewportSize();
  await poll(async () => {
    const box = await locator.boundingBox();
    return box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1;
  }, 'element outside viewport: ' + JSON.stringify(await locator.boundingBox()), 2000);
}
const navigation = page => page.getByRole('navigation', { name: 'Main navigation' });
const focusMode = page => page.evaluate(() => document.documentElement.dataset.focusMode === 'true');
// A click in the middle of the element reaches it: nothing floats over it.
async function uncovered(locator, message) {
  await poll(() => locator.evaluate(el => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return Boolean(hit) && el.contains(hit);
  }), message, 3000);
}
// Links and buttons of the page that an overflow-hidden ancestor cuts off. The page can fit
// its width and still lose a control this way, for example when text is enlarged.
async function clippedControls(page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  // Scroll through the page first, so sections that wait to be revealed are in place.
  for (let y = 0; y < height; y += 400) await page.evaluate(top => scrollTo({ top, behavior: 'instant' }), y);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(1000);
  return page.evaluate(() => {
    const cut = [];
    for (const control of document.querySelectorAll('main a[href], main button')) {
      if (control.closest('.lb-player, [aria-hidden="true"], [hidden]')) continue;
      const box = control.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      for (let parent = control.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
        if (!['hidden', 'clip'].includes(getComputedStyle(parent).overflowX)) continue;
        const frame = parent.getBoundingClientRect();
        if (box.left < frame.left - 1.5 || box.right > frame.right + 1.5) {
          cut.push((control.getAttribute('aria-label') || control.textContent).trim().slice(0, 40));
          break;
        }
      }
    }
    return cut;
  });
}
async function upload(page, count = 1) {
  const files = Array.from({ length: count }, (_, index) => ({
    name: `Video ${index + 1} with a long filename to exercise playlist truncation.webm`, mimeType: 'video/webm', buffer: fixture,
  }));
  const openVideo = page.getByRole('button', { name: 'Open video', exact: true });
  if (await openVideo.isVisible()) {
    const chooser = page.waitForEvent('filechooser');
    await openVideo.click();
    await (await chooser).setFiles(files);
  } else {
    await page.locator('input[aria-label="Open video files"]').setInputFiles(files);
  }
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
}

(async () => {
  await poll(async () => { try { return (await fetch(baseURL)).ok; } catch { return false; } }, 'Start the web server before running this check', 120000);
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  try {
    let sheetMarkup;
    await runChecks(viewports.map(([width, height]) => [`${width}x${height}`, async () => {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1024, isMobile: width < 640 });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(15000);
      await page.goto(baseURL);
      await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
      await poll(async () => (await page.locator('.lb-player').getAttribute('data-compact')) === String(width < 1024), 'layout did not settle');
      await fits(page);
      await bounded(page.getByRole('button', { name: 'Open video', exact: true }), page);
      // The site navigation floats over the stage. It must leave the player's actions free.
      await bounded(navigation(page), page);
      await uncovered(page.getByRole('button', { name: 'Open video', exact: true }), 'Open video is covered');
      await uncovered(page.getByRole('button', { name: 'Open URL', exact: true }), 'Open URL is covered');
      assert(!(await focusMode(page)), 'focus mode without a video');
      if (width < 1024) {
        await page.getByRole('button', { name: 'Open URL', exact: true }).click();
        await bounded(page.getByRole('dialog', { name: 'Playlist' }), page);
        assert(await page.getByRole('textbox', { name: 'Video URL' }).evaluate(el => el === document.activeElement), 'URL input not focused');
        if (width === 320) sheetMarkup = await page.getByRole('dialog', { name: 'Playlist' }).evaluate(el => el.outerHTML);
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: 'Playlist' }).waitFor({ state: 'hidden' });
        await poll(() => page.getByRole('button', { name: 'Open URL', exact: true }).evaluate(el => el === document.activeElement), 'focus not restored to Open URL');
      }
      await upload(page);
      await page.locator('video').evaluate(video => video.pause());
      if (width < 1024) {
        await page.locator('video').tap();
        assert(await page.locator('video').evaluate(el => el.paused), 'tap unexpectedly toggled playback');
      }
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('video').paused);
      // A playing video has the page to itself: the navigation steps aside.
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      await poll(() => focusMode(page), 'page did not step back for the playing video');
      await poll(() => navigation(page).evaluate(el => getComputedStyle(el).pointerEvents === 'none'), 'navigation stayed over the playing video');
      const video = await page.locator('video').elementHandle();
      // Rotation changes layout without replacing the video or resetting position.
      await page.locator('video').evaluate(video => { video.currentTime = 2; video.pause(); });
      await page.setViewportSize({ width: height, height: width });
      await poll(async () => (await page.locator('.lb-player').getAttribute('data-compact')) === String(height < 1024), 'rotation did not settle');
      assert(await video.evaluate(el => el === document.querySelector('video')), 'video replaced during rotation');
      assert(await page.locator('video').evaluate(el => el.currentTime >= 1.8), 'playback position reset');
      await fits(page);
      await page.setViewportSize({ width, height });
      await poll(async () => (await page.locator('.lb-player').getAttribute('data-compact')) === String(width < 1024), 'layout did not restore');
      const more = page.getByRole('button', { name: 'More controls', exact: true });
      if (await more.isVisible()) {
        await more.click();
        const speed = page.getByRole('button', { name: 'Playback speed', exact: true });
        await bounded(speed, page);
        await speed.click();
        const speedDialog = page.getByRole('dialog', { name: 'Playback speed' });
        await bounded(speedDialog, page);
        await poll(() => speedDialog.evaluate(el => el.contains(document.activeElement)), 'focus did not enter Playback speed');
        await page.keyboard.press('Shift+Tab');
        assert(await speedDialog.evaluate(el => el.contains(document.activeElement)), 'focus escaped Playback speed');
        await page.getByText('4x', { exact: true }).scrollIntoViewIfNeeded();
        await bounded(page.getByText('4x', { exact: true }), page);
        await page.getByText('1.5x', { exact: true }).click();
        assert.equal(await page.locator('video').evaluate(el => el.playbackRate), 1.5);
        await page.keyboard.press('Escape');
        await poll(() => speed.evaluate(el => el === document.activeElement), 'focus not restored to Playback speed');
        // Restoring focus exposes the trigger's tooltip, which has its own Escape behavior.
        const speedHint = page.getByRole('tooltip', { name: 'Playback speed' });
        await speedHint.waitFor();
        await page.keyboard.press('Escape');
        await speedHint.waitFor({ state: 'hidden' });
        await page.keyboard.press('Escape');
        await poll(() => more.evaluate(el => el === document.activeElement), 'focus not restored to More controls');
      }
      if (width < 1024) {
        // Pausing must not open a mobile playlist sheet.
        assert.equal(await page.getByRole('dialog', { name: 'Playlist' }).count(), 0);
        const controlsOpener = page.getByRole('button', { name: 'Playlist (1 items)', exact: true });
        await controlsOpener.click();
        await page.getByRole('button', { name: 'Close', exact: true }).click();
        await page.getByRole('dialog', { name: 'Playlist' }).waitFor({ state: 'hidden' });
        await poll(() => controlsOpener.evaluate(el => el === document.activeElement), 'focus not restored to controls playlist button');
        await upload(page, 25);
        await page.locator('.lb-playlist-trigger').click();
        const dialog = page.getByRole('dialog', { name: 'Playlist' });
        await bounded(dialog, page);
        const last = dialog.getByRole('button', { name: /^Play Video 25 / });
        await last.scrollIntoViewIfNeeded();
        await bounded(last, page);
        await last.click();
        await dialog.waitFor({ state: 'hidden' });
      }
      // Closing the video returns to the empty stage and brings the navigation back.
      await page.locator('video').evaluate(video => video.pause());
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      const close = page.getByRole('button', { name: 'Close video', exact: true });
      await uncovered(close, 'Close video is covered');
      await close.click();
      await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
      await poll(() => page.getByRole('button', { name: 'Open video', exact: true }).evaluate(el => el === document.activeElement), 'focus not moved to Open video');
      await poll(async () => !(await focusMode(page)), 'focus mode outlived the video');
      await bounded(navigation(page), page);
      await uncovered(page.getByRole('button', { name: 'Open video', exact: true }), 'Open video is covered after closing');
      await fits(page);
      assert.deepEqual(errors, [], 'uncaught application errors');
      console.log(`PASS ${width}x${height}: layout, sources, playback, focus mode, rotation, menus, close${width < 1024 ? ', long playlist, focus' : ''}`);
      await page.close();
    }]));
    // Exercise the published CSS without the app's separately imported overrides.
    const packaged = await browser.newPage({ viewport: { width: 320, height: 568 } });
    await packaged.setContent(`<style>${readFileSync(join(__dirname, '../packages/ui/dist/styles.css'), 'utf8')}</style>${sheetMarkup}`);
    const sheet = await packaged.getByRole('dialog').boundingBox();
    assert(sheet && Math.abs(sheet.x) < 1 && Math.abs(sheet.width - 320) < 1 && Math.abs(sheet.y + sheet.height - 568) < 1, 'packaged CSS did not render a full-width bottom sheet');
    console.log('PASS packaged player stylesheet bottom sheet');
    await packaged.close();
    // A narrow embed in a desktop browser must get the compact layout too.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(15000);
    await page.goto(baseURL);
    await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
    await page.locator('.lb-player').evaluate(el => { el.style.flex = 'none'; el.style.width = '390px'; });
    await poll(async () => await page.locator('.lb-player').getAttribute('data-compact') === 'true', 'embed did not adapt');
    // The home page hides the playlist while it is empty, so Open URL is the way in.
    assert.equal(await page.locator('.lb-playlist-trigger').count(), 0, 'empty player offered a playlist button');
    await page.getByRole('button', { name: 'Open URL', exact: true }).click();
    await bounded(page.getByRole('dialog', { name: 'Playlist' }), page);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('dialog', { name: 'Playlist' }).waitFor({ state: 'hidden' });
    await upload(page);
    await page.locator('video').evaluate(video => video.pause());
    await page.locator('.lb-playlist-trigger').click();
    await bounded(page.getByRole('dialog', { name: 'Playlist' }), page);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('dialog', { name: 'Playlist' }).waitFor({ state: 'hidden' });
    await page.locator('.lb-player').evaluate(el => { el.style.width = '120px'; });
    const seek = page.getByTestId('seek-bar');
    // The playlist's overlay is still fading out. A hover it blocks makes Playwright scroll the
    // page and try again, which can move the bar away from the pointer and close the preview.
    await uncovered(seek, 'seek bar is covered after the playlist closed');
    const seekBox = await seek.boundingBox();
    await seek.hover({ position: { x: seekBox.width - 1, y: seekBox.height / 2 } });
    const preview = await page.getByTestId('seek-preview').boundingBox();
    assert(preview && preview.x >= seekBox.x - 1 && preview.x + preview.width <= seekBox.x + seekBox.width + 1, 'seek preview overflowed a narrow bar');
    console.log('PASS seek preview in a 120px embed');
    console.log('Checking fullscreen menus and subtitle upload');
    await page.locator('.lb-player').evaluate(el => { el.style.width = ''; el.style.flex = ''; });
    await poll(async () => (await page.locator('.lb-player').getAttribute('data-compact')) === 'false', 'desktop layout did not restore');
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains('lb-player'));
    // Both inline and compact controls use the same fullscreen portal host.
    await poll(async () => (await page.locator('.lb-player').getAttribute('data-compact')) === 'false', 'fullscreen layout did not settle');
    await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
    assert(await page.locator('.lb-popover').evaluate(el => document.fullscreenElement.contains(el)), 'fullscreen menu rendered outside player');
    await page.locator('input[accept=".vtt,.srt,.ass,.ssa"]').setInputFiles({
      name: 'captions.vtt', mimeType: 'text/vtt', buffer: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:07.000\nResponsive captions\n'),
    });
    await page.getByText(/captions\.vtt/).waitFor();
    await page.getByRole('radio', { name: /captions/ }).click();
    await page.getByRole('button', { name: 'Subtitle settings' }).click();
    await page.getByRole('slider', { name: 'Text size' }).press('End');
    await bounded(page.getByRole('dialog', { name: 'Subtitles' }), page);
    const caption = page.locator('.lb-captions').getByText('Responsive captions', { exact: true });
    await bounded(caption, page);
    await page.getByRole('button', { name: 'Reset style and position' }).click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.exitFullscreen());
    console.log('PASS narrow desktop embed, fullscreen menus, subtitle upload');
    await page.close();
    const scaled = await browser.newPage({ viewport: { width: 390, height: 844 } });
    scaled.setDefaultTimeout(15000);
    await scaled.goto(baseURL);
    await scaled.getByRole('button', { name: 'Open video', exact: true }).waitFor();
    await scaled.addStyleTag({ content: 'html { font-size: 200%; }' });
    await fits(scaled);
    await bounded(scaled.getByRole('button', { name: 'Open video', exact: true }), scaled);
    await bounded(scaled.getByRole('button', { name: 'Open URL', exact: true }), scaled);
    assert.deepEqual(await clippedControls(scaled), [], 'controls cut off at 200% text');
    await fits(scaled);
    await scaled.getByRole('button', { name: 'Open URL', exact: true }).click();
    await bounded(scaled.getByRole('dialog', { name: 'Playlist' }), scaled);
    await scaled.getByRole('textbox', { name: 'Video URL' }).fill(`${baseURL}/missing-video.webm`);
    await scaled.getByRole('button', { name: 'Add video URL', exact: true }).click();
    await scaled.getByText('Playback Error', { exact: true }).waitFor();
    await bounded(scaled.getByRole('button', { name: 'Dismiss', exact: true }), scaled);
    console.log('PASS 200% text scaling and playback error recovery');
    await scaled.close();
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
