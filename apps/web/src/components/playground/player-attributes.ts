import { WEB_COMPONENT_FEATURES, type PlaygroundConfig } from "@/lib/playground-snippet";

/**
 * Every attribute the playground sets on `<lightbird-player>`, in the order they are applied:
 * the playlist goes first, because the element ignores `src` while it has one.
 */
export const PLAYER_ATTRIBUTES = [
  "sources",
  "src",
  "controls",
  "nativecontrols",
  "autoplay",
  "muted",
  "poster",
  "subtitles",
] as const;

export type PlayerAttribute = (typeof PLAYER_ATTRIBUTES)[number];

/**
 * What each attribute of the live `<lightbird-player>` should be for a configuration: a value
 * to set (empty for a bare attribute) or `null` to remove it. These are the attributes
 * `generateSnippet` writes, so the preview shows what the copied code will do.
 */
export function playerAttributes(config: PlaygroundConfig): Record<PlayerAttribute, string | null> {
  const playlist = (config.sources?.length ?? 0) >= 2;
  const features = WEB_COMPONENT_FEATURES.filter((feature) => config.features?.includes(feature) ?? true);
  // Every feature, or none at all, is a bare `controls`; only a subset is an allow-list.
  const allowList = features.length > 0 && features.length < WEB_COMPONENT_FEATURES.length;
  const bare = (on: boolean) => (on ? "" : null);
  return {
    sources: playlist ? JSON.stringify(config.sources) : null,
    src: playlist ? null : config.src || null,
    controls: config.controls ? (allowList ? features.join(" ") : "") : null,
    // The browser's own controls only replace the styled bar where there is a bar to replace.
    nativecontrols: bare(config.controls && config.nativeControls),
    autoplay: bare(config.autoPlay),
    muted: bare(config.muted),
    poster: config.poster || null,
    subtitles: config.subtitleUrl
      ? JSON.stringify([{ src: config.subtitleUrl, label: "Subtitles", srclang: "en" }])
      : null,
  };
}

/** Bring a `<lightbird-player>` in line with `config`, leaving its other attributes alone. */
export function applyPlayerAttributes(player: Element, config: PlaygroundConfig): void {
  const attributes = playerAttributes(config);
  for (const name of PLAYER_ATTRIBUTES) {
    const value = attributes[name];
    if (value === null) player.removeAttribute(name);
    else player.setAttribute(name, value);
  }
}
