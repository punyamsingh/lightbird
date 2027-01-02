'use strict';

/**
 * Makes the recordings in `fixtures` from FFmpeg's own test sources, with its muxer for Smooth
 * Streaming (`ismv`). It uses the `@ffmpeg/core` of this repository in Chromium, so nothing has
 * to be installed. Usage: node make-fixtures.cjs <folder>
 */

const { readFileSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { chromium } = require('playwright');

const [folder] = process.argv.slice(2);
if (!folder) throw new Error('Name the folder to write to.');
const core = join(__dirname, '../../packages/lightbird/node_modules/@ffmpeg/core/dist/esm');
const files = { '/ffmpeg-core.js': 'text/javascript', '/ffmpeg-core.wasm': 'application/wasm' };

const video = (size, rate) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=25:duration=12`, '-c:v', 'libx264',
  '-profile:v', 'baseline', '-preset', 'veryslow', '-pix_fmt', 'yuv420p', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0',
  '-b:v', rate, '-maxrate', rate, '-bufsize', rate];
const jobs = {
  video: video('320x180', '80k'),
  'video-small': video('160x90', '30k'),
  audio: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=12', '-ac', '2', '-c:a', 'aac', '-b:a', '24k'],
};
const mux = ['-map_metadata', '-1', '-fflags', '+bitexact', '-flags', '+bitexact', '-movflags', '+frag_keyframe+empty_moov',
  '-frag_duration', '2000000', '-min_frag_duration', '1900000', '-f', 'ismv', 'out.ismv'];

(async () => {
  const server = createServer(({ url }, response) => {
    if (files[url]) return response.setHeader('Content-Type', files[url]).end(readFileSync(join(core, url)));
    response.setHeader('Content-Type', 'text/html').end('<!doctype html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch();
  try {
    await Promise.all(Object.entries(jobs).map(async ([name, args]) => {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const bytes = await page.evaluate(async list => {
        const settings = btoa(JSON.stringify({ wasmURL: `${location.origin}/ffmpeg-core.wasm`, workerURL: '' }));
        const ffmpeg = await (await import('/ffmpeg-core.js')).default({ mainScriptUrlOrBlob: `${location.origin}/ffmpeg-core.js#${settings}` });
        ffmpeg.exec(...list);
        return Array.from(ffmpeg.FS.readFile('out.ismv'));
      }, [...args, ...mux]);
      writeFileSync(join(folder, `${name}.ismv`), Buffer.from(bytes));
    }));
  } finally {
    await browser.close();
    server.close();
  }
})();
