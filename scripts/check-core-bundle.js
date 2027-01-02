'use strict';

/**
 * Bundle-size budget + zero-cost FFmpeg guarantee check for `@lightbird/core`.
 *
 * Enforces two things (see issue #54):
 *
 *  1. The base entry points (`dist/index.js`, `dist/index.cjs`), with the files
 *     that they import statically, must NOT statically import any `@ffmpeg/*` package. A static import creates an
 *     unconditional dependency edge that defeats lazy loading — consumers who
 *     only play HTML5-native formats (MP4/WebM) would download FFmpeg code
 *     they never run. FFmpeg may only be reached through a dynamic `import()`
 *     (or the lazily-created Web Worker).
 *
 *  2. The gzipped base ESM entry with those files must stay under `MAX_GZIP_BYTES` so the
 *     "lightweight" promise can't silently regress.
 *
 * Run after `pnpm --filter @lightbird/core build`. Wired into CI via
 * `.github/workflows/test.yml`.
 */

const { readFileSync, existsSync } = require('node:fs');
const { gzipSync } = require('node:zlib');
const { join, posix } = require('node:path');

/**
 * Gzipped budget for the base `@lightbird/core` ESM entry point and the files it imports
 * statically. The bundler decides how the code is spread over them, so they count together.
 */
const MAX_GZIP_BYTES = 23 * 1024;

/**
 * An entry and every file of the package that loads with it. Dynamic imports do not count.
 *
 * @param {string} directory  The `dist` folder.
 * @param {string} entry      Path of the entry in that folder.
 * @returns {string[]}        Paths in that folder, the entry first.
 */
function staticFiles(directory, entry) {
  const files = new Set([entry]);
  for (const file of files) {
    const source = readFileSync(join(directory, file), 'utf8');
    const imports = file.endsWith('.cjs')
      ? /^(?:(?:var|const) \w+ = )?require\(['"](\.\.?\/[^'"]+)['"]\);/gm
      : /\b(?:from|import)\s*['"](\.\.?\/[^'"]+)['"]/g;
    for (const [, name] of source.matchAll(imports)) files.add(posix.join(posix.dirname(file), name));
  }
  return [...files];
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

    const buffers = staticFiles(distDir, file).map((name) => readFileSync(join(distDir, name)));
    const raw = buffers.reduce((sum, buf) => sum + buf.length, 0);
    const gz = buffers.reduce((sum, buf) => sum + gzipSync(buf, { level: 9 }).length, 0);
    const violations = buffers.flatMap((buf) => auditEntrySource(buf.toString('utf8')));

    console.log(`  ${label.padEnd(15)} ${kb(raw)} raw  -  ${kb(gz)} gzip, in ${buffers.length} files`);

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

module.exports = { auditEntrySource, staticFiles, MAX_GZIP_BYTES };
