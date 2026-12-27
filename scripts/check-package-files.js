'use strict';

/**
 * Checks that the files a built package points at are in the package.
 *
 * Bundlers turn `new Worker(new URL('./worker.js', import.meta.url))` into a build step, so a
 * URL to a file that is not published breaks the build of every app that imports the package.
 * The web app does not notice, because it compiles the packages from their source. The same
 * goes for relative imports, which are checked too.
 *
 * Run after building the packages. Wired into CI via `.github/workflows/test.yml`.
 */

const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs');
const { dirname, join, relative, resolve, sep } = require('node:path');

const PACKAGE_DIRS = ['packages/lightbird', 'packages/ui', 'packages/web-component'];

const REFERENCES = [
  // new URL('./file', <any base>)
  /\bnew URL\(\s*(["'`])(\.{1,2}\/[^"'`]+)\1/g,
  // new URL('file', import.meta.url), but not a full URL or a path from the site root
  /\bnew URL\(\s*(["'`])((?![a-z][a-z\d+.-]*:|[/.])[^"'`]+)\1\s*,\s*import\.meta\.url/gi,
  // from './file', import './file', import('./file'), require('./file')
  /\b(?:from|import|import\(|require\()\s*(["'])(\.{1,2}\/[^"']+)\1/g,
];

/**
 * @param {string} source Built JS source (ESM or CJS).
 * @returns {string[]}    The relative files it points at.
 */
function findRelativeReferences(source) {
  const found = REFERENCES.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => match[2].replace(/[?#].*$/, '')));
  return [...new Set(found)];
}

/** Built JS files under `dir`. */
function listScripts(dir) {
  return readdirSync(dir, { recursive: true })
    .map((file) => join(dir, String(file)))
    .filter((file) => /\.[cm]?js$/.test(file));
}

/**
 * @param {string} packageDir Folder with the package.json of a built package.
 * @returns {string[]}        Violation messages. An empty array means clean.
 */
function auditPackageFiles(packageDir) {
  const { files } = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
  const published = files.map((file) => resolve(packageDir, file));
  const isPublished = (path) =>
    existsSync(path) &&
    statSync(path).isFile() &&
    published.some((root) => path === root || path.startsWith(root + sep));

  const dist = join(packageDir, 'dist');
  if (!existsSync(dist)) return ['dist not found. Build the package first.'];

  return listScripts(dist).flatMap((script) =>
    findRelativeReferences(readFileSync(script, 'utf8'))
      .filter((reference) => !isPublished(resolve(dirname(script), reference)))
      .map((reference) =>
        `${relative(packageDir, script).split(sep).join('/')} points at ${reference}, ` +
        'which is not in the package'));
}

function main() {
  let failed = false;
  for (const dir of PACKAGE_DIRS) {
    const violations = auditPackageFiles(join(__dirname, '..', dir));
    console.log(`  ${violations.length ? 'x' : 'ok'} ${dir}`);
    for (const violation of violations) console.error(`    x ${violation}`);
    failed ||= violations.length > 0;
  }
  if (failed) process.exit(1);
}

if (require.main === module) {
  main();
}

module.exports = { auditPackageFiles, findRelativeReferences };
