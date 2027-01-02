import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const contract = readFileSync(new URL('../../../docs/public-api.md', import.meta.url), 'utf8');
const names = new Map([['@lightbird/player', new Set([
  'LightBirdPlayerElement', 'register', 'SubtitleSource', 'LightBirdEventDetail', 'PlaylistItem',
  'MediaRequestPolicy', 'MediaRequestRule', 'MediaRequest', 'MediaRequestKind', 'MediaRenewalRequest', 'RenewMediaSource',
])]]);

for (const line of contract.split(/\r?\n/)) {
  const row = line.match(/^\| `(@lightbird\/[^`]+)` \| [^|]+ \| ([^|]+) \|$/);
  if (!row) continue;
  const [, specifier, exports] = row;
  if (!names.has(specifier)) names.set(specifier, new Set());
  for (const [, name] of exports.matchAll(/`(\w+)`/g)) names.get(specifier).add(name);
}

assert.deepEqual([...names.keys()].sort(), [
  '@lightbird/core', '@lightbird/core/captions', '@lightbird/core/diagnostics', '@lightbird/core/fullscreen', '@lightbird/core/load-state', '@lightbird/core/react', '@lightbird/core/search',
  '@lightbird/core/source',
  '@lightbird/player', '@lightbird/player-react',
]);

const declarationChecks = [];
for (const [specifier, expected] of names) {
  const esm = fileURLToPath(import.meta.resolve(specifier));
  const cjs = require.resolve(specifier);
  assert.match(esm, /\.js$/);
  assert.match(cjs, /\.cjs$/);
  declarationChecks.push([specifier, esm.replace(/\.js$/, '.d.ts'), expected]);
  declarationChecks.push([specifier, cjs.replace(/\.cjs$/, '.d.cts'), expected]);
}

const program = ts.createProgram(declarationChecks.map(([, file]) => file), {
  module: ts.ModuleKind.NodeNext,
  skipLibCheck: true,
});
const checker = program.getTypeChecker();
for (const [specifier, file, expected] of declarationChecks) {
  const source = program.getSourceFile(file);
  assert(source, `Missing declarations for ${specifier}: ${file}`);
  const module = checker.getSymbolAtLocation(source);
  assert(module, `Expected an external module in ${file}`);
  const actual = checker.getExportsOfModule(module).map((symbol) => symbol.getName()).sort();
  assert.deepEqual(actual, [...expected].sort(), `Undocumented or missing exports in ${file}`);
}

const reactEsm = await import('@lightbird/core/react');
const reactCjs = require('@lightbird/core/react');
assert.equal(typeof reactEsm.useVideoPlayback, 'function');
assert.deepEqual(Object.keys(reactEsm).sort(), Object.keys(reactCjs).sort());

for (const file of ['styles.css', 'responsive.css']) {
  assert.equal(require.resolve(`@lightbird/player-react/${file}`),
    resolve(dirname(require.resolve('@lightbird/player-react')), file));
}

for (const [pkg, subpaths] of [
  ['@lightbird/core', ['.', './captions', './diagnostics', './fullscreen', './load-state', './react', './search', './source']],
  ['@lightbird/player', ['.', './custom-elements.json']],
  ['@lightbird/player-react', ['.', './responsive.css', './styles.css']],
]) {
  const manifest = resolve(dirname(require.resolve(pkg)), '../package.json');
  const { exports } = JSON.parse(readFileSync(manifest, 'utf8'));
  assert.deepEqual(Object.keys(exports).sort(), subpaths, `Unexpected import paths for ${pkg}`);
}

console.log('Public declarations, React ESM/CommonJS exports, and stylesheet paths verified.');
