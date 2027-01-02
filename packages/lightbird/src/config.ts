export interface LightBirdConfig {
  /**
   * Folder with the files of the media engine and the FFmpeg core, as a path or a URL.
   * Another origin has to allow this page with CORS. Default `/ffmpeg`.
   */
  assetBase?: string
  /** Folder of the FFmpeg core for `getFFmpeg()` only. Default `assetBase` when set, else unpkg. */
  ffmpegCDN?: string
}

// Every entry point of the package has a copy of this module. They share one configuration.
const KEY = Symbol.for('@lightbird/core/config')
const shared = globalThis as { [KEY]?: LightBirdConfig }

/** Takes effect for media that is opened afterwards. */
export function configureLightBird(options: LightBirdConfig): void {
  shared[KEY] = { ...shared[KEY], ...options }
}

export function getConfig(): LightBirdConfig {
  return shared[KEY] ?? {}
}

/** The asset folder as an absolute URL without a slash at the end: a worker can have another base. */
export function getAssetBase(): string {
  return new URL(getConfig().assetBase ?? '/ffmpeg', document.baseURI).href.replace(/\/+$/, '')
}
