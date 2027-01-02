// Writes dist/assets.json: what this version of the package downloads, and when. Run after tsup.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const read = (path) => readFileSync(new URL(path, import.meta.url));
const readJson = (path) => JSON.parse(read(path));

/** Sizes in bytes. Every file counts on its own, as a server sends it. */
function measure(files) {
  const total = { files, raw: 0, gzip: 0, brotli: 0 };
  for (const file of files) {
    const data = read(`dist/${file}`);
    total.raw += data.length;
    total.gzip += gzipSync(data, { level: 9 }).length;
    total.brotli += brotliCompressSync(data).length;
  }
  return total;
}

/** A built file and everything it imports before it runs. */
function withStaticImports(entry) {
  const found = new Set([entry]);
  for (const file of found) {
    for (const [, path] of String(read(`dist/${file}`)).matchAll(/\b(?:from|import)\s*["'](\.[^"']+)["']/g)) {
      found.add(join(dirname(file), path).replaceAll('\\', '/'));
    }
  }
  return [...found];
}

/** The FFmpeg core is installed next to the package, not part of it. */
function describeCore() {
  const root = 'node_modules/@ffmpeg/core/';
  if (!existsSync(new URL(`${root}package.json`, import.meta.url))) return undefined;
  const { version, license } = readJson(`${root}package.json`);
  const size = (file) => statSync(new URL(`${root}dist/umd/${file}`, import.meta.url)).size;
  return { version, license, raw: size('ffmpeg-core.js') + size('ffmpeg-core.wasm') };
}

const manifest = {
  version: readJson('package.json').version,
  core: measure(withStaticImports('index.js')),
  workers: {
    engine: measure(withStaticImports('workers/engine-worker.js')),
    ffmpeg: measure(withStaticImports('workers/ffmpeg-worker.js')),
  },
  engine: readJson('dist/engine/manifest.json'),
  ffmpegCore: describeCore(),
};
writeFileSync(new URL('dist/assets.json', import.meta.url), `${JSON.stringify(manifest, null, 2)}\n`);
