'use strict';

/**
 * Payload budgets for the code that the web app only downloads when a source needs it: hls.js,
 * Shaka Player, WebTorrent, the FFmpeg workers and the FFmpeg WASM core. See docs/performance-gates.md.
 *
 * Run after `pnpm --filter web build`. Wired into CI via `.github/workflows/test.yml`.
 */

const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { basename, join, relative } = require('node:path');
const { gzipSync } = require('node:zlib');

const WEB_DIR = join(__dirname, '..', 'apps', 'web');

/**
 * Sizes in KiB. Each budget is the size measured on 2026-12-31 plus about 5% (at least half a
 * KiB), rounded up to a whole KiB. The WASM core is a pinned binary, so it only gets the next
 * whole MiB. Raise a budget in the pull request that needs it and say why there. Lower it when
 * the asset shrinks.
 *
 * An asset is found by one of:
 *   import  what a dynamic import() in packages/lightbird/src names
 *   shared  text inside a chunk that several of those imports load
 *   worker  text inside a chunk that is started with `new Worker(new URL(...))`
 *   file    its path in apps/web/public, where * stands for one folder with a version in its name
 */
const BUDGETS = [
  { name: 'hls.js', import: 'hls.js', raw: 528, gzip: 161 },
  { name: 'HLS recovery', import: 'hls-recovery', raw: 4, gzip: 2 },
  { name: 'HLS subtitles', import: 'hls-subtitles', raw: 6, gzip: 2 },
  { name: 'HLS state', import: 'hls-state', raw: 3, gzip: 2 },
  { name: 'Shaka Player', shared: 'NativeTextDisplayer', raw: 576, gzip: 202 },
  { name: 'DASH', import: 'dash-session', raw: 16, gzip: 6 },
  { name: 'Request policy for DASH', import: 'dash-loader', raw: 6, gzip: 3 },
  { name: 'WebTorrent', import: 'webtorrent/dist/webtorrent.min.js', raw: 220, gzip: 65 },
  { name: 'WebTorrent service worker', file: 'webtorrent-sw.js', raw: 2, gzip: 2 },
  { name: 'LightBird FFmpeg worker', worker: 'EXTRACT_SUBTITLE_DONE', raw: 10, gzip: 5 },
  { name: '@ffmpeg/ffmpeg worker', worker: 'createFFmpegCore', raw: 4, gzip: 2 },
  { name: '@ffmpeg/ffmpeg', import: '@ffmpeg/ffmpeg', raw: 5, gzip: 2 },
  { name: '@ffmpeg/util', import: '@ffmpeg/util', raw: 3, gzip: 2 },
  { name: 'FFmpeg core JS', file: 'ffmpeg/*/ffmpeg-core.js', raw: 115, gzip: 31 },
  { name: 'FFmpeg core WASM', file: 'ffmpeg/*/ffmpeg-core.wasm', raw: 31 * 1024, gzip: 10 * 1024 },
  { name: 'Remote MKV', import: 'prepare-remote-source', raw: 9, gzip: 4 },
  { name: 'Remote MKV in pieces', import: 'remote-mkv-player', raw: 2, gzip: 1 },
  { name: 'Request policy', import: 'request-policy', raw: 4, gzip: 2 },
  { name: 'Request policy for HLS', import: 'hls-loader', raw: 7, gzip: 4 },
  { name: 'Smooth Streaming error', import: 'smooth-streaming', raw: 1, gzip: 1 },
  { name: 'Renewed addresses', import: 'source-renewal', raw: 4, gzip: 2 },
  { name: 'Renewed addresses for HLS', import: 'hls-renewal', raw: 7, gzip: 3 },
  { name: 'Native playback with access options', import: 'native-session', raw: 5, gzip: 3 },
  { name: 'Playback warnings', import: 'watch-playback', raw: 10, gzip: 5 },
  { name: 'MKV tracks and sound', import: 'embedded-media', raw: 39, gzip: 14 },
  { name: 'FFmpeg stream list', import: 'stream-info', raw: 2, gzip: 1 },
  { name: 'MP4 tracks', import: 'mp4-tracks', raw: 3, gzip: 2 },
  { name: 'Styled subtitles', import: 'styled-subtitles', raw: 20, gzip: 9 },
  { name: 'Picture subtitles', import: 'picture-subtitles', raw: 4, gzip: 2 },
  { name: 'Media engine worker', worker: 'open-failed', raw: 44, gzip: 16 },
  { name: 'Media engine JS', file: 'ffmpeg/*/engine.mjs', raw: 23, gzip: 8 },
  { name: 'Media engine WASM', file: 'ffmpeg/*/engine.wasm', raw: 3463, gzip: 1446 },
  { name: 'Windows Media add-on JS', file: 'ffmpeg/*/wmv.mjs', raw: 14, gzip: 5 },
  { name: 'Windows Media add-on WASM', file: 'ffmpeg/*/wmv.wasm', raw: 1363, gzip: 480 },
];

/** A module has the same name for every file that imports it, from whichever folder. */
const moduleName = request => request.startsWith('.') ? basename(request) : request;

const slashes = path => path.replace(/\\/g, '/');

function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

/** Files below `directory` at `pattern`. A folder written as * matches any one folder. */
function findFiles(directory, pattern) {
  const wanted = pattern.split('/');
  return listFiles(directory).filter(path => {
    const parts = slashes(relative(directory, path)).split('/');
    return parts.length === wanted.length && wanted.every((part, i) => part === '*' || part === parts[i]);
  });
}

/** Dynamic imports made by the core package, as `{ request, files }`. */
function coreImports(next) {
  const manifest = join(next, 'react-loadable-manifest.json');
  if (!existsSync(manifest)) return [];
  return Object.entries(JSON.parse(readFileSync(manifest, 'utf8')))
    .map(([key, { files }]) => {
      const [importer, request] = slashes(key).split(' -> ');
      return { importer, request, files: files.map(file => join(next, file)) };
    })
    .filter(({ importer }) => importer.includes('packages/lightbird/src/'));
}

/** Chunks that some other chunk starts as a worker. */
function workerChunks(chunks) {
  const ids = new Set(chunks.flatMap(({ source }) =>
    [...source.matchAll(/new Worker\(\w+\.tu\(new URL\(\w+\.p\+\w+\.u\((\d+)\)/g)].map(match => match[1])));
  return chunks.filter(({ path }) => ids.has(basename(path).split(/[.-]/)[0]));
}

/**
 * Finds the deferred assets of a built web app.
 *
 * @returns {{ assets: { name: string, files: string[] }[], problems: string[] }}
 *   Problems are budgeted assets that are missing and deferred assets that have no budget.
 */
function findDeferredAssets(webDir = WEB_DIR, budgets = BUDGETS) {
  const next = join(webDir, '.next');
  const publicDir = join(webDir, 'public');
  const statics = listFiles(join(next, 'static'));
  const chunks = statics.filter(path => path.endsWith('.js'))
    .map(path => ({ path, source: readFileSync(path, 'utf8') }));
  const workers = workerChunks(chunks);
  // A chunk shared by several imports belongs to the one that needs the fewest files.
  const imports = coreImports(next).sort((a, b) => a.files.length - b.files.length);
  const owners = new Map();
  for (const { request, files } of imports) {
    for (const file of files) if (!owners.has(file)) owners.set(file, request);
  }
  const deferred = new Set([
    ...owners.keys(),
    ...workers.map(({ path }) => path),
    ...listFiles(publicDir).filter(path => /\.(m?js|wasm)$/.test(path)),
    ...statics.filter(path => path.endsWith('.wasm')),
  ]);

  const problems = [];
  const sharedFiles = new Map(budgets.filter(({ shared }) => shared).map(({ shared }) =>
    [shared, chunks.filter(({ path, source }) => owners.has(path) && source.includes(shared)).map(({ path }) => path)]));
  const shared = new Set([...sharedFiles.values()].flat());
  const assets = budgets.map(budget => {
    let files;
    if (budget.shared) files = sharedFiles.get(budget.shared);
    else if (budget.import) files = [...owners].filter(([file, request]) => budget.import === moduleName(request) && !shared.has(file)).map(([file]) => file);
    else if (budget.worker) files = workers.filter(({ source }) => source.includes(budget.worker)).map(({ path }) => path);
    else files = findFiles(publicDir, budget.file);
    files = files.filter(file => existsSync(file));
    if (!files.length) {
      problems.push(`${budget.name}: no separate file in the build. It is missing, or it was merged into another chunk`);
    }
    for (const file of files) deferred.delete(file);
    return { ...budget, files };
  });
  for (const { request } of imports) {
    if (!budgets.some(budget => budget.import === moduleName(request))) {
      problems.push(`import('${request}') in the core has no payload budget. Add one to scripts/check-deferred-payloads.cjs`);
    }
  }
  for (const file of deferred) {
    if (owners.has(file)) continue; // reported by its import above
    problems.push(`${slashes(relative(webDir, file))} has no payload budget. Add one to scripts/check-deferred-payloads.cjs`);
  }
  return { assets, problems };
}

const kib = bytes => `${(bytes / 1024).toFixed(2)} KiB`;

/** Compares every deferred asset with its budget. Returns the report lines and the failures. */
function auditPayloads(webDir = WEB_DIR, budgets = BUDGETS) {
  const { assets, problems } = findDeferredAssets(webDir, budgets);
  const lines = [];
  const failures = [...problems];
  for (const { name, files, ...budget } of assets) {
    if (!files.length) continue;
    const size = { raw: 0, gzip: 0 };
    for (const file of files) {
      const contents = readFileSync(file);
      size.raw += contents.length;
      size.gzip += gzipSync(contents, { level: 9 }).length;
    }
    const where = files.map(file => slashes(relative(webDir, file))).join(', ');
    lines.push(`${name}: ${kib(size.raw)} raw of ${budget.raw}, ${kib(size.gzip)} gzip of ${budget.gzip} (${where})`);
    for (const kind of ['raw', 'gzip']) {
      if (size[kind] > budget[kind] * 1024) {
        failures.push(`${name} is ${kib(size[kind])} ${kind}, over its budget of ${budget[kind]} KiB (${where})`);
      }
    }
  }
  return { lines, failures };
}

function main() {
  const { lines, failures } = auditPayloads();
  console.log('Deferred payload budgets\n');
  for (const line of lines) console.log(`  ${line}`);
  for (const failure of failures) console.error(`  x ${failure}`);
  if (failures.length) {
    console.error('\nPayload budgets FAILED. Run `pnpm --filter web build` first. See docs/performance-gates.md.');
    process.exitCode = 1;
  } else {
    console.log('\nEvery deferred asset is within its budget.');
  }
}

if (require.main === module) main();

module.exports = { BUDGETS, WEB_DIR, auditPayloads, findDeferredAssets };
