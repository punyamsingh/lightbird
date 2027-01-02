import type { ReactNode } from "react";

/** The icons of the control bar. The custom element has most of them as slots, but no `chapters` or `more`, and `icon-live` as well. */
export type PlayerIconName =
  | "play" | "pause" | "previous" | "next" | "volume" | "muted" | "audio" | "quality" | "subtitles"
  | "pip" | "settings" | "chapters" | "more" | "playlist" | "fullscreen" | "exit-fullscreen";

/** Icons of your own, by name. They are decoration: the name of each button stays as it is. */
export type PlayerIcons = Partial<Record<PlayerIconName, ReactNode>>;

/** The icon of the page, or else the one of the player. */
export function pickIcon(icons: PlayerIcons | undefined, name: PlayerIconName, usual: ReactNode): ReactNode {
  const own = icons?.[name];
  return own == null ? usual : <span aria-hidden="true" className="inline-flex shrink-0">{own}</span>;
}
