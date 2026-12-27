export type ShortcutAction =
  | 'play-pause'
  | 'seek-forward-5'
  | 'seek-backward-5'
  | 'seek-forward-30'
  | 'seek-backward-30'
  | 'volume-up'
  | 'volume-down'
  | 'mute'
  | 'fullscreen'
  | 'next-item'
  | 'prev-item'
  | 'screenshot'
  | 'show-shortcuts'
  | 'next-chapter'
  | 'prev-chapter'
  | 'frame-step-forward'
  | 'frame-step-backward'
  | 'loop-toggle'
  | 'ab-loop-cycle';

export interface ShortcutBinding {
  action: ShortcutAction;
  label: string;
  defaultKey: string;
  key: string;
  modifiers?: {
    ctrl?: boolean;
    shift?: boolean;
    alt?: boolean;
  };
}

export const DEFAULT_SHORTCUTS: ShortcutBinding[] = [
  { action: 'play-pause',       label: 'Play / Pause',         defaultKey: ' ',          key: ' ' },
  { action: 'seek-forward-5',   label: 'Seek Forward 5s',      defaultKey: 'ArrowRight', key: 'ArrowRight' },
  { action: 'seek-backward-5',  label: 'Seek Backward 5s',     defaultKey: 'ArrowLeft',  key: 'ArrowLeft' },
  { action: 'seek-forward-30',  label: 'Seek Forward 30s',     defaultKey: 'ArrowRight', key: 'ArrowRight', modifiers: { shift: true } },
  { action: 'seek-backward-30', label: 'Seek Backward 30s',    defaultKey: 'ArrowLeft',  key: 'ArrowLeft',  modifiers: { shift: true } },
  { action: 'volume-up',        label: 'Volume Up',            defaultKey: 'ArrowUp',    key: 'ArrowUp' },
  { action: 'volume-down',      label: 'Volume Down',          defaultKey: 'ArrowDown',  key: 'ArrowDown' },
  { action: 'mute',             label: 'Toggle Mute',          defaultKey: 'm',          key: 'm' },
  { action: 'fullscreen',       label: 'Toggle Fullscreen',    defaultKey: 'f',          key: 'f' },
  { action: 'next-item',        label: 'Next in Playlist',     defaultKey: 'n',          key: 'n' },
  { action: 'prev-item',        label: 'Previous in Playlist', defaultKey: 'p',          key: 'p' },
  { action: 'screenshot',       label: 'Screenshot',           defaultKey: 's',          key: 's', modifiers: { ctrl: true } },
  { action: 'show-shortcuts',   label: 'Show Shortcuts Help',  defaultKey: '?',          key: '?' },
  { action: 'next-chapter',     label: 'Next Chapter',         defaultKey: ']',          key: ']' },
  { action: 'prev-chapter',     label: 'Previous Chapter',     defaultKey: '[',          key: '[' },
  { action: 'frame-step-forward',  label: 'Step Forward One Frame',  defaultKey: '.', key: '.' },
  { action: 'frame-step-backward', label: 'Step Backward One Frame', defaultKey: ',', key: ',' },
  { action: 'loop-toggle',         label: 'Toggle Loop',             defaultKey: 'l', key: 'l' },
  { action: 'ab-loop-cycle',       label: 'A-B Loop (Set/Cycle)',    defaultKey: 'r', key: 'r' },
];

const STORAGE_KEY = 'lightbird-shortcuts';

type Modifiers = NonNullable<ShortcutBinding['modifiers']>;

/**
 * A rebound shortcut as it is stored. A string is the key alone, and the
 * binding keeps the modifiers of its default. An object carries its own
 * modifiers and lists only the ones that are held.
 */
type StoredShortcut = string | { key: string; modifiers?: Modifiers };

/**
 * Only the modifiers that are held, always in the same order, so that two
 * sets can be compared as JSON. A missing modifier and `false` are the same.
 */
function heldModifiers(modifiers?: Modifiers): Modifiers {
  const held: Modifiers = {};
  for (const m of ['ctrl', 'shift', 'alt'] as const) {
    if (modifiers?.[m]) held[m] = true;
  }
  return held;
}

/**
 * Reads the saved bindings. An action with no saved binding, or with a
 * malformed one, gets its default. A key saved on its own keeps the modifiers
 * of the default binding: that is the format releases up to 2.0.1 wrote.
 */
export function loadShortcuts(): ShortcutBinding[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return DEFAULT_SHORTCUTS;
    const overrides: Partial<Record<ShortcutAction, StoredShortcut>> = JSON.parse(saved);
    return DEFAULT_SHORTCUTS.map(s => {
      const o = overrides[s.action];
      if (typeof o === 'string') return { ...s, key: o };
      if (typeof o?.key === 'string') return { ...s, key: o.key, modifiers: heldModifiers(o.modifiers) };
      // Nothing stored for this action, or an entry of neither shape.
      return { ...s };
    });
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

/**
 * Saves the bindings that differ from the defaults. A binding with the
 * modifiers of its default is stored as its key alone. Any other binding is
 * stored as `{ key, modifiers }`, so a rebind that adds or drops Ctrl, Shift
 * or Alt comes back as it was made.
 */
export function saveShortcuts(bindings: ShortcutBinding[]): void {
  const overrides: Partial<Record<ShortcutAction, StoredShortcut>> = {};
  for (const b of bindings) {
    const modifiers = heldModifiers(b.modifiers);
    const standard = DEFAULT_SHORTCUTS.find(s => s.action === b.action);
    if (JSON.stringify(modifiers) !== JSON.stringify(heldModifiers(standard?.modifiers))) {
      overrides[b.action] = { key: b.key, modifiers };
    } else if (b.key !== b.defaultKey) {
      overrides[b.action] = b.key;
    }
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
}

/**
 * True when the event is the binding's key, held with the binding's
 * modifiers. Ctrl and Alt compare exactly. Shift does too, except for a symbol
 * or digit in a binding that does not ask for Shift. An event with the Meta
 * key held never matches.
 */
export function matchesShortcut(e: KeyboardEvent, binding: ShortcutBinding): boolean {
  const { key } = e;
  // Command and the Windows key belong to the browser and the system.
  if (e.metaKey || key.toLowerCase() !== binding.key.toLowerCase()) return false;
  const { ctrl, shift, alt } = heldModifiers(binding.modifiers);
  if (!!ctrl !== e.ctrlKey || !!alt !== e.altKey) return false;
  // A printable character that has no upper and lower case, such as "?", "."
  // or "1". Which of these a key press produces already depends on Shift, and
  // on the keyboard layout: "?" needs Shift on a US keyboard, "." needs it on
  // a French one.
  const caseless = key.length === 1 && key.trim() !== '' && key.toLowerCase() === key.toUpperCase();
  // Letters, Space and named keys compare Shift exactly, so Shift+ArrowRight
  // stays a different shortcut from ArrowRight.
  return !!shift === e.shiftKey || (!shift && caseless);
}

export function isInteractiveElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  // Block only real text-entry surfaces. Buttons/links are skipped so
  // shortcuts keep working after the user clicks any toolbar control —
  // VLC / YouTube / Spotify behave the same way.
  if (el.matches('input, textarea, select, [contenteditable]') || el.contentEditable === 'true') return true;
  // Honour open dialogs / popover content so a focused radio/menu item
  // there can still consume Space/Enter/arrow keys.
  return !!el.closest(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]',
  );
}

export function formatShortcutKey(binding: ShortcutBinding): string {
  const mods: string[] = [];
  if (binding.modifiers?.ctrl) mods.push('Ctrl');
  if (binding.modifiers?.shift) mods.push('Shift');
  if (binding.modifiers?.alt) mods.push('Alt');
  const key = binding.key === ' ' ? 'Space' : binding.key;
  return [...mods, key].join(' + ');
}
