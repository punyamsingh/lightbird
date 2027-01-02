const { cpSync, rmSync } = require('fs');
const { join } = require('path');
const { ASSET_BASE, CORE_DIR, ENGINE_DIR } = require('./asset-version');

const publicDir = join(__dirname, '..', 'public');
const dest = join(publicDir, ASSET_BASE);

// Folders of earlier versions would be deployed with this one.
rmSync(join(publicDir, 'ffmpeg'), { recursive: true, force: true });
cpSync(ENGINE_DIR, dest, { recursive: true });
cpSync(join(CORE_DIR, 'dist', 'umd'), dest, { recursive: true });
console.log(`Copied the media engine and @ffmpeg/core to public${ASSET_BASE}/`);
