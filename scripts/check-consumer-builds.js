'use strict';

/**
 * Checks that an app outside the workspace can build the packed `@lightbird/core` and
 * `@lightbird/player`, and that the result plays (see check-consumer-playback.cjs). Next.js also
 * renders the element on the server, and Node loads the package without a browser.
 *
 * The web app compiles the packages from source with its own bundler settings, so it does not
 * notice when the published package needs settings that its users do not have. This packs the
 * packages, installs them in a temporary app and builds that app with every supported bundler,
 * each on its default configuration.
 *
 * Run after building the packages. Arguments pick some of the bundlers, as in `webpack vite8 next`. Needs access to the npm registry and Playwright's Chromium. Wired into CI via
 * `.github/workflows/test.yml`. Set KEEP_CONSUMER_APP=1 to keep the app for a closer look.
 */

const { execFile } = require('node:child_process');
const { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { checkPlayback } = require('./check-consumer-playback.cjs');
const { packPackages, runInShell } = require('./pack-packages.cjs');

const run = promisify(execFile);

const BUNDLERS = {
  webpack: '^5.0.0',
  vite5: 'npm:vite@^5.0.0',
  vite7: 'npm:vite@^7.0.0',
  vite8: 'npm:vite@^8.0.0',
  next: '^15.0.0',
};
const picked = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(BUNDLERS);
const unknown = picked.filter((name) => !BUNDLERS[name]);
if (unknown.length) throw new Error(`Unknown bundler: ${unknown.join(', ')}`);

// Both entries that reach the magnet client and the FFmpeg worker. The values are used, so that
// tree shaking cannot drop the code under test.
const SOURCES = {
  'import.js': `import * as core from '@lightbird/core'
import * as hooks from '@lightbird/core/react'
import * as diagnostics from '@lightbird/core/diagnostics'
import * as captions from '@lightbird/core/captions'
import * as loadState from '@lightbird/core/load-state'
import * as fullscreen from '@lightbird/core/fullscreen'
globalThis.lightbird = { core, hooks, diagnostics, captions, loadState, fullscreen }
`,
  'require.cjs': `globalThis.lightbird = {
  core: require('@lightbird/core'),
  hooks: require('@lightbird/core/react'),
  diagnostics: require('@lightbird/core/diagnostics'),
  captions: require('@lightbird/core/captions'),
  loadState: require('@lightbird/core/load-state'),
  fullscreen: require('@lightbird/core/fullscreen'),
}
`,
  'index.html': '<!doctype html><script type="module" src="./import.js"></script>\n',
  'player/import.js': "import '@lightbird/player'\n",
  'player/index.html': '<!doctype html><body><script type="module" src="./import.js"></script>\n',
  'next/app/layout.js': 'export default ({ children }) => <html><body>{children}</body></html>\n',
  'next/app/page.js': `'use client'
import '@lightbird/player'
export default () => <lightbird-player controls="" media-id="from-the-server"></lightbird-player>
`,
  'next/next.config.mjs': "export default { output: 'export', outputFileTracingRoot: new URL('..', import.meta.url).pathname }\n",
  // Without a browser there is no element to define, but the import has to work, as on a server.
  'server.mjs': `import { createRequire } from 'node:module'
import { LightBirdPlayerElement, register } from '@lightbird/player'
const required = createRequire(import.meta.url)('@lightbird/player')
register()
if (LightBirdPlayerElement.tagName !== 'lightbird-player' || required.LightBirdPlayerElement.tagName !== 'lightbird-player') throw new Error('no element')
`,
};

// Each build runs in a process of its own: `node build.mjs <bundler> <entry>`.
const BUILD_SCRIPT = `import { basename, dirname, join } from 'node:path'
const [bundler, path] = process.argv.slice(2)
const root = join(import.meta.dirname, dirname(path))
const entry = basename(path)
const outDir = join(import.meta.dirname, 'out', \`\${bundler}-\${path.replace('/', '-')}\`)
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
  ['webpack', 'player/import.js'],
  ['vite5', 'player/import.js'],
  ['vite7', 'player/import.js'],
  ['vite8', 'player/import.js'],
];

/** One app for each way that a bundler starts the workers. */
const PLAYED = [
  { bundler: 'webpack', format: 'umd' },
  { bundler: 'vite8', format: 'esm' },
];
/** The same for the element. Next.js gets a folder of its own, and has the page from the server. */
const PLAYED_ELEMENTS = [
  { name: 'webpack', dir: 'out/webpack-player-import.js' },
  { name: 'vite8', dir: 'out/vite8-player-import.js' },
  { name: 'next', dir: 'next/out' },
];

async function createApp(app) {
  const tarballs = await packPackages(join(app, 'packed'));
  const core = `file:./packed/${tarballs['@lightbird/core']}`;

  const files = {
    ...SOURCES,
    'build.mjs': BUILD_SCRIPT,
    'package.json': JSON.stringify({
      name: 'consumer',
      private: true,
      dependencies: {
        '@lightbird/core': core, '@lightbird/player': `file:./packed/${tarballs['@lightbird/player']}`,
        react: '^18.0.0', 'react-dom': '^18.0.0', ...Object.fromEntries(picked.map((name) => [name, BUNDLERS[name]])),
      },
      // The player depends on the version of the core that is not on npm yet.
      pnpm: { overrides: { '@lightbird/core': core } },
    }),
  };
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(app, name)), { recursive: true });
    writeFileSync(join(app, name), content);
  }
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
    const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
    const runs = [
      ...BUILDS.filter(([bundler]) => picked.includes(bundler)).map((args) => [args.join(' '), ['build.mjs', ...args]]),
      ...(picked.includes('next') ? [['next build', ['node_modules/next/dist/bin/next', 'build', 'next']]] : []),
      ['player in Node', ['server.mjs']],
    ];
    const results = await Promise.allSettled(runs.map(([, args]) => run(process.execPath, args, { cwd: app, env })));

    results.forEach(({ status, reason }, i) => {
      console.log(`  ${status === 'rejected' ? 'x' : 'ok'} ${runs[i][0]}`);
      if (status === 'rejected') {
        console.error(describeFailure(reason));
        process.exitCode = 1;
      }
    });
    if (process.exitCode) return;

    for (const folder of picked.includes('webpack') ? ['webpack-import.js', 'webpack-player-import.js'] : []) {
      writeFileSync(join(app, 'out', folder, 'index.html'), '<!doctype html><body><script src="main.js"></script>\n');
    }
    await checkPlayback(app, [
      ...PLAYED.filter(({ bundler }) => picked.includes(bundler)).map(({ bundler, format }) => ({ name: bundler, dir: join(app, 'out', `${bundler}-import.js`), format })),
      ...PLAYED_ELEMENTS.filter(({ name }) => picked.includes(name)).map(({ name, dir }) => ({ name: `${name} player`, dir: join(app, dir), format: 'esm', element: true })),
    ]);
  } finally {
    if (process.env.KEEP_CONSUMER_APP) console.log(`  app kept in ${app}`);
    else rmSync(app, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(describeFailure(error));
  process.exitCode = 1;
});
