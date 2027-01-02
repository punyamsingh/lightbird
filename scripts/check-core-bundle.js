'use strict';

/**
 * Bundle-size budget + zero-cost FFmpeg guarantee check for `@lightbird/core`.
 *
 * Enforces two things (see issue #54):
 *
 *  1. The base entry points (`dist/index.js`, `dist/index.cjs`) must NOT
 *     statically import any `@ffmpeg/*` package. A static import creates an
 *     unconditional dependency edge that defeats lazy loading — consumers who
 *     only play HTML5-native formats (MP4/WebM) would download FFmpeg code
 *     they never run. FFmpeg may only be reached through a dynamic `import()`
 *     (or the lazily-created Web Worker).
 *
 *  2. The base ESM entry, with every chunk that it imports statically, must stay
 *     under `MAX_GZIP_BYTES` gzipped so the "lightweight" promise can't silently
 *     regress. Counting `index.js` alone would miss code that the bundler moves
 *     into a chunk because a lazy file uses it too.
 *
 * Run after `pnpm --filter @lightbird/core build`. Wired into CI via
 * `.github/workflows/test.yml`.
 */

const { readFileSync, existsSync } = require('node:fs');
const { gzipSync } = require('node:zlib');
const { basename, join } = require('node:path');

/** Gzipped budget for what the base `@lightbird/core` ESM entry loads at startup, as the sum of its files. */
const MAX_GZIP_BYTES = 20.75 * 1024;

/**
 * The entry and the chunks it imports statically, directly or through each other.
 * A dynamic `import('./chunk.js')` loads later, so it does not count.
 *
 * @param {string} file                      The entry, such as `index.js`.
 * @param {(file: string) => string} read    Returns the source of a file.
 * @returns {Map<string, string>}            Source by file name.
 */
function startupFiles(file, read, found = new Map()) {
  if (found.has(file)) return found;
  const source = read(file);
  found.set(file, source);
  const imports = /(?:\b(?:im|ex)port\b[^;'"()]*?|\brequire\(\s*)['"](\.\/[^'"]+)['"]/g;
  for (const [, path] of source.matchAll(imports)) startupFiles(basename(path), read, found);
  return found;
}

/**
 * Scans a built entry-point source for static `@ffmpeg/*` imports.
 * Dynamic `import('@ffmpeg/*')` is allowed and expected — only static
 * `import ... from` / `require()` edges are flagged.
 *
 * @param {string} source  Built JS source (ESM or CJS).
 * @returns {string[]}      Violation messages — empty array means clean.
 */
function auditEntrySource(source) {
  const violations = [];
  // `[^;]*?` (not `[^;\n]*`) so a line-broken `import { ... } \n from '@ffmpeg/*'`
  // is still caught — it spans newlines but stays within one statement.
  const staticEsmFrom = /import\b[^;]*?\bfrom\s*['"]@ffmpeg\/[^'"]+['"]/;
  const staticEsmBare = /import\s+['"]@ffmpeg\/[^'"]+['"]/;
  const staticCjs = /\brequire\(\s*['"]@ffmpeg\/[^'"]+['"]\s*\)/;

  if (staticEsmFrom.test(source) || staticEsmBare.test(source)) {
    violations.push('static ESM import of an `@ffmpeg/*` package');
  }
  if (staticCjs.test(source)) {
    violations.push('static CJS require of an `@ffmpeg/*` package');
  }
  return violations;
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function main() {
  const distDir = join(__dirname, '..', 'packages', 'lightbird', 'dist');
  const entries = [
    { label: 'ESM  index.js', file: 'index.js', enforceBudget: true },
    { label: 'CJS  index.cjs', file: 'index.cjs', enforceBudget: false },
  ];

  let failed = false;
  console.log('@lightbird/core — base bundle audit (issue #54)\n');

  for (const { label, file, enforceBudget } of entries) {
    const path = join(distDir, file);
    if (!existsSync(path)) {
      console.error(
        `  x ${label}: not found — run \`pnpm --filter @lightbird/core build\` first`,
      );
      failed = true;
      continue;
    }

    const read = name => readFileSync(join(distDir, name), 'utf8');
    // The CommonJS entry is a single file.
    const sources = enforceBudget ? [...startupFiles(file, read).values()] : [read(file)];
    const raw = sources.reduce((sum, source) => sum + Buffer.byteLength(source), 0);
    const gz = sources.reduce((sum, source) => sum + gzipSync(source, { level: 9 }).length, 0);
    const violations = sources.flatMap(auditEntrySource);

    console.log(`  ${label.padEnd(15)} ${kb(raw)} raw  -  ${kb(gz)} gzip, in ${sources.length} files`);

    for (const violation of violations) {
      console.error(`    x ${violation} — FFmpeg must stay behind a dynamic import()`);
      failed = true;
    }
    if (enforceBudget && gz > MAX_GZIP_BYTES) {
      console.error(
        `    x gzipped size ${kb(gz)} exceeds budget ${kb(MAX_GZIP_BYTES)}`,
      );
      failed = true;
    }
  }

  console.log('');
  if (failed) {
    console.error(
      'Bundle audit FAILED — the base @lightbird/core entry must stay ' +
        'FFmpeg-free and within budget.',
    );
    process.exit(1);
  }
  console.log('Bundle audit passed — base entry is FFmpeg-free and within budget.');
}

if (require.main === module) {
  main();
}

module.exports = { auditEntrySource, startupFiles, MAX_GZIP_BYTES };
