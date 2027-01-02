'use strict';

/**
 * Waits until the React player on the page answers.
 *
 * The server sends the player's buttons with the page. Until its scripts have run, a click on one of
 * them, or a file for its input, does nothing, and a check would wait for something that never comes.
 * The player sets this property in an effect, so its buttons work by then.
 */
const playerReady = page => page.waitForFunction(() => document.documentElement.style.getPropertyValue('--lb-viewport-height'));

/** Opens a page that has the React player, ready for use. */
async function openApp(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await playerReady(page);
}

module.exports = { openApp, playerReady };
