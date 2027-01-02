import { defineConfig, devices } from '@playwright/test';
import { baseURL, webServer } from './shared';

// The React control bar shows every control at this width.
const viewport = { width: 1600, height: 900 };

export default defineConfig({
  testDir: './captions',
  outputDir: './test-results/captions',
  timeout: 60_000,
  // Each test has a page of its own.
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL, trace: 'retain-on-failure' },

  webServer,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport } },
  ],
});
