export type Keycap = {
  id: string;
  /** What is printed on the key: one or more symbols, separated by spaces. */
  cap: string;
  /** What the player does with it. */
  action: string;
  /** The `KeyboardEvent.key` values that press it. Letters are listed in lower case. */
  keys: readonly string[];
};

/** A handful of the player's default shortcuts, in the order the card shows them. */
export const keycaps: readonly Keycap[] = [
  { id: "play", cap: "Space", action: "Play", keys: [" "] },
  { id: "fullscreen", cap: "F", action: "Fullscreen", keys: ["f"] },
  { id: "seek", cap: "← →", action: "Seek 5s", keys: ["ArrowLeft", "ArrowRight"] },
  { id: "mute", cap: "M", action: "Mute", keys: ["m"] },
  { id: "chapters", cap: "[ ]", action: "Chapters", keys: ["[", "]"] },
  { id: "shortcuts", cap: "?", action: "All shortcuts", keys: ["?"] },
];

/** The part of a key press that decides whether a keycap lights up. */
export type KeyPress = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** The pressed key is being typed into a field. */
  typing: boolean;
};

/**
 * The keycap a key press lights up, if any. Combinations with Ctrl, Alt or the command key
 * belong to the browser, and keys typed into a field are text, so neither counts.
 */
export function keycapFor({ key, ctrlKey, metaKey, altKey, typing }: KeyPress): Keycap | undefined {
  if (ctrlKey || metaKey || altKey || typing) return undefined;
  const pressed = key.length === 1 ? key.toLowerCase() : key;
  return keycaps.find(({ keys }) => keys.includes(pressed));
}
