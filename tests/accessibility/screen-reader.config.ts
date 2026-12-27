import { devices } from '@playwright/test';
import { withGuidepup } from '@guidepup/playwright';
import { baseURL, webServer } from './shared';

// The React control bar shows every control at this width.
const viewport = { width: 1600, height: 900 };

// NVDA runs on Windows and is paired with Firefox. VoiceOver runs on macOS and
// is paired with WebKit, which stands in for Safari, and with Chrome.
const browsers = process.platform === 'win32'
  ? [{ name: 'firefox', device: 'Desktop Firefox' }]
  : [{ name: 'webkit', device: 'Desktop Safari' }, { name: 'chromium', device: 'Desktop Chrome' }];

// withGuidepup runs one test at a time in a headed browser, which a screen reader needs.
export default withGuidepup({
  testDir: './screen-reader',
  outputDir: './test-results/screen-reader',
  // The longest test takes about three and a half minutes under VoiceOver in
  // Chrome, where most phrases are followed by a usage hint of some twenty
  // words. Three minutes ended it during its last steps on every run.
  timeout: 6 * 60_000,
  // Starting a screen reader and reading its speech back is not fully steady.
  retries: 2,
  reportSlowTests: null,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL, trace: 'retain-on-failure', actionTimeout: 20_000 },
  webServer,
  projects: browsers.map(({ name, device }) => ({ name, use: { ...devices[device], viewport } })),
});
