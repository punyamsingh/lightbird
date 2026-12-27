import { WEB_COMPONENT_FEATURES, type PlaygroundConfig, type WebComponentFeature } from "@/lib/playground-snippet";

/**
 * Hosted videos, so the Web Component can be tried without a file. They are HLS streams
 * because of where this page runs: the site is cross-origin isolated, so a video element may
 * only load a file from another site that sends a `Cross-Origin-Resource-Policy` header,
 * and the public sample hosts do not. A stream is fetched by the engine with CORS instead,
 * which they allow.
 */
export const SAMPLES: readonly { name: string; url: string }[] = [
  {
    name: "Big Buck Bunny",
    url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
  },
  {
    name: "Sintel",
    url: "https://d2zihajmogu5jn.cloudfront.net/sintel/master.m3u8",
  },
];

/** Three films for demonstrating the `sources` attribute: the two samples and one more. */
export const SAMPLE_PLAYLIST: readonly { src: string; title: string }[] = [
  ...SAMPLES.map(({ name, url }) => ({ src: url, title: name })),
  {
    src: "https://d2zihajmogu5jn.cloudfront.net/tears-of-steel/playlist.m3u8",
    title: "Tears of Steel",
  },
];

/** What the options panel edits. The video itself is chosen beside the preview. */
export type PlaygroundOptions = {
  controls: boolean;
  nativeControls: boolean;
  autoPlay: boolean;
  muted: boolean;
  /** Play the sample playlist instead of the single video. */
  playlist: boolean;
  /** The control-bar features left switched on. */
  features: readonly WebComponentFeature[];
  /** The two URL fields, exactly as typed. */
  poster: string;
  subtitleUrl: string;
};

/**
 * The two addresses as the preview uses them. They follow the fields only once the visitor has
 * finished with one: set on the element with every key, each partly typed address would be
 * requested by the browser, and some of those belong to somebody else.
 */
export type PreviewUrls = Pick<PlaygroundOptions, "poster" | "subtitleUrl">;

/** The player's own defaults: the styled control bar with every feature, and nothing else. */
export const defaultOptions: PlaygroundOptions = {
  controls: true,
  nativeControls: false,
  autoPlay: false,
  muted: false,
  playlist: false,
  features: WEB_COMPONENT_FEATURES,
  poster: "",
  subtitleUrl: "",
};

/** `features` with one feature switched the other way. */
export function toggleFeature(
  features: readonly WebComponentFeature[],
  feature: WebComponentFeature,
): WebComponentFeature[] {
  return features.includes(feature) ? features.filter((other) => other !== feature) : [...features, feature];
}

/**
 * Stands in for a local file in the snippet: the address the file is played from only
 * works in this tab.
 */
export function hostedPlaceholder(fileName: string): string {
  return `https://your-cdn.example.com/${encodeURIComponent(fileName)}`;
}

/** The configuration behind the preview and the snippet, for a video at `src`. */
export function toConfig(options: PlaygroundOptions, src: string): PlaygroundConfig {
  return {
    src,
    poster: options.poster.trim() || undefined,
    controls: options.controls,
    nativeControls: options.nativeControls,
    autoPlay: options.autoPlay,
    muted: options.muted,
    subtitleUrl: options.subtitleUrl.trim() || undefined,
    features: [...options.features],
    sources: options.playlist ? [...SAMPLE_PLAYLIST] : undefined,
  };
}
