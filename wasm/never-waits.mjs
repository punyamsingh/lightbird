// Lists the functions that are never running while the engine waits for a read, for ASYNCIFY_REMOVE.
//
// Asyncify cannot tell where a call through a function pointer goes, so by itself it also prepares
// decoders for a wait. Only libavformat and the reader in engine.c ever wait. The other libraries do
// not call them, so every function that only those have can be left alone.
import { readFileSync, writeFileSync } from 'node:fs';

// The folder with the symbols of each library, and the map of a linked engine.
const [folder, map, output] = process.argv.slice(2);
const symbols = (library) => readFileSync(`${folder}/${library}.names`, 'utf8').split('\n')
  .map((line) => / [tTwW] (\w+)$/.exec(line)?.[1]).filter(Boolean);

const source = ['engine.c', 'decoders.h'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
const own = [...source.matchAll(/^(?:EMSCRIPTEN_KEEPALIVE |static )[\w *]*?\b(\w+)\(/gm)].map(([, name]) => name);
const decodes = (name) => /^lb_(audio|video|subtitle)_|^(prepare_mixer|microseconds)$/.test(name);

const mayWait = new Set([...symbols('libavformat'), ...own.filter((name) => !decodes(name))]);
const neverWaits = new Set([
  ...symbols('libavcodec'), ...symbols('libswresample'), ...own.filter(decodes),
  // These two kinds call functions that they are given.
  ...symbols('libavutil').filter((name) => !/^av_(fifo|tree)_/.test(name)),
].filter((name) => !mayWait.has(name)));
if (!mayWait.has('avformat_find_stream_info') || !mayWait.has('read_bytes') || !neverWaits.has('avcodec_send_packet')) {
  throw new Error('The symbols of the libraries could not be read.');
}

// The linker adds a number to all but the first of several functions with one name. The list cannot hold
// the dot before it, so these need a pattern, which must not fit a function that may wait.
const linked = readFileSync(map, 'utf8').trim().split('\n').map((line) => line.slice(line.indexOf(':') + 1));
const plain = (name) => name.replace(/(\.\d+|\.llvm\.\d+)+$/, '');
const list = new Set(neverWaits);
for (const name of linked) {
  const start = plain(name);
  if (name === start || !neverWaits.has(start)) continue;
  if (linked.every((other) => !other.startsWith(start) || neverWaits.has(plain(other)))) list.add(`${start}*`);
}
writeFileSync(output, [...list].sort().join('\n'));
