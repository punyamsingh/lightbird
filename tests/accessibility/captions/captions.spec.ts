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
