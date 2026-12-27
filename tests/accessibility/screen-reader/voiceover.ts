import { execFile, spawn } from 'node:child_process';
import type { Page } from '@playwright/test';
import { screenReaderTest } from '@guidepup/playwright';
import type { ScreenReaderPlaywright } from '@guidepup/playwright';
import { macOSActivateId, screenReader as guidepup } from '@guidepup/guidepup';

const onMac = process.platform === 'darwin';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The screen reader test, with VoiceOver started once for all tests of a browser.
 *
 * Each start costs VoiceOver about half a minute. Guidepup's own fixture starts and stops it
 * around every test, so while it runs here those two calls do nothing. A failed test ends its
 * worker, so a retry still gets a VoiceOver of its own. NVDA starts quickly and is left alone.
 */
export const test = screenReaderTest.extend<object, { voiceOverForAllTests: void }>({
  voiceOverForAllTests: [
    async ({}, use, { workerIndex }) => {
      if (!onMac) return use();
      // VoiceOver sometimes fails to start straight after it was stopped.
      if (workerIndex > 0) await wait(3000);
      const { start, stop } = guidepup;
      await start.call(guidepup, { capture: 'initial' });
      guidepup.start = async () => {};
      guidepup.stop = async () => {};
      const stopRecording = recordSpeech();
      try {
        await use();
      } finally {
        stopRecording();
        Object.assign(guidepup, { start, stop });
        await guidepup.stop();
      }
    },
    // Page loads and VoiceOver's start do not share a time limit.
    { scope: 'worker', auto: true, timeout: 120_000 },
  ],
});

/** Everything VoiceOver has said since the recording began. */
const said: string[] = [];

/**
 * VoiceOver only tells what it said last. A short message that is followed by a usage hint is
 * gone within a moment, and starting `osascript` for every question takes longer than that. So
 * one script goes on asking for as long as the tests run, and writes down each new phrase.
 */
const RECORDER = `set heard to ""
repeat
  set spoken to heard
  try
    with timeout of 2 seconds
      tell application "VoiceOver" to set spoken to (content of last phrase) as text
    end timeout
  end try
  if spoken is not heard then
    set heard to spoken
    log spoken & (character id 30)
  end if
  delay 0.03
end repeat`;
/** Ends each phrase the recorder writes. A phrase can have line breaks of its own. */
const END_OF_PHRASE = '\u001e';

/** Starts the recorder. Returns what stops it. */
function recordSpeech(): () => void {
  const recorder = spawn('/usr/bin/osascript', ['-e', RECORDER], { stdio: ['ignore', 'ignore', 'pipe'] });
  let rest = '';
  recorder.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    const parts = (rest + chunk).split(END_OF_PHRASE);
    rest = parts.pop() ?? '';
    // `log` puts a text between comment marks.
    for (const part of parts) {
      const phrase = part.replace(/^\s*(\*\)\s*)?(\(\*)?/, '').trim();
      if (phrase && phrase !== 'missing value') said.push(phrase);
    }
  });
  recorder.on('exit', (code, signal) => {
    if (signal === null) console.log(`[recorder] ended by itself with ${code}: ${rest}`);
  });
  return () => recorder.kill();
}

const ITEM_TEXT = 'tell application "VoiceOver" to return text under cursor of vo cursor';

/** The text of the item VoiceOver's cursor is on, or nothing when the answer takes too long. */
const itemText = (timeout: number) => new Promise<string>((resolve) => {
  // Node takes zero to mean no limit at all.
  execFile('/usr/bin/osascript', ['-e', ITEM_TEXT], { timeout: Math.max(1, timeout) }, (error, stdout) => {
    resolve(error ? '' : stdout.trim().replace(/^missing value$/, ''));
  });
});

/** How long VoiceOver gets to say what is expected. A usage hint takes up to eight seconds. */
const PATIENCE = 12_000;
/** How long to go on listening after the expected words, for anything that follows them. */
const AFTERWARDS = 500;
/** How long the speech has to be still before the item text may stand in for it. */
const STILL = 2000;

/**
 * Runs an action and returns what VoiceOver said because of it.
 *
 * Guidepup's own capture waits until the speech has been still for some seconds, and so sits
 * through the usage hint that VoiceOver adds to most controls. This one is told what to listen
 * for, and stops shortly after hearing it. When the words do not come, it listens for the whole
 * of `PATIENCE`, so a missing name fails as it did before.
 *
 * `enough` gets everything said so far. The item text is only offered to it once the speech
 * has gone still: a name that was spoken counts for more than one that could have been.
 */
export async function captureVoiceOver(
  action: () => Promise<unknown>,
  enough: (speech: string) => boolean,
  patience = PATIENCE,
): Promise<{ spokenPhrase: string; itemText: string }> {
  const from = said.length;
  const spoken = () => said.slice(from).join('. ');
  await action();

  const deadline = Date.now() + patience;
  let item = '';
  let count = from;
  let changed = Date.now();
  while (Date.now() < deadline) {
    if (enough(spoken())) {
      await wait(AFTERWARDS);
      break;
    }
    if (said.length > count) {
      count = said.length;
      changed = Date.now();
    }
    if (count > from && Date.now() - changed > STILL) {
      item = (await itemText(deadline - Date.now())) || item;
      if (enough(`${spoken()} ${item}`)) break;
    }
    await wait(50);
  }
  if (Date.now() < deadline) item = (await itemText(deadline - Date.now())) || item;
  return { spokenPhrase: spoken(), itemText: item };
}

const MARKER = 'Reading starts here';
const APPLICATIONS: Record<string, string> = {
  webkit: 'org.webkit.Playwright',
  chromium: 'com.google.chrome.for.testing',
};

/**
 * Points the screen reader at the page.
 *
 * Guidepup finds the page through VoiceOver's item chooser, which takes from ten seconds to more
 * than a minute. VoiceOver's cursor follows the keyboard focus, so focus is moved to a marker in
 * the page first. Only when VoiceOver does not read that marker does the item chooser get its turn.
 * The marker stays: without it VoiceOver's cursor leaves the page, and says so at length.
 */
export async function enterPage(page: Page, screenReader: ScreenReaderPlaywright): Promise<void> {
  if (onMac) {
    // A slow machine can leave this unanswered. Whether the page was entered is checked below.
    await macOSActivateId(APPLICATIONS[page.context().browser()?.browserType().name() ?? ''], { timeout: 5000, retries: 1 })
      .catch((error: Error) => console.log(`[page] ${error.message}`));
    await page.bringToFront();
    const marker = await page.evaluateHandle((label) => {
      const button = document.createElement('button');
      button.setAttribute('aria-label', label);
      button.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
      document.body.prepend(button);
      return button;
    }, MARKER);
    const reads = (speech: string) => speech.includes(MARKER);
    // A browser that has only just come to the front can miss the first move.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const heard = await captureVoiceOver(() => marker.evaluate((button) => {
        button.blur();
        button.focus();
      }), reads, 4000);
      const entered = reads(`${heard.spokenPhrase} ${heard.itemText}`);
      console.log(`[page] attempt ${attempt}, ${entered ? 'entered' : 'not entered'}: ${JSON.stringify(heard)}`);
      if (entered) return;
    }
  }
  await screenReader.navigateToWebContent();
}

export type { ScreenReaderPlaywright };
