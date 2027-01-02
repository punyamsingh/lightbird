'use strict';

/**
 * Checks that an app outside the workspace can build the packed `@lightbird/core`, and that the
 * result plays an MKV (see check-consumer-playback.cjs).
 *
 * The web app compiles the packages from source with its own bundler settings, so it does not
 * notice when the published package needs settings that its users do not have. This packs the
 * package, installs it in a temporary app and builds that app with every supported bundler,
 * each on its default configuration.
 *
 * Run after building the packages. Needs access to the npm registry and Playwright's Chromium. Wired into CI via
 * `.github/workflows/test.yml`. Set KEEP_CONSUMER_APP=1 to keep the app for a closer look.
 */

const { exec, execFile } = require('node:child_process');
const { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { promisify } = require('node:util');
const { checkPlayback } = require('./check-consumer-playback.cjs');

const run = promisify(execFile);
/** For pnpm, which is a script rather than an executable on Windows and so needs a shell. */
const runInShell = promisify(exec);

const PACKAGE_DIR = resolve(__dirname, '..', 'packages', 'lightbird');

const BUNDLERS = {
  webpack: '^5.0.0',
  vite5: 'npm:vite@^5.0.0',
  vite7: 'npm:vite@^7.0.0',
  vite8: 'npm:vite@^8.0.0',
};

// Both entries that reach the magnet client and the FFmpeg worker. The values are used, so that
// tree shaking cannot drop the code under test.
const SOURCES = {
  'import.js': `import * as core from '@lightbird/core'
import * as hooks from '@lightbird/core/react'
import * as diagnostics from '@lightbird/core/diagnostics'
globalThis.lightbird = { core, hooks, diagnostics }
`,
  'require.cjs': `globalThis.lightbird = {
  core: require('@lightbird/core'),
  hooks: require('@lightbird/core/react'),
  diagnostics: require('@lightbird/core/diagnostics'),
}
`,
  'index.html': '<!doctype html><script type="module" src="./import.js"></script>\n',
};

// Each build runs in a process of its own: `node build.mjs <bundler> <entry>`.
const BUILD_SCRIPT = `const [bundler, entry] = process.argv.slice(2)
const root = import.meta.dirname
const outDir = \`\${root}/out/\${bundler}-\${entry}\`
if (bundler === 'webpack') {
  const { default: webpack } = await import('webpack')
  const stats = await new Promise((done, fail) => {
    webpack({ context: root, mode: 'production', entry: \`./\${entry}\`, output: { path: outDir } },
      (error, result) => (error ? fail(error) : done(result)))
  })
  if (stats.hasErrors()) {
    console.error(stats.toString({ all: false, errors: true }))
    process.exit(1)
  }
} else {
  const { build } = await import(bundler)
  await build({ root, logLevel: 'error', build: { outDir } })
}
`;

const BUILDS = [
  ['webpack', 'import.js'],
  ['webpack', 'require.cjs'],
  ['vite5', 'import.js'],
  ['vite7', 'import.js'],
  ['vite8', 'import.js'],
];

/** One app for each way that a bundler starts the workers. */
const PLAYED = [
  { bundler: 'webpack', format: 'umd' },
  { bundler: 'vite8', format: 'esm' },
];

async function createApp(app) {
  const packed = join(app, 'packed');
  mkdirSync(packed);
  await runInShell(`pnpm pack --pack-destination "${packed}"`, { cwd: PACKAGE_DIR });
  const [tarball] = readdirSync(packed);

  const files = {
    ...SOURCES,
    'build.mjs': BUILD_SCRIPT,
    'package.json': JSON.stringify({
      name: 'consumer',
      private: true,
      dependencies: { '@lightbird/core': `file:./packed/${tarball}`, react: '^18.0.0', ...BUNDLERS },
    }),
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(app, name), content);
  await runInShell('pnpm install --ignore-workspace --prefer-offline', { cwd: app });
}

/** First lines of what a failed command printed. */
function describeFailure({ stdout = '', stderr = '', message, cause }) {
  return (`${stderr}${stdout}`.trim() || [message, cause?.message].filter(Boolean).join('\n')).split('\n').slice(0, 15).join('\n');
}

async function main() {
  const app = mkdtempSync(join(realpathSync(tmpdir()), 'lightbird-consumer-'));
  try {
    await createApp(app);
    const results = await Promise.allSettled(
      BUILDS.map((args) => run(process.execPath, ['build.mjs', ...args], { cwd: app })));

    results.forEach(({ status, reason }, i) => {
      console.log(`  ${status === 'rejected' ? 'x' : 'ok'} ${BUILDS[i].join(' ')}`);
      if (status === 'rejected') {
        console.error(describeFailure(reason));
        process.exitCode = 1;
      }
    });
    if (process.exitCode) return;

    writeFileSync(join(app, 'out', 'webpack-import.js', 'index.html'), '<!doctype html><body><script src="main.js"></script>\n');
    await checkPlayback(app, PLAYED.map(({ bundler, format }) => (
      { name: bundler, dir: join(app, 'out', `${bundler}-import.js`), format })));
  } finally {
    if (process.env.KEEP_CONSUMER_APP) console.log(`  app kept in ${app}`);
    else rmSync(app, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(describeFailure(error));
  process.exitCode = 1;
});
