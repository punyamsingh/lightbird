'use strict';

/** Packs the packages the way they are published, with `workspace:` replaced by versions. */

const { exec } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const { basename, join, resolve } = require('node:path');
const { promisify } = require('node:util');

const PACKAGE_DIRS = ['packages/lightbird', 'packages/ui', 'packages/web-component'].map(dir => resolve(__dirname, '..', dir));
/** For pnpm, which is a script rather than an executable on Windows and so needs a shell. */
const runInShell = promisify(exec);

/** @returns {Promise<Record<string, string>>} The file name of each tarball in `folder`, by package name. */
async function packPackages(folder) {
  mkdirSync(folder, { recursive: true });
  return Object.fromEntries(await Promise.all(PACKAGE_DIRS.map(async dir => {
    const { stdout } = await runInShell(`pnpm pack --pack-destination "${folder}"`, { cwd: dir });
    return [require(join(dir, 'package.json')).name, basename(stdout.trim().split(/\r?\n/).pop())];
  })));
}

module.exports = { packPackages, runInShell };
