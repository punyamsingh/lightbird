const { createHash } = require('crypto');
const { existsSync, readFileSync } = require('fs');
const { join } = require('path');

const root = join(__dirname, '..'); // apps/web/
const ENGINE_DIR = join(root, '..', '..', 'wasm', 'dist');
const CORE_DIR = join(root, 'node_modules', '@ffmpeg', 'core');
if (!existsSync(CORE_DIR)) throw new Error('@ffmpeg/core is not installed. Run pnpm install.');

/**
 * Changes with the media engine and with the FFmpeg core. It names the folder that both are
 * served from, so that browsers can keep the files for good.
 */
const ASSET_VERSION = createHash('sha256')
  .update(readFileSync(join(ENGINE_DIR, 'manifest.json')))
  .update(readFileSync(join(CORE_DIR, 'package.json')))
  .digest('hex')
  .slice(0, 12);

module.exports = { ASSET_BASE: `/ffmpeg/${ASSET_VERSION}`, CORE_DIR, ENGINE_DIR };
