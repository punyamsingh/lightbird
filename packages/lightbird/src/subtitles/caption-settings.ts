/** Text colour, background and edge together, so that every choice can be read on any picture. */
export type CaptionLook =
  | 'default' | 'white-on-black' | 'yellow-on-black' | 'black-on-white' | 'white-outline' | 'yellow-outline';

/** Where captions sit, in percent of the room that the player has for them. */
export interface CaptionPosition {
  /** 0 is the left edge, 100 the right one. */
  x: number;
  /** 0 is the top edge, 100 the bottom one. */
  y: number;
}

/** What a viewer has set for all captions. */
export interface CaptionPreferences {
  look: CaptionLook;
  /** Text size in percent of the usual one, from 50 to 200. */
  size: number;
  /** `null` leaves captions where the player or the subtitle file puts them. */
  position: CaptionPosition | null;
  /** Also applies the rest to subtitles that bring styles of their own. */
  restyle: boolean;
}

/** The subtitle that is turned on. */
export interface CaptionTrack {
  /** Tells it apart from the other subtitles of the same video. */
  name: string;
  /** It has styles and positions of its own, as ASS subtitles do. */
  styled?: boolean;
  /** It is stored as pictures, so only its timing can change. */
  picture?: boolean;
  /** Only the browser can draw it, and nothing here applies. */
  browserOnly?: boolean;
}

/** A file, an address, or the ID that the page has for the video. */
export type CaptionMedia = File | string | { id: string };

/** Everything a settings menu shows. A new object after each change. */
export interface CaptionState {
  readonly preferences: Readonly<CaptionPreferences>;
  /** How many seconds later the subtitle shows. Negative is earlier. */
  readonly offset: number;
  readonly track: Readonly<CaptionTrack> | null;
}

export const CAPTION_LOOKS: ReadonlyArray<{ value: CaptionLook; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: 'white-on-black', label: 'White on black' },
  { value: 'yellow-on-black', label: 'Yellow on black' },
  { value: 'black-on-white', label: 'Black on white' },
  { value: 'white-outline', label: 'White with outline' },
  { value: 'yellow-outline', label: 'Yellow with outline' },
];
export const CAPTION_SIZE = { min: 50, max: 200, step: 10 } as const;
/** In seconds. `nudge` is what the buttons add, and `step` what an arrow key does. */
export const CAPTION_OFFSET = { limit: 300, step: 0.1, nudge: 0.5 } as const;

const DEFAULTS: Readonly<CaptionPreferences> = { look: 'default', size: 100, position: null, restyle: false };
const PREFERENCES_KEY = 'lightbird-captions';
const TIMING_KEY = 'lightbird-caption-timing';
/** Older ones make room for newer ones. */
const KEPT_TIMINGS = 200;

const between = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Reads what an older or newer version, or somebody else, may have stored. */
function sane(value: unknown): CaptionPreferences {
  const { look, size, position, restyle } = Object(value) as Partial<Record<keyof CaptionPreferences, unknown>>;
  const { x, y } = Object(position) as Partial<Record<keyof CaptionPosition, unknown>>;
  return {
    look: CAPTION_LOOKS.find((known) => known.value === look)?.value ?? DEFAULTS.look,
    size: isNumber(size) ? between(size, CAPTION_SIZE.min, CAPTION_SIZE.max) : DEFAULTS.size,
    position: isNumber(x) && isNumber(y) ? { x: between(x, 0, 100), y: between(y, 0, 100) } : null,
    restyle: restyle === true,
  };
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    // Damaged, or the page may not store anything.
    return null;
  }
}

function write(key: string, value: object, empty: boolean): void {
  try {
    if (empty) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The settings then last as long as the page.
  }
}

/** A short name for a long text, so that no file name or signed address is stored (cyrb53). */
function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** What stays the same when the viewer opens this again. `null` for an address of this visit only. */
function identify(media: CaptionMedia | null): string | null {
  if (!media) return null;
  if (typeof media === 'object' && 'id' in media) return `id\n${media.id}`;
  if (typeof media !== 'string') return `file\n${media.name}\n${media.size}`;
  if (/^blob:/i.test(media)) return null;
  try {
    return `url\n${new URL(media, document.baseURI).href.split('#', 1)[0]}`;
  } catch {
    return `url\n${media}`;
  }
}

/**
 * The caption settings of a viewer. Look, size and position are kept for every video, and the
 * timing only for one subtitle of one video.
 */
export class CaptionSettings {
  private current: CaptionState;
  private media: string | null = null;
  /** Timings set since the video was opened, by subtitle. They hold where nothing can be stored. */
  private readonly session = new Map<string, number>();
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.current = { preferences: sane(read(PREFERENCES_KEY)), offset: 0, track: null };
  }

  /** Bound, as is `subscribe`, for React's `useSyncExternalStore`. */
  readonly getState = (): CaptionState => this.current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Names the video that is open. */
  setMedia(media: CaptionMedia | null): void {
    this.media = identify(media);
    this.session.clear();
    this.change({ offset: this.storedOffset(this.current.track) });
  }

  /** Names the subtitle that is turned on, and brings its timing back. */
  setTrack(track: CaptionTrack | null): void {
    const before = this.current.track;
    const same = (['styled', 'picture', 'browserOnly'] as const).every((kind) => !track?.[kind] === !before?.[kind]);
    if (track?.name === before?.name && same) return;
    this.change({ track, offset: this.storedOffset(track) });
  }

  update(changes: Partial<CaptionPreferences>): void {
    const preferences = sane({ ...this.current.preferences, ...changes });
    // Only what differs, so that a better default reaches everyone who did not choose.
    const chosen = Object.entries(preferences).filter(([name, value]) => value !== DEFAULTS[name as keyof CaptionPreferences]);
    write(PREFERENCES_KEY, Object.fromEntries(chosen), !chosen.length);
    this.change({ preferences });
  }

  /** Brings back the look, size and position, and leaves the timing. */
  reset(): void {
    this.update(DEFAULTS);
  }

  /** Shows the subtitle that is turned on this many seconds later, or earlier when negative. */
  setOffset(seconds: number): void {
    const { track } = this.current;
    if (!track || track.browserOnly || !isNumber(seconds)) return;
    const { limit } = CAPTION_OFFSET;
    // Not -0.
    const offset = Number(between(seconds, -limit, limit).toFixed(1)) || 0;
    this.storeOffset(track, offset);
    this.change({ offset });
  }

  private change(changes: Partial<CaptionState>): void {
    this.current = { ...this.current, ...changes };
    this.listeners.forEach((listener) => listener());
  }

  private storedOffset(track: CaptionTrack | null): number {
    if (!track || track.browserOnly) return 0;
    const stored = () => {
      const key = digest(`${this.media}\n${track.name}`);
      return timings().find(([name]) => name === key)?.[1];
    };
    return this.session.get(track.name) ?? (this.media === null ? undefined : stored()) ?? 0;
  }

  private storeOffset(track: CaptionTrack, offset: number): void {
    this.session.set(track.name, offset);
    if (this.media === null) return;
    const key = digest(`${this.media}\n${track.name}`);
    const kept = timings().filter(([name]) => name !== key);
    if (offset) kept.push([key, offset]);
    write(TIMING_KEY, kept.slice(-KEPT_TIMINGS), !kept.length);
  }
}

function timings(): Array<[string, number]> {
  const stored = read(TIMING_KEY);
  return Array.isArray(stored)
    ? stored.filter((entry): entry is [string, number] =>
      Array.isArray(entry) && typeof entry[0] === 'string' && isNumber(entry[1]) && Math.abs(entry[1]) <= CAPTION_OFFSET.limit)
    : [];
}

/** Such as `0.5 seconds later`, for a menu and for a screen reader. */
export function describeCaptionOffset(offset: number): string {
  const seconds = Math.abs(offset);
  return offset ? `${seconds} ${seconds === 1 ? 'second' : 'seconds'} ${offset > 0 ? 'later' : 'earlier'}` : 'In time';
}
