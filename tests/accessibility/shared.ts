import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';

export const baseURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';

/** Serves the production build of the web app, unless a server is already up. */
export const webServer = {
  command: 'pnpm --filter web exec next start -p 9002',
  cwd: join(__dirname, '../..'),
  url: baseURL,
  reuseExistingServer: true,
  timeout: 120_000,
};

const fixtures = join(__dirname, '../../apps/web/__tests__/fixtures');

// The same eight silent seconds in two containers. WebKit does not play VP8 in
// WebM, and Playwright's Chromium does not play H.264.
const webm = { name: 'Sample.webm', mimeType: 'video/webm', buffer: readFileSync(join(fixtures, 'responsive.webm')) };
const mp4 = { name: 'Sample.mp4', mimeType: 'video/mp4', buffer: readFileSync(join(fixtures, 'responsive.mp4')) };

/** The sample video in a container the page's browser can play. */
export const sampleVideo = (page: Page) =>
  page.context().browser()?.browserType().name() === 'webkit' ? mp4 : webm;

// A video that will not load fails here, not at the test's own timeout.
const loaded = { timeout: 30_000 };

/** Opens the React player on `/` with the sample video loaded and paused at the start. */
export async function openReactPlayer(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.locator('input[aria-label="Open video files"]').setInputFiles(sampleVideo(page));
  const video = page.locator('.lb-video-surface video');
  await page.waitForFunction(() => {
    const element = document.querySelector<HTMLVideoElement>('.lb-video-surface video');
    return element !== null && element.readyState >= 2;
  }, undefined, loaded);
  await video.evaluate((element: HTMLVideoElement) => {
    element.pause();
    element.currentTime = 0;
  });
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
  return video;
}

/** Opens `<lightbird-player>` in the playground with the sample video loaded. */
export async function openWebComponent(page: Page): Promise<Locator> {
  await page.goto('/playground');
  const integration = page.getByRole('group', { name: 'Integration target' });
  await integration.getByRole('button', { name: 'Web Component' }).click();
  await integration.getByRole('button', { name: 'Web Component', pressed: true }).waitFor();
  const player = page.locator('lightbird-player');
  await player.getByRole('button', { name: 'Play', exact: true }).waitFor();
  await page.getByLabel('Drop or browse a video').setInputFiles(sampleVideo(page));
  await page.waitForFunction(() => {
    const element = document.querySelector<HTMLElement & { mediaElement: HTMLVideoElement }>('lightbird-player');
    return element !== null && element.mediaElement.readyState >= 2;
  }, undefined, loaded);
  await player.evaluate((element: HTMLElement & { mediaElement: HTMLVideoElement }) => {
    element.mediaElement.pause();
    element.mediaElement.currentTime = 0;
  });
  return player;
}
