'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const { auditPayloads, findDeferredAssets } = require('./check-deferred-payloads.cjs');
const { unwantedReason } = require('./check-native-requests.cjs');

const budgets = [
  { name: 'engine', import: 'hls.js', raw: 2, gzip: 1 },
  { name: 'recovery', import: 'hls-recovery', raw: 2, gzip: 1 },
  { name: 'decoder worker', worker: 'DECODE_DONE', raw: 2, gzip: 1 },
  { name: 'core', file: 'ffmpeg/core.wasm', raw: 2, gzip: 1 },
];

/** A web app build with the shape Next.js gives it. `changes` replaces files, null leaves one out. */
function build(t, changes = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'lightbird-payloads-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const files = {
    '.next/react-loadable-manifest.json': JSON.stringify({
      // Windows and Linux builds write the paths differently.
      '..\\..\\..\\packages\\lightbird\\src\\players\\hls-player.ts -> ./hls-recovery': { files: ['static/chunks/7.a.js', 'static/chunks/8.a.js'] },
      '../../../packages/lightbird/src/players/hls-player.ts -> hls.js': { files: ['static/chunks/7.a.js'] },
      'components/scene/mount.ts -> ./scene': { files: ['static/chunks/9.a.js'] },
    }),
    '.next/static/chunks/7.a.js': 'hls',
    '.next/static/chunks/8.a.js': 'recovery',
    '.next/static/chunks/9.a.js': 'scene',
    '.next/static/chunks/5.a.js': 'postMessage("DECODE_DONE")',
    '.next/static/chunks/app/page-1.js': 'new Worker(r.tu(new URL(r.p+r.u(5),r.b)),{type:void 0});on("DECODE_DONE")',
    'public/ffmpeg/core.wasm': 'wasm',
    ...changes,
  };
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    const path = join(directory, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return directory;
}

test('finds each deferred asset once and passes within budget', t => {
  const directory = build(t);
  const { assets, problems } = findDeferredAssets(directory, budgets);
  assert.deepEqual(problems, []);
  assert.deepEqual(assets.map(({ files }) => files), [
    [join(directory, '.next/static/chunks/7.a.js')],
    [join(directory, '.next/static/chunks/8.a.js')],
    [join(directory, '.next/static/chunks/5.a.js')],
    [join(directory, 'public/ffmpeg/core.wasm')],
  ]);
  assert.deepEqual(auditPayloads(directory, budgets).failures, []);
});

test('gives a chunk that several imports share a budget of its own', t => {
  const { assets, problems } = findDeferredAssets(build(t, { '.next/static/chunks/7.a.js': 'the whole engine' }),
    [{ name: 'shared engine', shared: 'whole engine', raw: 2, gzip: 1 }, ...budgets.slice(1)]);
  // The import of the engine itself has no budget here.
  assert.equal(problems.length, 1);
  assert.match(problems[0], /import\('hls\.js'\)/);
  assert.deepEqual(assets.slice(0, 2).map(({ files }) => files.map(file => file.replace(/^.*[\\/]/, ''))), [['7.a.js'], ['8.a.js']]);
});

test('finds a file in a folder named after its version', t => {
  const versioned = [{ name: 'core', file: 'ffmpeg/*/core.wasm', raw: 2, gzip: 1 }];
  const directory = build(t, { 'public/ffmpeg/core.wasm': null, 'public/ffmpeg/1a2b/core.wasm': 'wasm' });
  const { assets } = findDeferredAssets(directory, versioned);
  assert.deepEqual(assets[0].files, [join(directory, 'public/ffmpeg/1a2b/core.wasm')]);
  assert.deepEqual(findDeferredAssets(build(t), versioned).assets[0].files, []);
});

test('names the asset, its size and its budget when it is too large', t => {
  const compressible = auditPayloads(build(t, { '.next/static/chunks/7.a.js': 'a'.repeat(3072) }), budgets);
  assert.deepEqual(compressible.failures, ['engine is 3.00 KiB raw, over its budget of 2 KiB (.next/static/chunks/7.a.js)']);
  const { failures } = auditPayloads(build(t, { 'public/ffmpeg/core.wasm': randomBytes(1536) }), budgets);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^core is 1\.5\d KiB gzip, over its budget of 1 KiB \(public\/ffmpeg\/core\.wasm\)$/);
});

test('fails when a budgeted asset is missing', t => {
  const wasm = auditPayloads(build(t, { 'public/ffmpeg/core.wasm': null }), budgets);
  assert.equal(wasm.failures.length, 1);
  assert.match(wasm.failures[0], /^core: no separate file/);
  // A static import elsewhere leaves the dynamic one without a chunk of its own.
  const merged = auditPayloads(build(t, {
    '.next/react-loadable-manifest.json': JSON.stringify({
      '../../../packages/lightbird/src/players/hls-player.ts -> hls.js': { files: [] },
      '../../../packages/lightbird/src/players/hls-player.ts -> ./hls-recovery': { files: ['static/chunks/8.a.js'] },
    }),
  }), budgets);
  assert.match(merged.failures.join('\n'), /engine: no separate file/);
  assert.equal(auditPayloads(join(tmpdir(), 'no-lightbird-build'), budgets).failures.length, budgets.length);
});

test('fails when a deferred asset has no budget', t => {
  const { problems } = findDeferredAssets(build(t, {
    'public/decoder/ac3.wasm': 'wasm',
    'public/decoder/ac3.mjs': 'loader',
    '.next/static/media/demux.wasm': 'wasm',
    '.next/static/chunks/6.a.js': 'another worker',
    '.next/static/chunks/app/other-1.js': 'new Worker(t.tu(new URL(t.p+t.u(6),t.b)))',
  }), budgets.slice(1));
  assert.equal(problems.length, 5);
  for (const name of ["import('hls.js')", 'public/decoder/ac3.wasm', 'public/decoder/ac3.mjs', '.next/static/media/demux.wasm', '.next/static/chunks/6.a.js']) {
    assert(problems.some(problem => problem.includes(name)), name);
  }
});

test('tells unwanted requests from what native playback uses', () => {
  const deferred = new Map([['/_next/static/chunks/7.a.js', 'hls.js'], ['/ffmpeg/core.wasm', 'FFmpeg core WASM']]);
  const origin = 'http://127.0.0.1:9002';
  const reason = (path, type = 'fetch', contentType) => unwantedReason({ url: origin + path, type, contentType }, deferred);
  assert.equal(reason('/_next/static/chunks/7.a.js', 'script'), 'hls.js');
  assert.equal(reason('/_next/static/chunks/7.a.js?v=1', 'script'), 'hls.js');
  assert.equal(reason('/ffmpeg/core.wasm'), 'FFmpeg core WASM');
  assert.equal(reason('/other.wasm'), 'WASM');
  assert.equal(reason('/decoder', 'fetch', 'application/wasm'), 'WASM');
  assert.equal(reason('/live/master.m3u8'), 'HLS');
  assert.equal(reason('/master', 'fetch', 'application/vnd.apple.mpegurl'), 'HLS');
  assert.equal(reason('/movie.mpd'), 'DASH');
  assert.equal(reason('/movie', 'fetch', 'application/dash+xml; charset=utf-8'), 'DASH');
  assert.equal(reason('/any.js', 'worker'), 'worker');
  assert.equal(unwantedReason({ url: `blob:${origin}/1f2e`, type: 'worker' }, deferred), 'worker');

  assert.equal(reason('/_next/static/chunks/app/page-1.js', 'script'), null);
  assert.equal(reason('/clip.mp4', 'media', 'video/mp4'), null);
  assert.equal(unwantedReason({ url: `blob:${origin}/1f2e`, type: 'media' }, deferred), null);
  assert.equal(unwantedReason({ url: 'data:image/png;base64,AA==', type: 'image' }, deferred), null);
});
