import { expect, type Locator, type Page } from '@playwright/test';
import { screenReaderTest as test, type ScreenReaderPlaywright } from '@guidepup/playwright';
import { openReactPlayer, openWebComponent } from '../shared';

// These tests run the players under a real screen reader: NVDA on Windows and
// VoiceOver on macOS. Playwright moves focus and presses keys in the page, and
// each check reads back what the screen reader said in response.

const clean = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

type Heard = { spoken: string; item: string };

/** Runs an action in the page and returns what the screen reader said because of it. */
async function listen(screenReader: ScreenReaderPlaywright, label: string, action: () => Promise<unknown>): Promise<Heard> {
  const { spokenPhrase, itemText } = await screenReader.capture(action, {
    capture: true,
    // Announcements that follow playback or a decode error take a moment to arrive.
    captureOptions: { initialTimeout: 4000 },
  });
  console.log(`[speech] ${label}: ${JSON.stringify(spokenPhrase)} (item: ${JSON.stringify(itemText)})`);
  return { spoken: clean(spokenPhrase), item: clean(itemText) };
}

/**
 * What the screen reader said after an action that changes something without
 * moving focus. With `settle`, the capture stays open for a moment after the
 * action, so a status message that follows the first phrase is still heard.
 */
async function hear(
  screenReader: ScreenReaderPlaywright,
  label: string,
  action: () => Promise<unknown>,
  { settle = 0 }: { settle?: number } = {},
): Promise<string> {
  const { spoken } = await listen(screenReader, label, async () => {
    await action();
    if (settle) await new Promise((resolve) => setTimeout(resolve, settle));
  });
  return spoken;
}

/**
 * What the screen reader said when focus moved to a control.
 *
 * NVDA: the speech alone. VoiceOver: the speech, plus the text of the item its
 * cursor is on, because a usage hint can replace the phrase. So under VoiceOver
 * a name can come from the item text and not from speech.
 */
async function hearFocus(screenReader: ScreenReaderPlaywright, label: string, action: () => Promise<unknown>): Promise<string> {
  const { spoken, item } = await listen(screenReader, label, action);
  if (process.platform !== 'darwin') return spoken;
  // The capture can come back with the hint and no item. Ask VoiceOver what its cursor is on.
  const current = item || clean(await screenReader.itemText());
  return `${spoken} ${current}`.trim();
}

/**
 * Points the screen reader at the page. Doing so clicks in the page and can
 * press Tab, which starts playback and moves focus. This puts the player back:
 * paused at the start, with no control focused.
 */
async function startReading(page: Page, screenReader: ScreenReaderPlaywright, video?: Locator) {
  await screenReader.navigateToWebContent();
  await video?.evaluate((element: HTMLVideoElement) => {
    element.pause();
    element.currentTime = 0;
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(500);
  await screenReader.clearSpokenPhraseLog();
}

// NVDA says "percent" where VoiceOver keeps the sign.
const percent = (value: number) => new RegExp(`${value} ?(%|percent)`);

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
  { role: 'slider', name: 'Seek', says: ['seek', 'slider', '00:00 of 00:08'] },
  { role: 'button', name: 'Previous video', says: ['previous video', 'button'] },
  { role: 'button', name: 'Play', says: ['play', 'button'] },
  { role: 'button', name: 'Next video', says: ['next video', 'button'] },
  { role: 'button', name: 'Mute', says: ['mute', 'button'] },
  { role: 'slider', name: 'Volume', says: ['volume', 'slider', percent(100)] },
  { role: 'button', name: 'Subtitles', says: ['subtitles', 'button'] },
  { role: 'button', name: 'Playback speed', says: ['playback speed', 'button'] },
  { role: 'button', name: 'Settings', says: ['settings', 'button'] },
  { role: 'button', name: 'Fullscreen', says: ['fullscreen', 'button'] },
];

// VoiceOver sometimes fails to start straight after it was stopped.
test.beforeEach(async () => {
  if (process.platform === 'darwin') await new Promise((resolve) => setTimeout(resolve, 3000));
});

test.describe('React player', () => {
  // One test, so the screen reader starts once for the page. Its checks are
  // steps, and each speech check reports on its own without stopping the rest.
  test('reads the controls, their changes, the shortcuts, and the menus', async ({ page, screenReader }) => {
    const video = await openReactPlayer(page);
    await page.locator('input[accept=".vtt,.srt,.ass,.ssa"]').setInputFiles({
      name: 'captions.vtt',
      mimeType: 'text/vtt',
      buffer: Buffer.from('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFirst caption\n'),
    });
    await startReading(page, screenReader, video);

    await test.step('names every control, reads slider values, and reads no icons', async () => {
      for (const { role, name, says } of reactControls) {
        const label = `focus on ${name}`;
        const speech = await hearFocus(screenReader, label, () => page.getByRole(role, { name, exact: true }).focus());
        expectSpeech(speech, label, ...says);
        expectNoIcon(speech, label);
      }
    });

    await test.step('announces each keyboard shortcut once', async () => {
      // Shortcuts belong to the page when no control has focus.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      // Seeking comes before playing, so the positions are exact.
      const shortcuts: Array<{ key: string; says: RegExp }> = [
        { key: 'm', says: /\bmuted\b/ },
        { key: 'm', says: /\bunmuted\b/ },
        { key: 'ArrowDown', says: /volume 95 ?(%|percent)/ },
        { key: 'ArrowRight', says: /forward to 0:05/ },
        { key: 'ArrowLeft', says: /back to 0:00/ },
        { key: 'l', says: /loop on/ },
        { key: 'l', says: /loop off/ },
        { key: 'r', says: /a-b loop start set at 0:00/ },
        { key: 'Space', says: /\bplaying\b/ },
        { key: 'Space', says: /\bpaused\b/ },
      ];
      for (const { key, says } of shortcuts) {
        const label = `${key} with nothing focused`;
        const speech = await hear(screenReader, label, () => page.keyboard.press(key));
        const times = speech.match(new RegExp(says.source, 'g'))?.length ?? 0;
        expect.soft(times, `${label}: expected ${says} once in "${speech}"`).toBe(1);
      }
      expect(await video.evaluate((element: HTMLVideoElement) => [element.paused, element.muted, element.loop]))
        .toEqual([true, false, false]);
    });

    await test.step('says Playing and Paused when the button is used', async () => {
      // The sample is eight seconds long and VoiceOver takes several seconds to
      // report each change. Looping keeps the video from ending, and so from
      // pausing itself, before the next key press.
      const setLoop = (loop: boolean) => video.evaluate((element: HTMLVideoElement, value) => {
        element.loop = value;
        element.currentTime = 0;
      }, loop);
      const paused = () => video.evaluate((element: HTMLVideoElement) => element.paused);
      await setLoop(true);

      await hearFocus(screenReader, 'focus on Play', () => page.getByRole('button', { name: 'Play', exact: true }).focus());
      // NVDA also reads the button's new name. VoiceOver does not, so the status message is what both share.
      let pausedAfterPlay = true;
      const started = await hear(screenReader, 'Enter on Play', async () => {
        await page.keyboard.press('Enter');
        await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
        pausedAfterPlay = await paused();
      }, { settle: 1500 });
      expect(pausedAfterPlay).toBe(false);
      expectSpeech(started, 'Enter on Play', /\bplaying\b/);

      let pausedAfterPause = false;
      const stopped = await hear(screenReader, 'Enter on Pause', async () => {
        await page.keyboard.press('Enter');
        await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
        pausedAfterPause = await paused();
      }, { settle: 1500 });
      expect(pausedAfterPause).toBe(true);
      expectSpeech(stopped, 'Enter on Pause', /\bpaused\b/);
      await setLoop(false);
    });

    await test.step('reads the speed choices from their radio group', async () => {
      await page.getByRole('button', { name: 'Playback speed', exact: true }).focus();
      const speedDialog = page.getByRole('dialog', { name: 'Playback speed' });
      const opened = await hear(screenReader, 'open Playback speed', async () => {
        await page.keyboard.press('Enter');
        await speedDialog.waitFor();
      });
      // Focus lands on the current speed, so opening the dialog reads the group and the choice.
      await expect(speedDialog.getByRole('radio', { name: '1x', exact: true })).toBeFocused();
      expectSpeech(opened, 'open Playback speed', 'playback speed', '1x', 'radio');
      const faster = await hear(screenReader, 'Arrow Down in Playback speed', async () => {
        // Held as long as a person holds a key. The radio group selects on focus only while the arrow is down.
        await page.keyboard.press('ArrowDown', { delay: 100 });
        await expect(speedDialog.getByRole('radio', { name: '1.25x', exact: true })).toBeChecked();
      });
      expect(await video.evaluate((element: HTMLVideoElement) => element.playbackRate)).toBe(1.25);
      expectSpeech(faster, 'Arrow Down in Playback speed', '1.25', 'radio');
      await page.keyboard.press('Escape');
      await expect(speedDialog).toBeHidden();
    });

    await test.step('reads the subtitle choices from their radio group', async () => {
      await page.getByRole('button', { name: 'Subtitles', exact: true }).focus();
      const subtitleDialog = page.getByRole('dialog', { name: 'Subtitles' });
      await page.keyboard.press('Enter');
      await subtitleDialog.waitFor();
      const track = subtitleDialog.getByRole('radio', { name: /captions/ });
      const offered = await hearFocus(screenReader, 'focus on the subtitle track', () => track.focus());
      expectSpeech(offered, 'focus on the subtitle track', 'captions', 'radio');
      await page.keyboard.press('Space');
      await expect(track).toBeChecked();
      await page.keyboard.press('Escape');
      await expect(subtitleDialog).toBeHidden();
    });
  });

  test('announces a playback error', async ({ page, screenReader }) => {
    await page.goto('/');
    await page.locator('input[aria-label="Open video files"]').waitFor({ state: 'attached' });
    await startReading(page, screenReader);

    const error = page.getByRole('alert').filter({ hasText: 'Playback Error' });
    const speech = await hear(screenReader, 'load a file that cannot play', async () => {
      await page.locator('input[aria-label="Open video files"]').setInputFiles({
        name: 'Broken.mp4',
        mimeType: 'video/mp4',
        buffer: Buffer.from('this is not a video'),
      });
      await error.waitFor();
    });
    expectSpeech(speech, 'load a file that cannot play', 'this format is not supported by your browser');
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
    await player.evaluate((element: HTMLElement & { mediaElement: HTMLVideoElement }) => {
      element.mediaElement.pause();
      element.mediaElement.currentTime = 0;
    });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    const play = 'focus on Play in the shadow root';
    const entered = await hearFocus(screenReader, play, () => player.getByRole('button', { name: 'Play', exact: true }).focus());
    expectSpeech(entered, play, 'play', 'button', 'demo player');
    expectNoIcon(entered, play);

    const controls: Array<{ role: 'button' | 'slider'; name: string; says: Array<string | RegExp> }> = [
      { role: 'button', name: 'Mute', says: ['mute', 'button'] },
      { role: 'slider', name: 'Volume', says: ['volume', 'slider', percent(100)] },
      { role: 'button', name: 'Picture in picture', says: ['picture in picture', 'button'] },
      { role: 'button', name: 'Fullscreen', says: ['fullscreen', 'button'] },
      { role: 'button', name: 'Settings', says: ['settings', 'button'] },
    ];
    for (const { role, name, says } of controls) {
      const label = `focus on ${name} in the shadow root`;
      const speech = await hearFocus(screenReader, label, () => player.getByRole(role, { name, exact: true }).focus());
      expectSpeech(speech, label, ...says);
      expectNoIcon(speech, label);
    }

    // The selected item in a menu shows a check mark, which must not be read as part of its name.
    const settings = player.getByRole('dialog', { name: 'Settings' });
    await page.keyboard.press('Enter');
    await settings.waitFor();
    const selected = 'focus on the selected speed';
    const speech = await hearFocus(screenReader, selected, () => settings.getByRole('button', { name: 'Normal', exact: true }).focus());
    expectSpeech(speech, selected, 'normal', 'button');
    expectNoIcon(speech, selected);
  });
});
