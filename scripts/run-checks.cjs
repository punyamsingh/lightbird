'use strict';

/**
 * Runs independent checks, a few at a time. Most of their time is spent waiting for the page.
 * `checks` holds [name, function] pairs. Rejects with the name of the first one that fails.
 */
async function runChecks(checks, limit = 3) {
  const queue = [...checks];
  const lane = async () => {
    while (queue.length) {
      const [name, check] = queue.shift();
      try {
        await check();
      } catch (cause) {
        queue.length = 0;
        throw new Error(`${name} failed`, { cause });
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, lane));
}

module.exports = { runChecks };
