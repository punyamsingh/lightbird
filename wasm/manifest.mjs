// Records what a build contains, so that a size or feature change shows up in review.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const [demuxers, decoders, parsers, emscripten] = process.argv.slice(2);
const versions = Object.fromEntries(
  readFileSync(new URL('versions.env', import.meta.url), 'utf8').trim().split('\n').map((line) => {
    const at = line.indexOf('=');
    return [line.slice(0, at), line.slice(at + 1)];
  }),
);
const files = Object.fromEntries(['engine.mjs', 'engine.wasm'].map((name) => {
  const data = readFileSync(new URL(`dist/${name}`, import.meta.url));
  return [name, {
    raw: data.length,
    gzip: gzipSync(data, { level: 9 }).length,
    brotli: brotliCompressSync(data).length,
    sha256: createHash('sha256').update(data).digest('hex'),
  }];
}));
const manifest = {
  ffmpeg: { tag: versions.FFMPEG_TAG, commit: versions.FFMPEG_COMMIT, license: 'LGPL-2.1-or-later' },
  emscripten,
  image: versions.EMSDK_IMAGE,
  demuxers: demuxers.split(','),
  decoders: decoders.split(','),
  parsers: parsers.split(','),
  files,
};
writeFileSync(new URL('dist/manifest.json', import.meta.url), `${JSON.stringify(manifest, null, 2)}\n`);
console.table(files);
