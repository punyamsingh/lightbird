"use client";

import { configureLightBird } from "@lightbird/core";

// The folder name has the version of the files in it. See scripts/asset-version.js.
configureLightBird({ assetBase: process.env.NEXT_PUBLIC_ASSET_BASE });

/** In the layout, so that the setting is made before any player opens a video. */
export function PlayerAssets() {
  return null;
}
