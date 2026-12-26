import { expect } from '@playwright/test';
import { screenReaderTest as test, type ScreenReaderPlaywright } from '@guidepup/playwright';
import { openReactPlayer, openWebComponent } from '../shared';

// These tests run the players under a real screen reader: NVDA on Windows and
// VoiceOver on macOS. Playwright moves focus and presses keys in the page, and
// each check reads back what the screen reader said in response.

const clean = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Runs an action in the page and returns what the screen reader said because of it. */
async function hear(screenReader: ScreenReaderPlaywright, label: string, action: () => Promise<unknown>): Promise<string> {
  const { spokenPhrase, itemText } = await screenReader.capture(action, {
    capture: true,
    // Announcements that follow playback or a decode error take a moment to arrive.
    captureOptions: { initialTimeout: 4000 },
  });
  console.log(`[speech] ${label}: ${JSON.stringify(spokenPhrase)} (item: ${JSON.stringify(itemText)})`);
  return clean(spokenPhrase);
}

/** Checks that the speech contains every part, and reports the speech when it does not. */
function expectSpeech(speech: string, label: string, ...parts: Array<string | RegExp>) {
  for (const part of parts) {
    const message = `${label}: expected ${part} in "${speech}"`;
    if (typeof part === 'string') expect.soft(speech, message).toContain(part);
    else expect.soft(speech, message).toMatch(part);
  }
}

/** Icons are decorative. A screen reader that reached one would call it a graphic or an image. */
function expectNoIcon(speech: string, label: string) {
  expect.soft(speech, `${label}: an icon was read in "${speech}"`).not.toMatch(/graphic|image|✓|check ?mark/);
}

const reactControls: Array<{ role: 'button' | 'slider'; name: string; says: Array<string | RegExp> }> = [
  { role: 'slider', name: 'Seek', says: ['seek', 'slider', /\d\d:\d\d of \d\d:\d\d/] },
  { role: 'button', name: 'Previous video', says: ['previous video', 'button'] },
  { role: 'button', name: 'Play', says: ['play', 'button'] },
  { role: 'button', name: 'Next video', says: ['next video', 'button'] },
  { role: 'button', name: 'Mute', says: ['mute', 'button'] },
  { role: 'slider', name: 'Volume', says: ['volume', 'slider', '100%'] },
  { role: 'button', name: 'Subtitles', says: ['subtitles', 'button'] },
  { role: 'button', name: 'Playback speed', says: ['playback speed', 'button'] },
  { role: 'button', name: 'Settings', says: ['settings', 'button'] },
  { role: 'button', name: 'Fullscreen', says: ['fullscreen', 'button'] },
];

test.describe('React player', () => {
  test('names every control, reads slider values, and reads no icons', async ({ page, screenReader }) => {
    await openReactPlayer(page);
    await screenReader.navigateToWebContent();

    for (const { role, name, says } of reactControls) {
      const label = `focus on ${name}`;
      const speech = await hear(screenReader, label, () => page.getByRole(role, { name, exact: true }).focus());
      expectSpeech(speech, label, ...says);
      expectNoIcon(speech, label);
    }
  });

  test('says Play and Pause when the button is used', async ({ page, screenReader }) => {
    const video = await openReactPlayer(page);
    await screenReader.navigateToWebContent();

    await hear(screenReader, 'focus on Play', () => page.getByRole('button', { name: 'Play', exact: true }).focus());
    const started = await hear(screenReader, 'Enter on Play', async () => {
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    });
    expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);
    expectSpeech(started, 'Enter on Play', 'pause');

    const stopped = await hear(screenReader, 'Enter on Pause', async () => {
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
    });
    expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
    expectSpeech(stopped, 'Enter on Pause', 'play');
  });

  test('announces each keyboard shortcut once', async ({ page, screenReader }) => {
    const video = await openReactPlayer(page);
    await screenReader.navigateToWebContent();
    // Shortcuts belong to the page when no control has focus.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    const shortcuts: Array<{ key: string; says: string }> = [
      { key: 'Space', says: 'playing' },
      { key: 'Space', says: 'paused' },
      { key: 'm', says: 'muted' },
      { key: 'm', says: 'unmuted' },
      { key: 'ArrowDown', says: 'volume 95%' },
      { key: 'ArrowRight', says: 'forward to' },
      { key: 'ArrowLeft', says: 'back to' },
      { key: 'l', says: 'loop on' },
      { key: 'l', says: 'loop off' },
      { key: 'r', says: 'a-b loop start set at' },
    ];
    for (const { key, says } of shortcuts) {
      const label = `${key} with nothing focused`;
      const speech = await hear(screenReader, label, () => page.keyboard.press(key));
      expectSpeech(speech, label, says);
      const times = speech.split(says).length - 1;
      expect.soft(times, `${label}: "${says}" was said ${times} times in "${speech}"`).toBe(1);
    }
    expect(await video.evaluate((element: HTMLVideoElement) => [element.paused, element.muted, element.loop]))
      .toEqual([true, false, false]);
  });

  test('reads the speed and subtitle choices from their radio groups', async ({ page, screenReader }) => {
    const video = await openReactPlayer(page);
    await page.locator('input[accept=".vtt,.srt,.ass,.ssa"]').setInputFiles({
      name: 'captions.vtt',
      mimeType: 'text/vtt',
      buffer: Buffer.from('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFirst caption\n'),
    });
    await screenReader.navigateToWebContent();

    await page.getByRole('button', { name: 'Playback speed', exact: true }).focus();
    const speedDialog = page.getByRole('dialog', { name: 'Playback speed' });
    const opened = await hear(screenReader, 'open Playback speed', async () => {
      await page.keyboard.press('Enter');
      await speedDialog.waitFor();
    });
    expectSpeech(opened, 'open Playback speed', 'playback speed');
    const current = await hear(screenReader, 'focus on the current speed', () => speedDialog.getByRole('radio', { name: '1x', exact: true }).focus());
    expectSpeech(current, 'focus on the current speed', '1x', 'radio');
    const faster = await hear(screenReader, 'Arrow Down in Playback speed', async () => {
      // Held as long as a person holds a key. The radio group selects on focus only while the arrow is down.
      await page.keyboard.press('ArrowDown', { delay: 100 });
      await expect(speedDialog.getByRole('radio', { name: '1.25x', exact: true })).toBeChecked();
    });
    expect(await video.evaluate((element: HTMLVideoElement) => element.playbackRate)).toBe(1.25);
    expectSpeech(faster, 'Arrow Down in Playback speed', '1.25', 'radio');
    await page.keyboard.press('Escape');
    await expect(speedDialog).toBeHidden();

    await page.getByRole('button', { name: 'Subtitles', exact: true }).focus();
    const subtitleDialog = page.getByRole('dialog', { name: 'Subtitles' });
    await page.keyboard.press('Enter');
    await subtitleDialog.waitFor();
    const track = subtitleDialog.getByRole('radio', { name: /captions/ });
    const offered = await hear(screenReader, 'focus on the subtitle track', () => track.focus());
    expectSpeech(offered, 'focus on the subtitle track', 'captions', 'radio');
    await page.keyboard.press('Space');
    await expect(track).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(subtitleDialog).toBeHidden();
  });

  test('announces a playback error', async ({ page, screenReader }) => {
    await page.goto('/');
    await page.locator('input[aria-label="Open video files"]').waitFor({ state: 'attached' });
    await screenReader.navigateToWebContent();

    const error = page.getByRole('alert').filter({ hasText: 'Playback Error' });
    const speech = await hear(screenReader, 'load a file that cannot play', async () => {
      await page.locator('input[aria-label="Open video files"]').setInputFiles({
        name: 'Broken.mp4',
        mimeType: 'video/mp4',
        buffer: Buffer.from('this is not a video'),
      });
      await error.waitFor();
    });
    expectSpeech(speech, 'load a file that cannot play', 'playback error');
  });
});

test.describe('<lightbird-player>', () => {
  test('names its shadow-root controls and reads the host label', async ({ page, screenReader }) => {
    const player = await openWebComponent(page);
    await player.evaluate((element) => {
      element.setAttribute('role', 'region');
      element.setAttribute('aria-label', 'Demo player');
    });
    await screenReader.navigateToWebContent();

    const play = 'focus on Play in the shadow root';
    const entered = await hear(screenReader, play, () => player.getByRole('button', { name: 'Play', exact: true }).focus());
    expectSpeech(entered, play, 'play', 'button', 'demo player');
    expectNoIcon(entered, play);

    const controls: Array<{ role: 'button' | 'slider'; name: string; says: string[] }> = [
      { role: 'button', name: 'Mute', says: ['mute', 'button'] },
      { role: 'slider', name: 'Volume', says: ['volume', 'slider', '100%'] },
      { role: 'button', name: 'Picture in picture', says: ['picture in picture', 'button'] },
      { role: 'button', name: 'Fullscreen', says: ['fullscreen', 'button'] },
      { role: 'button', name: 'Settings', says: ['settings', 'button'] },
    ];
    for (const { role, name, says } of controls) {
      const label = `focus on ${name} in the shadow root`;
      const speech = await hear(screenReader, label, () => player.getByRole(role, { name, exact: true }).focus());
      expectSpeech(speech, label, ...says);
      expectNoIcon(speech, label);
    }

    // The selected item in a menu shows a check mark, which must not be read as part of its name.
    const settings = player.getByRole('dialog', { name: 'Settings' });
    await page.keyboard.press('Enter');
    await settings.waitFor();
    const selected = 'focus on the selected speed';
    const speech = await hear(screenReader, selected, () => settings.getByRole('button', { name: 'Normal', exact: true }).focus());
    expectSpeech(speech, selected, 'normal', 'button');
    expectNoIcon(speech, selected);
  });
});
