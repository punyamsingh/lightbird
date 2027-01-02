// Temporary: lists the functions that are never on the stack while the engine waits for a read.
// Only avformat and the reader in engine.c wait. Decoders, parsers and the mixer do not call them.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [work, source] = process.argv.slice(2);
const symbols = (name) => {
  const file = `${work}/${name}.names`;
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').map((line) => /^\S*\s+[tTwW] (\S+)$/.exec(line)?.[1]).filter(Boolean);
};
const definitions = [...readFileSync(source, 'utf8').matchAll(/^(?:EMSCRIPTEN_KEEPALIVE |static )[\w *]*?\b(\w+)\(/gm)].map(([, name]) => name);
const decoding = (name) => /^lb_(audio|video)_|^prepare_mixer$|^microseconds$/.test(name);
const keep = new Set([...symbols('libavformat'), ...definitions.filter((name) => !decoding(name))]);
const quiet = new Set([
  ...symbols('libavcodec'), ...symbols('libswresample'), ...definitions.filter(decoding),
  // These two kinds call back into code that is handed to them.
  ...symbols('libavutil').filter((name) => !/^av_(fifo|tree)/.test(name)),
].filter((name) => !keep.has(name)));

const linked = readFileSync(`${work}/named.mjs.symbols`, 'utf8').trim().split('\n').map((line) => line.slice(line.indexOf(':') + 1));
const base = (name) => name.replace(/(\.\d+|\.llvm\.\d+)+$/, '');
const list = new Set([...quiet].filter((name) => /^\w+$/.test(name)));
// The linker numbers functions of the same name. A dot cannot be written in the list, so these need a pattern.
let ambiguous = 0;
for (const name of linked.filter((n) => n !== base(n) && quiet.has(base(n)))) {
  const start = base(name);
  if (linked.some((other) => other.startsWith(start) && !quiet.has(base(other)))) ambiguous++;
  else list.add(`${start}*`);
}
writeFileSync(`${work}/remove.txt`, [...list].join('\n'));
console.log(`SLIM ${JSON.stringify({ linked: linked.length, quiet: linked.filter((n) => quiet.has(base(n))).length, listed: list.size, ambiguous })}`);
