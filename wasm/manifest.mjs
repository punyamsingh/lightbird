// Records what a build contains, so that a size or feature change shows up in review.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const [demuxers, decoders, parsers, emscripten, zlib, ...extra] = process.argv.slice(2);
/** Each is `name=codec,codec`. */
const addons = extra.map((text) => {
  const [name, codecs] = text.split('=');
  return { name, files: [`${name}.mjs`, `${name}.wasm`], codecs: codecs.split(',') };
});
const versions = Object.fromEntries(
  readFileSync(new URL('versions.env', import.meta.url), 'utf8').trim().split('\n').map((line) => {
    const at = line.indexOf('=');
    return [line.slice(0, at), line.slice(at + 1)];
  }),
);
const files = Object.fromEntries(['engine.mjs', 'engine.wasm', ...addons.flatMap((addon) => addon.files)].map((name) => {
  const data = readFileSync(new URL(`dist/${name}`, import.meta.url));
  return [name, {
    raw: data.length,
    gzip: gzipSync(data, { level: 9 }).length,
    brotli: brotliCompressSync(data).length,
    sha256: createHash('sha256').update(data).digest('hex'),
  }];
}));
const manifest = {
  // The package refuses an engine with another number. See ENGINE_INTERFACE in engine-module.ts.
  interface: Number(versions.ENGINE_INTERFACE),
  ffmpeg: { tag: versions.FFMPEG_TAG, commit: versions.FFMPEG_COMMIT, license: 'LGPL-2.1-or-later' },
  emscripten,
  image: versions.EMSDK_IMAGE,
  // What else is linked in. The texts are in THIRD_PARTY_NOTICES.txt.
  components: [
    { name: 'Emscripten runtime', version: emscripten, license: 'MIT OR NCSA' },
    { name: 'musl', version: `Emscripten ${emscripten}`, license: 'MIT' },
    { name: 'compiler-rt', version: `Emscripten ${emscripten}`, license: 'Apache-2.0 WITH LLVM-exception' },
    { name: 'zlib', version: zlib, license: 'Zlib' },
  ],
  demuxers: demuxers.split(','),
  decoders: decoders.split(','),
  parsers: parsers.split(','),
  // Decoders that the package downloads when a file needs one of them.
  addons,
  files,
};
writeFileSync(new URL('dist/manifest.json', import.meta.url), `${JSON.stringify(manifest, null, 2)}\n`);
console.table(files);
