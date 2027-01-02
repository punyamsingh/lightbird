'use strict';

const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');

/**
 * A page with the React player of the built packages, for what the site does not set. `contents` is its
 * script, which can import `react`, `react-dom/client` and `./dist/index.js`. Returns the script and
 * the styles of the player.
 */
async function buildReactPage(contents) {
  const ui = join(__dirname, '../packages/ui');
  const fromUI = createRequire(join(ui, 'package.json'));
  const { build } = createRequire(fromUI.resolve('tsup'))('esbuild');
  const { outputFiles: [script] } = await build({
    stdin: { contents, resolveDir: ui },
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    define: { 'process.env': '{"NODE_ENV":"production"}' },
    // For magnet links, which are not opened here.
    external: ['webtorrent'],
    logLevel: 'error',
  });
  return { script: script.text, style: readFileSync(join(ui, 'dist/styles.css'), 'utf8') };
}

module.exports = { buildReactPage };
