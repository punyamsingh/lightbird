'use strict';

/**
 * Checks the packages as npm will get them: what is in them, that the versions match, that the
 * instructions in the READMEs lead somewhere, and that TypeScript finds the types.
 *
 * Run after building the packages. Needs no network. CI runs it, and so does `publish-packages.sh`
 * before it publishes, with `--release`: then the addresses in the docs also have to name the version
 * that is published. On a branch they can be a release behind.
 */

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { gzipSync } = require('node:zlib');
const { auditPackageFiles } = require('./check-package-files');
const { packPackages } = require('./pack-packages.cjs');

const ts = createRequire(resolve(__dirname, '../packages/web-component/package.json'))('typescript');

const RELEASE = process.argv.includes('--release');

/** What a page without a bundler loads for an MP4. It was 19.6 KB in January 2027. */
const MAX_ENTRY_GZIP = 20 * 1000;
const ENTRIES = ['lightbird-player.js', 'lightbird-player.global.js'];
/** Documented names in `dist/embed`. The chunks next to them have names that change. */
const EMBED_FILES = [...ENTRIES, 'core.js', 'captions.js', 'warnings.js', 'engine-worker.js', 'ffmpeg-worker.js', 'ffmpeg-class-worker.js', 'THIRD_PARTY_LICENSES.txt',
  'engine/engine.mjs', 'engine/engine.wasm', 'engine/wmv.mjs', 'engine/wmv.wasm', 'engine/manifest.json', 'engine/COPYING.LGPLv2.1', 'engine/THIRD_PARTY_NOTICES.txt'];

/** Has to compile for a package that an app has installed. */
const TYPE_TEST = `import { LightBirdPlayerElement, register, type LightBirdEventDetail, type MediaRequestPolicy } from '@lightbird/player';
const player: LightBirdPlayerElement = document.createElement('lightbird-player');
player.assetBase = '/player/engine';
const requests: MediaRequestPolicy = { rules: [{ origins: ['https://media.example.com'], credentials: 'include' }] };
player.requests = requests;
// This type comes from the core. Without it, anything would do here.
// @ts-expect-error
player.requests = 'include';
player.addEventListener('timeupdate', event => (event as CustomEvent<LightBirdEventDetail>).detail.currentTime.toFixed());
register('my-player');
`;
const TYPE_SETTINGS = {
  'bundler.ts': { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler },
  'import.mts': { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext },
  'require.cts': { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext },
};

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const targets = value => typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(targets);

function checkContents({ name, dir, manifest }) {
  for (const file of ['README.md', 'LICENSE', ...targets([manifest.main, manifest.module, manifest.types, manifest.customElements, manifest.exports].filter(Boolean))]) {
    assert(existsSync(join(dir, file)), `${file} is not in the package`);
  }
  const unwanted = readdirSync(dir, { recursive: true }).map(String).filter(file => /\.map$|ffmpeg-core\.|__tests__|(^|[\\/])\.env|\.tsbuildinfo$/.test(file));
  assert.deepEqual(unwanted, [], 'files that do not belong in the package');
  assert.deepEqual(auditPackageFiles(dir), [], 'files that the code points at');
  if (name !== '@lightbird/player') return;

  const embed = join(dir, 'dist/embed');
  for (const file of EMBED_FILES) assert(existsSync(join(embed, file)), `dist/embed/${file} is not in the package`);
  for (const file of ENTRIES) {
    const source = readFileSync(join(embed, file));
    const size = gzipSync(source, { level: 9 }).length;
    assert(size <= MAX_ENTRY_GZIP, `dist/embed/${file} has ${size} bytes with gzip, more than ${MAX_ENTRY_GZIP}`);
    assert.doesNotMatch(String(source), /\b(?:from|import)\s*["']/, `dist/embed/${file} has to be one file`);
  }
}

function checkVersions({ name, dir, manifest }, packages) {
  const { version } = packages[0].manifest;
  assert.equal(manifest.version, version, 'the packages have one version');
  for (const [dependency, range] of Object.entries({ ...manifest.dependencies, ...manifest.peerDependencies })) {
    assert.doesNotMatch(range, /^(workspace|link|file):/, `${dependency} has no version`);
    if (dependency.startsWith('@lightbird/')) assert(range.replace(/^[\^~]/, '') === version, `${dependency} is ${range}, not ${version}`);
  }
  const core = packages.find(other => other.name === '@lightbird/core').dir;
  if (name === '@lightbird/core') assert.equal(readJson(join(dir, 'dist/assets.json')).version, version);
  const engine = { '@lightbird/core': 'dist/engine', '@lightbird/player': 'dist/embed/engine' }[name];
  if (!engine) return;
  for (const [file, { sha256: expected }] of Object.entries(readJson(join(dir, engine, 'manifest.json')).files)) {
    assert.equal(sha256(join(dir, engine, file)), expected, `${engine}/${file} is not the one of its manifest`);
    assert.equal(expected, sha256(join(core, 'dist/engine', file)), `${engine}/${file} is not the one of the core`);
  }
}

/** Follows the install commands, imports, addresses and paths of a README. */
function checkReadme({ name, dir }, packages) {
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');
  const folderOf = other => packages.find(each => each.name === other)?.dir;
  const installs = [...readme.matchAll(/^(?:npm install|pnpm add|yarn add) (.+)$/gm)].flatMap(([, names]) => names.split(/\s+/));
  assert(installs.includes(name), `no command installs ${name}`);
  for (const installed of installs) assert(folderOf(installed), `${installed} is not one of the packages`);

  for (const [, specifier] of readme.matchAll(/^\s*(?:import|export)\b[^'"`\n]*['"](@lightbird\/[^'"]+)['"]/gm)) {
    const [, owner, path] = /^(@lightbird\/[\w-]+)(.*)$/.exec(specifier);
    const { manifest } = packages.find(each => each.name === owner) ?? {};
    assert(manifest?.exports[`.${path}`], `${specifier} cannot be imported`);
  }
  const { version } = packages[0].manifest;
  const addresses = [...readme.matchAll(/https:\/\/[\w.]+\/npm\/(@lightbird\/[\w-]+)@([^/]+)\/([^\s"'`)]+)/g)];
  for (const [address, owner, pinned, file] of addresses) {
    assert.match(pinned, /^\d+\.\d+\.\d+$/, `${address} has to name an exact version`);
    if (RELEASE) assert.equal(pinned, version, `${address} names another version`);
    assert(existsSync(join(folderOf(owner), file)), `${address} does not exist`);
  }
  for (const [path, owner, file] of readme.matchAll(/node_modules\/(@lightbird\/[\w-]+)\/([\w./-]*[\w-])/g)) {
    assert(existsSync(join(folderOf(owner), file)), `${path} does not exist`);
  }
  if (name !== '@lightbird/player') return;
  assert(addresses.length >= 2, 'the script and the module have an address each');
  const [, table] = /^## Standalone files$([\s\S]*?)^The classic script/m.exec(readme);
  for (const [, file] of table.matchAll(/`([\w.-]+(?:\.js|\/))`/g)) assert(existsSync(join(dir, 'dist/embed', file)), `dist/embed/${file} does not exist`);
  for (const [, file] of readme.matchAll(/`\/player\/([\w./-]+)`/g)) assert(existsSync(join(dir, 'dist/embed', file)), `dist/embed/${file} does not exist`);
}

function checkTypes(root) {
  for (const [file, settings] of Object.entries(TYPE_SETTINGS)) {
    writeFileSync(join(root, file), TYPE_TEST);
    const program = ts.createProgram([join(root, file)], {
      ...settings, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: [], strict: true, noEmit: true, skipLibCheck: true,
    });
    const problems = ts.getPreEmitDiagnostics(program).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n'));
    assert.deepEqual(problems, [], `types for ${file}`);
  }
}

async function main() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'lightbird-release-'));
  let failed = false;
  const check = (title, run) => {
    try {
      run();
      console.log(`  ok ${title}`);
    } catch (error) {
      failed = true;
      console.error(`  x ${title}\n    ${error.message.replaceAll('\n', '\n    ')}`);
    }
  };
  try {
    const packages = Object.entries(await packPackages(root)).map(([name, tarball]) => {
      const dir = join(root, 'node_modules', name);
      mkdirSync(dir, { recursive: true });
      // Relative paths: some versions of tar take the C: of Windows for a host.
      execFileSync('tar', ['-xzf', `../../../${tarball}`, '--strip-components=1'], { cwd: dir });
      return { name, dir, manifest: readJson(join(dir, 'package.json')) };
    });
    for (const each of packages) {
      check(`${each.name}: files`, () => checkContents(each));
      check(`${each.name}: versions`, () => checkVersions(each, packages));
      check(`${each.name}: README`, () => checkReadme(each, packages));
    }
    check('@lightbird/player: types for bundlers and for Node', () => checkTypes(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  if (failed) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
