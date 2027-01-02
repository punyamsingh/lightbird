import { expect, test, type Locator, type Page } from '@playwright/test';
import { openReactPlayer, openWebComponent } from '../shared';

// Two cues with a gap between them, so "the right cue at the right time" has
// a wrong cue and an empty moment to fail on.
const first = 'First caption';
const second = 'Second caption';
const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n${first}\n\n00:00:04.000 --> 00:00:06.000\n${second}\n`;
const srt = `1\n00:00:01,000 --> 00:00:03,000\n${first}\n\n2\n00:00:04,000 --> 00:00:06,000\n${second}\n`;
const frenchSrt = '1\n00:00:01,000 --> 00:00:03,000\nPremier sous-titre\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond sous-titre\n';

const seek = (video: Locator, seconds: number) =>
  video.evaluate((element: HTMLVideoElement, time) => { element.currentTime = time; }, seconds);

/** Loads a subtitle file into the React player, selects it, and checks each cue against the clock. */
async function checkReactPlayerCues(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const video = await openReactPlayer(page);
  const surface = page.locator('.lb-video-surface');
  await page.locator('input[accept=".vtt,.srt,.ass,.ssa"]').setInputFiles(file);

  await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Subtitles' });
  await dialog.getByRole('radio', { name: /captions/ }).click();
  await expect(dialog.getByRole('radio', { name: /captions/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await seek(video, 2);
  await expect(surface.getByText(first, { exact: true })).toBeVisible();
  await expect(surface.getByText(second, { exact: true })).toHaveCount(0);

  await seek(video, 5);
  await expect(surface.getByText(second, { exact: true })).toBeVisible();
  await expect(surface.getByText(first, { exact: true })).toHaveCount(0);

  await seek(video, 3.5);
  await expect(surface.getByText(second, { exact: true })).toHaveCount(0);
  await expect(surface.getByText(first, { exact: true })).toHaveCount(0);

  // Off hides the cue that is due right now.
  await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
  await dialog.getByRole('radio', { name: 'Off', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await seek(video, 2);
  await expect(surface.getByText(first, { exact: true })).toHaveCount(0);
}

test('React player shows each WebVTT cue at its time', async ({ page }) => {
  await checkReactPlayerCues(page, { name: 'captions.vtt', mimeType: 'text/vtt', buffer: Buffer.from(vtt) });
});

test('React player shows each SRT cue at its time after conversion', async ({ page }) => {
  await checkReactPlayerCues(page, { name: 'captions.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt) });
});

test('<lightbird-player> shows cues, switches tracks, and turns them off', async ({ page }) => {
  await page.route('**/lightbird-test/english.vtt', (route) => route.fulfill({ contentType: 'text/vtt', body: vtt }));
  await page.route('**/lightbird-test/french.srt', (route) => route.fulfill({ contentType: 'text/plain', body: frenchSrt }));
  const player = await openWebComponent(page);

  await player.evaluate((element: HTMLElement & { subtitles: unknown }) => {
    element.subtitles = [
      { src: '/lightbird-test/english.vtt', label: 'English', srclang: 'en' },
      { src: '/lightbird-test/french.srt', label: 'French', srclang: 'fr' },
    ];
  });

  // The browser draws these cues itself, so read the track it is showing.
  const showing = () => player.evaluate((element: HTMLElement & { mediaElement: HTMLVideoElement }) => {
    const track = Array.from(element.mediaElement.textTracks).find((candidate) => candidate.mode === 'showing');
    if (!track) return null;
    return { label: track.label, cues: Array.from(track.activeCues ?? []).map((cue) => (cue as VTTCue).text) };
  });
  const seekTo = (seconds: number) => player.evaluate(
    (element: HTMLElement & { mediaElement: HTMLVideoElement }, time) => { element.mediaElement.currentTime = time; },
    seconds,
  );
  const menuButton = player.getByRole('button', { name: 'Subtitles', exact: true });
  const choose = async (name: string) => {
    await menuButton.click();
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    await player.getByRole('button', { name, exact: true }).click();
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  };

  await expect(menuButton).toBeVisible();

  await choose('English');
  await seekTo(2);
  await expect.poll(showing).toEqual({ label: 'English', cues: [first] });
  await seekTo(5);
  await expect.poll(showing).toEqual({ label: 'English', cues: [second] });
  await seekTo(3.5);
  await expect.poll(showing).toEqual({ label: 'English', cues: [] });

  // The second track is SRT, which the component converts before the browser reads it.
  await choose('French');
  await seekTo(2);
  await expect.poll(showing).toEqual({ label: 'French', cues: ['Premier sous-titre'] });

  await choose('Off');
  await expect.poll(showing).toBeNull();
  await menuButton.click();
  await expect(player.getByRole('button', { name: 'Off', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

const captions = { name: 'captions.vtt', mimeType: 'text/vtt', buffer: Buffer.from(vtt) };

/** Opens the caption settings of the React player with a subtitle file turned on. */
async function openReactSettings(page: Page) {
  const video = await openReactPlayer(page);
  await page.locator('input[accept=".vtt,.srt,.ass,.ssa"]').setInputFiles(captions);
  const dialog = page.getByRole('dialog', { name: 'Subtitles' });
  await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
  await dialog.getByRole('radio', { name: /captions/ }).click();
  await dialog.getByRole('button', { name: 'Subtitle settings' }).click();
  await expect(dialog.getByRole('button', { name: 'Back to subtitles' })).toBeFocused();
  return { video, dialog, cue: (text: string) => page.locator('.lb-captions').getByText(text, { exact: true }) };
}

const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error('not on the page');
  return found;
};

test('React player shifts cues with the keyboard, and only for this subtitle of this video', async ({ page }) => {
  const { video, dialog, cue } = await openReactSettings(page);
  await seek(video, 2);
  await expect(cue(first)).toBeVisible();
  const timing = dialog.getByRole('spinbutton', { name: 'Timing in seconds' });
  await timing.focus();
  await timing.fill('2');
  await expect(cue(first)).toHaveCount(0);
  await seek(video, 4);
  await expect(cue(first)).toBeVisible();
  await dialog.getByRole('button', { name: 'Show 0.5 seconds earlier' }).focus();
  await page.keyboard.press('Enter');
  await expect(timing).toHaveValue('1.5');

  // The same file brings it back on the next visit.
  const again = await openReactSettings(page);
  await expect(again.dialog.getByRole('spinbutton')).toHaveValue('1.5');
  await again.dialog.getByRole('button', { name: 'Reset timing' }).click();
  await expect(again.dialog.getByRole('spinbutton')).toHaveValue('0');
  await seek(again.video, 2);
  await expect(again.cue(first)).toBeVisible();
});

test('React player keeps large captions inside the video at every size', async ({ page }) => {
  const { video, dialog, cue } = await openReactSettings(page);
  await seek(video, 2);
  await dialog.getByRole('radio', { name: 'Yellow on black' }).click();
  await dialog.getByRole('slider', { name: 'Text size' }).press('End');
  await expect(cue(first)).toHaveCSS('color', 'rgb(255, 255, 0)');

  const surface = page.locator('.lb-video-surface');
  const check = async (label: string) => {
    const [text, frame] = [await box(cue(first)), await box(surface)];
    expect(text.x, label).toBeGreaterThanOrEqual(frame.x);
    expect(text.y, label).toBeGreaterThanOrEqual(frame.y);
    expect(text.x + text.width, label).toBeLessThanOrEqual(frame.x + frame.width + 1);
    expect(text.y + text.height, label).toBeLessThanOrEqual(frame.y + frame.height + 1);
  };
  for (const [name, key] of [['Height on the screen', 'End'], ['Left to right', 'End'], ['Height on the screen', 'Home'], ['Left to right', 'Home']]) {
    await dialog.getByRole('slider', { name }).press(key);
    await check(`${name} ${key}`);
  }
  await page.keyboard.press('Escape');
  // Narrow, as when the page is zoomed in, and a phone held both ways.
  for (const [width, height] of [[320, 568], [568, 320], [1600, 900]]) {
    await page.setViewportSize({ width, height });
    await check(`${width}x${height}`);
  }
});

test('React player moves captions by dragging, and still pauses on a click there', async ({ page }) => {
  const { video, cue } = await openReactSettings(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Subtitles' })).toBeHidden();
  await seek(video, 2);
  const start = await box(cue(first));
  const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 150, from.y - 250, { steps: 5 });
  await page.mouse.up();
  const end = await box(cue(first));
  expect(Math.abs(end.x - start.x + 150)).toBeLessThan(15);
  expect(Math.abs(end.y - start.y + 250)).toBeLessThan(15);
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);

  await page.mouse.click(end.x + end.width / 2, end.y + end.height / 2);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);
});

test('React player never selects the text of captions', async ({ page }) => {
  const { video, cue } = await openReactSettings(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Subtitles' })).toBeHidden();
  await seek(video, 2);
  const text = await box(cue(first));
  const selected = () => page.evaluate(() => String(getSelection()));
  // A press next to the caption that moves across it.
  await page.mouse.move(text.x - 60, text.y - 40);
  await page.mouse.down();
  await page.mouse.move(text.x + text.width + 60, text.y + text.height + 5, { steps: 8 });
  expect(await selected()).not.toContain(first);
  await page.mouse.up();
  await page.keyboard.press('ControlOrMeta+a');
  expect(await selected()).not.toContain(first);
  await expect(cue(first)).toBeVisible();
});

test('<lightbird-player> takes over the captions of the browser when the viewer changes them', async ({ page }) => {
  await page.route('**/lightbird-test/english.vtt', (route) => route.fulfill({ contentType: 'text/vtt', body: vtt }));
  const player = await openWebComponent(page);
  await player.evaluate((element: HTMLElement & { subtitles: unknown; mediaElement: HTMLVideoElement }) => {
    element.subtitles = [{ src: '/lightbird-test/english.vtt', label: 'English', srclang: 'en' }];
  });
  const menuButton = player.getByRole('button', { name: 'Subtitles', exact: true });
  const press = (name: string) => player.getByRole('button', { name, exact: true }).click();
  await menuButton.click();
  await press('English');
  const seekTo = (seconds: number) => player.evaluate(
    (element: HTMLElement & { mediaElement: HTMLVideoElement }, time) => { element.mediaElement.currentTime = time; }, seconds,
  );
  const cue = player.locator('.lb-captions').getByText(first, { exact: true });

  /** The picture with nothing of the player on it, so only the captions of the browser can differ. */
  const picture = async (track: 'showing' | 'hidden') => {
    await player.evaluate((element: HTMLElement & { mediaElement: HTMLVideoElement }, mode) => {
      const root = element.shadowRoot!;
      for (const part of root.querySelectorAll<HTMLElement>('.lb-controls, .lb-captions')) part.style.visibility = 'hidden';
      element.mediaElement.textTracks[0].mode = mode as TextTrackMode;
    }, track);
    await page.waitForTimeout(300);
    // Without the rounded corners, whose edges are not drawn the same each time.
    const { x, y, width, height } = (await player.boundingBox())!;
    const image = (await page.screenshot({ clip: { x: x + 24, y: y + 2, width: width - 48, height: height - 4 } })).toString('base64');
    await player.evaluate((element: HTMLElement & { mediaElement: HTMLVideoElement }) => {
      for (const part of element.shadowRoot!.querySelectorAll<HTMLElement>('.lb-controls, .lb-captions')) part.style.visibility = '';
      element.mediaElement.textTracks[0].mode = 'showing';
    });
    return image;
  };
  await seekTo(2);
  const without = await picture('hidden');
  await expect.poll(() => picture('showing')).not.toBe(without);
  await expect(cue).toHaveCount(0);

  await menuButton.click();
  await press('Subtitle settings');
  await press('White on black');
  await expect(cue).toBeVisible();
  await expect.poll(() => picture('showing')).toBe(without);

  await press('Show 0.5 seconds later');
  await seekTo(1.2);
  await expect(cue).toHaveCount(0);
  await seekTo(3.2);
  await expect(cue).toBeVisible();

  // Everything back: the browser draws again.
  await press('Reset timing');
  await press('Reset style and position');
  await expect(cue).toHaveCount(0);
  await seekTo(2);
  await expect.poll(() => picture('showing')).not.toBe(without);
});
