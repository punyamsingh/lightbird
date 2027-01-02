import type { LiveWindow } from '@lightbird/core';
import type { FullscreenController } from '@lightbird/core/fullscreen';
import type { Captions } from './captions';
import { paintRange } from './range';

/**
 * Styled, framework-agnostic control bar for `<lightbird-player>`.
 *
 * Plain DOM (no framework) so it can live inside the element's shadow root. It
 * drives a real `<video>` element and mirrors the React player's chrome:
 * play/pause, a scrubber with played fill, time, volume, a subtitle (CC) track
 * picker, picture-in-picture, a settings menu (playback-speed presets + video
 * filters), and fullscreen.
 *
 * `createControlBar` returns the root element plus `update()` (re-sync UI to the
 * media/track state — call after tracks change) and `destroy()`.
 */

export interface ControlBar {
  /** The control-bar root element to append into the shadow root. */
  element: HTMLElement;
  /** Re-sync the controls to the current media/track state. */
  update: () => void;
  setLiveControls: (controls: { read: () => LiveWindow | null; seek: (time?: number) => void } | null) => void;
  /**
   * Supply selectable audio tracks (e.g. from the core MKV/HLS player). The
   * audio button + menu appear only when there are two or more tracks. Pass an
   * empty array to hide them again.
   */
  setAudioTracks: (
    tracks: AudioTrackOption[],
    activeId: string,
    onSelect: (id: string) => void,
  ) => void;
  setStreamSubtitles: (selection: StreamSubtitleSelection | null) => void;
  /** Adds the caption settings to the Subtitles menu. */
  setCaptions: (added: Captions) => void;
  /**
   * Supply HLS quality renditions. The quality button + menu appear only when
   * there are two or more levels. `requestedIndex` is the user's choice (-1 =
   * Auto) and sets the checked item. `playingIndex` is the rendition on screen
   * (-1 = unknown) and is labelled "(playing)". Pass an empty array to hide them
   * again.
   */
  setQualityLevels: (
    levels: QualityLevelOption[],
    requestedIndex: number,
    playingIndex: number,
    onSelect: (index: number) => void,
  ) => void;
  /**
   * Supply playlist entries. Prev/next buttons and a playlist menu appear only
   * when there are two or more entries and the `playlist` feature is enabled.
   * Pass an empty array to hide them.
   */
  setPlaylist: (
    items: PlaylistEntry[],
    activeIndex: number,
    onSelect: (index: number) => void,
  ) => void;
  /** Detach all listeners. Safe to call more than once. */
  destroy: () => void;
}

interface StreamSubtitleSelection {
  tracks: Array<{ id: string; name: string; forced?: boolean; styled?: boolean; picture?: boolean }>;
  activeId: string;
  /** The browser draws them in a way that the caption settings cannot change. */
  browserOnly?: boolean;
  /** `forced: false` also hides forced subtitles, which otherwise show while the stream's are off. */
  onSelect: (id: string, options?: { forced: boolean }) => void;
}

/** A selectable audio track surfaced in the control bar's audio menu. */
export interface AudioTrackOption {
  id: string;
  name: string;
}

/** A selectable HLS quality rendition surfaced in the control bar's quality menu. */
export interface QualityLevelOption {
  /** hls.js level index; `-1` means automatic (ABR) selection. */
  index: number;
  name: string;
  bitrate: number;
}

/** A playlist entry surfaced in the control bar's playlist menu. */
export interface PlaylistEntry {
  title: string;
}

/** Individually toggleable control-bar features. */
export type ControlFeature =
  | 'play'
  | 'seek'
  | 'volume'
  | 'time'
  | 'audio'
  | 'quality'
  | 'subtitles'
  | 'pip'
  | 'settings'
  | 'fullscreen'
  | 'playlist';

/** Every feature, in render order — the default when no allow-list is given. */
export const ALL_FEATURES: readonly ControlFeature[] = [
  'play',
  'seek',
  'volume',
  'time',
  'audio',
  'quality',
  'subtitles',
  'pip',
  'settings',
  'fullscreen',
  'playlist',
];

const FEATURE_SET = new Set<string>(ALL_FEATURES);

/**
 * Parse the `controls` attribute value into a feature allow-list.
 *
 * A bare `controls` (empty/whitespace value) enables everything. Otherwise the
 * value is a space-separated allow-list, e.g. `"play volume fullscreen"`;
 * unknown tokens are ignored.
 */
export function parseControlFeatures(value: string | null): Set<ControlFeature> {
  const trimmed = (value ?? '').trim();
  if (trimmed === '') return new Set(ALL_FEATURES);
  const requested = trimmed.split(/\s+/).filter((t) => FEATURE_SET.has(t)) as ControlFeature[];
  // An allow-list that matched nothing valid falls back to "all" rather than an
  // empty, unusable bar.
  return requested.length > 0 ? new Set(requested) : new Set(ALL_FEATURES);
}

/** Stylesheet for the control bar, concatenated into the element's `<style>`. */
export const CONTROL_STYLES = `
  :host { --lb-accent: #1f9bff; }

  .lb-controls {
    position: absolute;
    left: 0; right: 0; bottom: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 28px 12px 10px;
    font: 13px/1.2 system-ui, sans-serif;
    color: #fff;
    background: linear-gradient(to top, rgba(0,0,0,.75), rgba(0,0,0,.35) 55%, transparent);
    opacity: 0;
    transition: opacity .2s ease;
    pointer-events: none;
  }
  :host(:hover) .lb-controls,
  :host(:focus-within) .lb-controls,
  .lb-controls[data-show="1"] { opacity: 1; pointer-events: auto; }

  /* Touch / coarse-pointer devices have no hover — keep the bar reachable. */
  @media (hover: none), (pointer: coarse) {
    .lb-controls { opacity: 1; pointer-events: auto; }
  }

  .lb-row { display: flex; align-items: center; gap: 8px; }
  .lb-spacer { flex: 1; }

  .lb-btn {
    appearance: none;
    border: 0;
    background: transparent;
    color: #fff;
    padding: 4px;
    margin: 0;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 6px;
    line-height: 0;
  }
  .lb-btn:hover { background: rgba(255,255,255,.15); }
  .lb-btn:focus-visible { outline: 2px solid var(--lb-accent); outline-offset: 1px; }
  .lb-btn svg, .lb-btn ::slotted(*) { width: var(--lb-icon-size, 20px); height: var(--lb-icon-size, 20px); }
  .lb-btn svg { fill: currentColor; }
  .lb-btn[hidden] { display: none; }
  .lb-go-live { width: auto; padding-inline: 0.5rem; gap: 0.25rem; white-space: nowrap; }

  .lb-time { font-variant-numeric: tabular-nums; opacity: .9; white-space: nowrap; }
  .lb-cc.lb-active, .lb-pip.lb-active { color: var(--lb-accent); }

  .lb-range {
    appearance: none;
    -webkit-appearance: none;
    height: 4px;
    border-radius: 999px;
    background: rgba(255,255,255,.25);
    cursor: pointer;
    outline: none;
  }
  .lb-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 12px; height: 12px;
    border-radius: 50%;
    background: var(--_thumb, #fff);
    border: 0;
  }
  .lb-range::-moz-range-thumb {
    width: 12px; height: 12px;
    border: 0;
    border-radius: 50%;
    background: var(--_thumb, #fff);
  }
  .lb-range:focus-visible { outline: 2px solid var(--lb-accent); outline-offset: 2px; }

  .lb-seek {
    width: 100%;
    height: var(--lb-timeline-height, 4px);
    --_fill: var(--lb-timeline-color, var(--lb-accent));
    --_track: var(--lb-timeline-track, rgba(255,255,255,.25));
    --_thumb: var(--lb-timeline-thumb, #fff);
  }
  .lb-volume { width: 80px; }

  /* Pop-up menus (subtitles, settings) */
  .lb-menu {
    position: absolute;
    right: 12px;
    bottom: 50px;
    min-width: 184px;
    max-height: 260px;
    overflow-y: auto;
    padding: 6px;
    border-radius: 10px;
    background: rgba(24,24,27,.97);
    box-shadow: 0 8px 24px rgba(0,0,0,.45);
    display: none;
    flex-direction: column;
    gap: 1px;
  }
  .lb-menu[data-open="1"] { display: flex; }
  .lb-menu-label {
    font-size: 10px;
    letter-spacing: .06em;
    text-transform: uppercase;
    opacity: .55;
    padding: 8px 8px 3px;
  }
  .lb-menu-item {
    appearance: none;
    border: 0;
    background: transparent;
    color: #fff;
    text-align: left;
    padding: 7px 8px;
    border-radius: 6px;
    cursor: pointer;
    font: inherit;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .lb-menu-item:hover { background: rgba(255,255,255,.1); }
  .lb-menu-item:focus-visible,
  .lb-reset:focus-visible { outline: 2px solid var(--lb-accent); outline-offset: -2px; }
  .lb-menu-item::before {
    content: "";
    width: 14px;
    flex: 0 0 14px;
    opacity: 0;
  }
  .lb-menu-item.lb-checked { color: var(--lb-accent); }
  /* The second declaration gives the mark empty alt text, so it stays out of the
     item's accessible name. Browsers without that syntax keep the first. */
  .lb-menu-item.lb-checked::before { content: "✓"; content: "✓" / ""; opacity: 1; font-size: 12px; }
  .lb-menu-divider { height: 1px; margin: 5px 4px; background: rgba(255,255,255,.12); }
  .lb-filter { padding: 5px 8px 7px; }
  .lb-filter > span { display: flex; justify-content: space-between; font-size: 12px; opacity: .85; margin-bottom: 5px; }
  .lb-filter .lb-range { width: 100%; }
  .lb-reset {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--lb-accent);
    cursor: pointer;
    font: inherit;
    text-align: left;
    padding: 7px 8px;
    border-radius: 6px;
  }
  .lb-reset:hover { background: rgba(255,255,255,.1); }
`;

const TRIANGLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const GEAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 00.12-.61l-1.92-3.32a.49.49 0 00-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54A.48.48 0 0014.4 2h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 00-.59.22L2.74 8.87a.49.49 0 00.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 00-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1112 8.4a3.6 3.6 0 010 7.2z"/></svg>';
/** By the name of the slot that replaces it, after `icon-`. */
const ICONS = {
  play: TRIANGLE,
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
  previous: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
  volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 00-2.5-4v8a4.5 4.5 0 002.5-4z"/></svg>',
  muted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13 .41L14.59 8 12 10.59 9.41 8 8 9.41 10.59 12 8 14.59 9.41 16 12 13.41 14.59 16 16 14.59 13.41 12 16 9.41z"/></svg>',
  live: TRIANGLE,
  audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10.55A4 4 0 1014 17V7h4V3h-6z"/></svg>',
  quality: GEAR,
  subtitles: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 4H5a2 2 0 00-2 2v12a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-4a1 1 0 011-1h3a1 1 0 011 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1a1 1 0 01-1 1h-3a1 1 0 01-1-1v-4a1 1 0 011-1h3a1 1 0 011 1v1z"/></svg>',
  pip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 7h-8v6h8V7zm2-4H3a2 2 0 00-2 2v14a2 2 0 002 2h18a2 2 0 002-2V5a2 2 0 00-2-2zm0 16.01H3V4.98h18v14.03z"/></svg>',
  settings: GEAR,
  playlist: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10h11v2H3v-2zm0-4h11v2H3V6zm0 8h7v2H3v-2zm13-1v6l5-3-5-3z"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>',
  'exit-fullscreen': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/></svg>',
};

/** An icon that the page can replace with an element of its own. */
const icon = (name: keyof typeof ICONS): string => `<slot name="icon-${name}">${ICONS[name]}</slot>`;

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface FilterSpec {
  key: 'brightness' | 'contrast' | 'saturate' | 'hue';
  label: string;
  min: number;
  max: number;
  unit: string;
  def: number;
}

const FILTERS: FilterSpec[] = [
  { key: 'brightness', label: 'Brightness', min: 0, max: 200, unit: '%', def: 100 },
  { key: 'contrast', label: 'Contrast', min: 0, max: 200, unit: '%', def: 100 },
  { key: 'saturate', label: 'Saturation', min: 0, max: 200, unit: '%', def: 100 },
  { key: 'hue', label: 'Hue', min: 0, max: 360, unit: '°', def: 0 },
];

/** A filter value with its unit spelled out, for `aria-valuetext`. */
function spokenFilterValue(spec: FilterSpec, value: number): string {
  return spec.key === 'hue' ? `${value} degrees` : `${value}%`;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

/** Format a bitrate in bps to a human-friendly string (e.g. "5 Mbps"). */
function formatBitrate(bitsPerSecond: number): string {
  const mbps = bitsPerSecond / 1_000_000;
  return mbps >= 10 ? `${Math.round(mbps)} Mbps` : `${Math.round(mbps * 10) / 10} Mbps`;
}

/** The name is that of its icon and, with `-button`, of its CSS part. */
function makeButton(name: keyof typeof ICONS, label: string, cls: string = name): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `lb-btn lb-${cls}`;
  btn.setAttribute('part', `button ${name}-button`);
  btn.setAttribute('aria-label', label);
  btn.innerHTML = icon(name);
  return btn;
}

/** True when the runtime exposes the Picture-in-Picture API. */
function pipSupported(video: HTMLVideoElement): boolean {
  return (
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    (document as Document).pictureInPictureEnabled === true &&
    typeof (video as HTMLVideoElement).requestPictureInPicture === 'function'
  );
}

/**
 * Build the control bar for a media element.
 *
 * @param video     The `<video>` the controls drive.
 * @param host      The custom element.
 * @param fullscreen  Enters and leaves fullscreen. Call `update()` when that has happened.
 * @param features  Allow-list of features to render. Defaults to all.
 * @param onSubtitles  Called when the Subtitles menu has something to choose, also again.
 */
/**
 * Text tracks that a stream added to its element. They cannot be removed, and are not subtitles of the next
 * source. The controls can come and go in between, so this does not belong to them.
 */
const streamTextTracks = new WeakSet<TextTrack>();

/** Notes the text tracks of the stream in the element, before or while another source takes its place. */
export function noteStreamTextTracks(video: HTMLVideoElement): void {
  const files = new Set(Array.from(video.querySelectorAll('track'), node => node.track));
  Array.from(video.textTracks ?? []).filter(track => !files.has(track)).forEach(track => streamTextTracks.add(track));
}

export function createControlBar(
  video: HTMLVideoElement,
  host: HTMLElement,
  fullscreen: Pick<FullscreenController, 'isFullscreen' | 'toggle'>,
  features: Set<ControlFeature> = new Set(ALL_FEATURES),
  onSubtitles?: () => void,
): ControlBar {
  const has = (f: ControlFeature): boolean => features.has(f);

  const root = document.createElement('div');
  root.className = 'lb-controls';
  root.setAttribute('part', 'controls');

  // ── Scrubber ──────────────────────────────────────────────────────────
  const seek = document.createElement('input');
  seek.type = 'range';
  seek.className = 'lb-range lb-seek';
  seek.min = '0';
  seek.max = '100';
  seek.step = 'any';
  seek.value = '0';
  seek.setAttribute('aria-label', 'Seek');
  seek.setAttribute('part', 'timeline');

  // ── Bottom row ────────────────────────────────────────────────────────
  const row = document.createElement('div');
  row.className = 'lb-row';

  const prevBtn = makeButton('previous', 'Previous', 'prev');
  prevBtn.hidden = true;
  const playBtn = makeButton('play', 'Play');
  const nextBtn = makeButton('next', 'Next');
  nextBtn.hidden = true;
  const muteBtn = makeButton('volume', 'Mute', 'mute');

  const volume = document.createElement('input');
  volume.type = 'range';
  volume.className = 'lb-range lb-volume';
  volume.min = '0';
  volume.max = '1';
  volume.step = '0.05';
  volume.value = String(video.volume);
  volume.setAttribute('aria-label', 'Volume');
  volume.setAttribute('part', 'volume');

  const time = document.createElement('span');
  let liveControls: Parameters<ControlBar['setLiveControls']>[0] = null;
  const goLive = makeButton('live', 'Go Live', 'go-live');
  goLive.append(Object.assign(document.createElement('span'), { textContent: 'Go Live' }));
  goLive.hidden = true;
  goLive.addEventListener('click', () => liveControls?.seek());
  const setLiveControls: ControlBar['setLiveControls'] = controls => {
    liveControls = controls;
    syncTime();
  };
  time.className = 'lb-time';
  time.setAttribute('part', 'time');
  time.textContent = '0:00 / 0:00';

  const spacer = document.createElement('span');
  spacer.className = 'lb-spacer';

  const audioBtn = makeButton('audio', 'Audio track');
  audioBtn.hidden = true;
  const qualityBtn = makeButton('quality', 'Quality');
  qualityBtn.hidden = true;
  const ccBtn = makeButton('subtitles', 'Subtitles', 'cc');
  ccBtn.hidden = true;
  const pipBtn = makeButton('pip', 'Picture in picture');
  pipBtn.hidden = !pipSupported(video);
  const settingsBtn = makeButton('settings', 'Settings');
  const playlistBtn = makeButton('playlist', 'Playlist');
  playlistBtn.hidden = true;
  const fsBtn = makeButton('fullscreen', 'Fullscreen', 'fs');

  // Append only the affordances enabled by the feature allow-list. The dynamic
  // controls (audio/subtitles/pip/playlist) also guard their show-logic on `has()`.
  if (has('playlist')) row.append(prevBtn);
  if (has('play')) row.append(playBtn);
  if (has('playlist')) row.append(nextBtn);
  if (has('volume')) row.append(muteBtn, volume);
  if (has('time')) row.append(time);
  if (has('seek')) row.append(goLive);
  row.append(spacer);
  if (has('audio')) row.append(audioBtn);
  if (has('quality')) row.append(qualityBtn);
  if (has('subtitles')) row.append(ccBtn);
  if (has('pip')) row.append(pipBtn);
  if (has('settings')) row.append(settingsBtn);
  if (has('playlist')) row.append(playlistBtn);
  if (has('fullscreen')) row.append(fsBtn);

  // ── Menus ─────────────────────────────────────────────────────────────
  const audioMenu = document.createElement('div');
  audioMenu.className = 'lb-menu lb-audio-menu';

  const qualityMenu = document.createElement('div');
  qualityMenu.className = 'lb-menu lb-quality-menu';

  const subtitleMenu = document.createElement('div');
  subtitleMenu.className = 'lb-menu lb-subtitle-menu';

  const settingsMenu = document.createElement('div');
  settingsMenu.className = 'lb-menu lb-settings-menu';

  const playlistMenu = document.createElement('div');
  playlistMenu.className = 'lb-menu lb-playlist-menu';

  // Parallel arrays: triggers[i] opens menus[i] (used for aria + outside-click).
  const menus = [audioMenu, qualityMenu, subtitleMenu, settingsMenu, playlistMenu];
  const triggers = [audioBtn, qualityBtn, ccBtn, settingsBtn, playlistBtn];
  menus.forEach((menu, i) => {
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('part', 'menu');
    menu.setAttribute('aria-label', triggers[i].getAttribute('aria-label')!);
    triggers[i].setAttribute('aria-haspopup', 'dialog');
    triggers[i].setAttribute('aria-expanded', 'false');
  });

  if (has('seek')) root.append(seek);
  root.append(row, audioMenu, qualityMenu, subtitleMenu, settingsMenu, playlistMenu);

  // ── State / helpers ───────────────────────────────────────────────────
  let scrubbing = false;
  const filterValues: Record<FilterSpec['key'], number> = {
    brightness: 100,
    contrast: 100,
    saturate: 100,
    hue: 0,
  };

  // Tracked from the video's own events. `document.pictureInPictureElement`
  // reports the host for a video inside a shadow root, so it never equals it.
  let pipActive = false;
  const isPip = (): boolean => pipActive;
  const anyMenuOpen = (): boolean => menus.some((m) => m.dataset.open === '1');

  let captions: Captions | undefined;
  const refreshShow = (): void => {
    root.dataset.show = video.paused || anyMenuOpen() ? '1' : '0';
    if (captions) captions.layer.dataset.raised = root.dataset.show;
  };

  // Keep each trigger's aria-expanded in step with its menu's open state.
  const syncMenuAria = (): void => {
    for (let i = 0; i < menus.length; i++) {
      triggers[i].setAttribute('aria-expanded', String(menus[i].dataset.open === '1'));
    }
  };
  const menuControls = (menu: HTMLElement): HTMLElement[] =>
    Array.from(menu.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'));
  const closeMenus = (restoreFocus = false): void => {
    const active = menus.findIndex((menu) => menu.dataset.open === '1');
    for (const menu of menus) menu.dataset.open = '0';
    syncMenuAria();
    refreshShow();
    if (restoreFocus) triggers[active]?.focus();
    if (captionPage) closeCaptionPage();
  };
  const toggleMenu = (menu: HTMLElement): void => {
    if (menu.dataset.open === '1') {
      closeMenus(true);
      return;
    }
    closeMenus();
    // All of it stays inside a small player, above the row of buttons.
    if (host.clientHeight) menu.style.maxHeight = `${Math.min(260, host.clientHeight - 56)}px`;
    menu.dataset.open = '1';
    syncMenuAria();
    refreshShow();
    menuControls(menu)[0]?.focus();
  };

  const replaceMenuItems = (menu: HTMLElement, items: HTMLElement[]): void => {
    const index = menuControls(menu).findIndex((item) => item.matches(':focus'));
    menu.replaceChildren(...items);
    if (index >= 0) {
      const controls = menuControls(menu);
      controls[Math.min(index, controls.length - 1)]?.focus();
    }
  };

  root.addEventListener('keydown', (event) => {
    const menu = menus.find((panel) => panel.dataset.open === '1');
    if (!menu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenus(true);
      return;
    }
    if (event.key !== 'Tab' || !menu.contains(event.target as Node)) return;
    const controls = menuControls(menu);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  });

  const applyFilters = (): void => {
    video.style.filter =
      `brightness(${filterValues.brightness}%) contrast(${filterValues.contrast}%)` +
      ` saturate(${filterValues.saturate}%) hue-rotate(${filterValues.hue}deg)`;
  };

  /** Find the currently showing text track index, or -1 for none. */
  let streamSubtitles: StreamSubtitleSelection | null = null;

  // ── Sync functions ────────────────────────────────────────────────────
  const syncPlay = (): void => {
    playBtn.innerHTML = icon(video.paused ? 'play' : 'pause');
    playBtn.setAttribute('aria-label', video.paused ? 'Play' : 'Pause');
    refreshShow();
  };

  const syncVolume = (): void => {
    const muted = video.muted || video.volume === 0;
    muteBtn.innerHTML = icon(muted ? 'muted' : 'volume');
    muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    volume.value = String(muted ? 0 : video.volume);
    volume.setAttribute('aria-valuetext', `${Math.round(Number(volume.value) * 100)}%`);
    paintRange(volume);
  };

  /**
   * Whether the element has come to its place in the source. A live stream is known before that, and the element
   * stands at zero and then at a place that the engine still corrects. Later seeks do not change the answer.
   */
  let hasPlace = false;
  const onEmptied = (): void => { hasPlace = false; };
  /** Without a place, the stream is about to start where live playback belongs, and nobody is behind. */
  const livePosition = (live: LiveWindow): number => {
    hasPlace ||= video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    return hasPlace ? video.currentTime : live.target;
  };

  const isBehindLive = (live: LiveWindow, position: number): boolean =>
    live.edge > live.start && position < live.target - 0.5;

  const liveValueText = (live: LiveWindow, position: number): string =>
    isBehindLive(live, position) ? Math.max(0, Math.round(live.edge - position)) + ' seconds behind live' : 'LIVE';

  const syncTime = (): void => {
    const live = liveControls?.read();
    seek.disabled = !!live && !live.canSeek;
    const position = live ? livePosition(live) : video.currentTime;
    goLive.hidden = !live || !isBehindLive(live, position);
    const dur = live?.edge ?? (Number.isFinite(video.duration) ? video.duration : 0);
    if (!scrubbing) {
      seek.min = String(live?.start ?? 0);
      seek.max = String(dur || 100);
      seek.value = String(position);
      paintRange(seek);
    }
    if (live) {
      const behind = Math.max(0, Math.round(live.edge - position));
      time.textContent = goLive.hidden ? 'LIVE' : behind + 's behind live';
      seek.setAttribute('aria-valuetext', liveValueText(live, scrubbing ? Number(seek.value) : position));
      return;
    }
    time.textContent = `${formatTime(video.currentTime)} / ${formatTime(dur)}`;
    seek.setAttribute('aria-valuetext', `${formatTime(Number(seek.value))} of ${formatTime(dur)}`);
  };

  const syncPip = (): void => {
    pipBtn.hidden = !has('pip') || !pipSupported(video);
    pipBtn.classList.toggle('lb-active', isPip());
    // The accent colour alone does not tell a screen reader the state.
    pipBtn.setAttribute('aria-pressed', String(isPip()));
  };

  /** The caption settings, while they stand in for the list of subtitles. */
  let captionPage: ReturnType<Captions['createPage']> | null = null;
  function closeCaptionPage(): void {
    captionPage?.destroy();
    captionPage = null;
    syncCc();
  }
  const setCaptions = (added: Captions): void => {
    captions = added;
    refreshShow();
    syncCc();
  };
  function openCaptionPage({ createPage }: Captions): void {
    captionPage = createPage(() => {
      closeCaptionPage();
      menuControls(subtitleMenu).pop()?.focus();
    });
    subtitleMenu.replaceChildren(captionPage.element);
    subtitleMenu.scrollTop = 0;
    menuControls(subtitleMenu)[0]?.focus();
  }

  /** Rebuild the subtitle picker from the current text-track list. */
  function syncCc(): void {
    const allTracks = Array.from(video.textTracks);
    if (streamSubtitles) noteStreamTextTracks(video);
    // The player lists the subtitles inside a file itself.
    const embedded = new Set(Array.from(video.querySelectorAll<HTMLTrackElement>('track[data-mkv-id]'), node => node.track));
    const tracks = allTracks.filter(track => !streamTextTracks.has(track) && !embedded.has(track)
      && (track.kind === 'subtitles' || track.kind === 'captions'));
    const selectTrack = (selected: TextTrack | null) => {
      tracks.forEach(track => {
        const mode = track === selected ? 'showing' : 'disabled';
        if (track.mode !== mode) track.mode = mode;
      });
    };
    const active = streamSubtitles?.activeId !== '-1' && streamSubtitles
      ? streamSubtitles.activeId : tracks.find(track => track.mode === 'showing') ?? null;
    const options = [
      ...(streamSubtitles?.tracks ?? []).map(track => ({
        key: track.id,
        name: track.name + (track.forced ? ' (forced)' : ''),
        styled: track.styled,
        picture: track.picture,
        browserOnly: streamSubtitles?.browserOnly,
        select: () => { selectTrack(null); streamSubtitles?.onSelect(track.id); },
      })),
      ...tracks.map((track, index) => ({
        key: track,
        name: track.label || track.language || `Track ${index + 1}`,
        styled: false,
        picture: false,
        browserOnly: false,
        select: () => { streamSubtitles?.onSelect('-1', { forced: false }); selectTrack(track); },
      })),
    ];
    ccBtn.hidden = !has('subtitles') || options.length === 0;
    if (!ccBtn.hidden) onSubtitles?.();
    ccBtn.classList.toggle('lb-active', active !== null);
    const chosen = options.find(({ key }) => key === active);
    // Two subtitles can have the same name.
    const sameName = options.filter(({ name }) => name === chosen?.name);
    captions?.settings.setTrack(chosen ? {
      name: `${chosen.name}\n${sameName.indexOf(chosen)}`, styled: chosen.styled, picture: chosen.picture, browserOnly: chosen.browserOnly,
    } : null);
    if (captionPage && options.length > 0) return;

    if (options.length === 0) {
      captionPage?.destroy();
      captionPage = null;
      subtitleMenu.dataset.open = '0';
      subtitleMenu.replaceChildren();
      syncMenuAria();
      refreshShow();
      return;
    }

    const items: HTMLElement[] = [];
    const label = document.createElement('div');
    label.className = 'lb-menu-label';
    label.textContent = 'Subtitles';
    items.push(label);

    const offItem = document.createElement('button');
    offItem.type = 'button';
    offItem.className = 'lb-menu-item' + (active === null ? ' lb-checked' : '');
    offItem.setAttribute('aria-pressed', String(active === null));
    offItem.textContent = 'Off';
    offItem.addEventListener('click', () => {
      closeMenus(true);
      streamSubtitles?.onSelect('-1');
      selectTrack(null);
      syncCc();
    });
    items.push(offItem);

    for (const option of options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lb-menu-item' + (active === option.key ? ' lb-checked' : '');
      item.setAttribute('aria-pressed', String(active === option.key));
      item.textContent = option.name;
      item.addEventListener('click', () => {
        closeMenus(true);
        option.select();
        syncCc();
      });
      items.push(item);
    }

    if (captions) {
      const divider = document.createElement('div');
      divider.className = 'lb-menu-divider';
      const settingsItem = document.createElement('button');
      settingsItem.type = 'button';
      settingsItem.className = 'lb-reset';
      settingsItem.textContent = 'Subtitle settings';
      settingsItem.addEventListener('click', () => { if (captions) openCaptionPage(captions); });
      items.push(divider, settingsItem);
    }

    replaceMenuItems(subtitleMenu, items);
  }

  const setStreamSubtitles = (selection: StreamSubtitleSelection | null) => {
    streamSubtitles = selection;
    syncCc();
  };

  // ── Audio-track picker (populated by the host from the core player) ────
  const setAudioTracks = (
    tracks: AudioTrackOption[],
    activeId: string,
    onSelect: (id: string) => void,
  ): void => {
    // Hidden when the feature is disabled or a single track isn't worth a switcher.
    if (!has('audio') || tracks.length < 2) {
      audioBtn.hidden = true;
      audioMenu.dataset.open = '0';
      audioMenu.replaceChildren();
      audioBtn.setAttribute('aria-expanded', 'false');
      refreshShow();
      return;
    }

    audioBtn.hidden = false;

    const items: HTMLElement[] = [];
    const label = document.createElement('div');
    label.className = 'lb-menu-label';
    label.textContent = 'Audio';
    items.push(label);

    for (const track of tracks) {
      const checked = track.id === activeId;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lb-menu-item' + (checked ? ' lb-checked' : '');
      item.setAttribute('aria-pressed', String(checked));
      item.textContent = track.name;
      item.addEventListener('click', () => {
        closeMenus(true);
        onSelect(track.id);
        // Reflect the new selection immediately; the host may also re-call us.
        setAudioTracks(tracks, track.id, onSelect);
      });
      items.push(item);
    }

    replaceMenuItems(audioMenu, items);
  };

  // ── Quality picker (populated by the host from the core HLS player) ─────
  const setQualityLevels = (
    levels: QualityLevelOption[],
    requestedIndex: number,
    playingIndex: number,
    onSelect: (index: number) => void,
  ): void => {
    // Hidden when the feature is disabled or a single level isn't worth a switcher.
    if (!has('quality') || levels.length < 2) {
      qualityBtn.hidden = true;
      qualityMenu.dataset.open = '0';
      qualityMenu.replaceChildren();
      qualityBtn.setAttribute('aria-expanded', 'false');
      refreshShow();
      return;
    }

    qualityBtn.hidden = false;

    const items: HTMLElement[] = [];
    const label = document.createElement('div');
    label.className = 'lb-menu-label';
    label.textContent = 'Quality';
    items.push(label);

    const autoItem = document.createElement('button');
    autoItem.type = 'button';
    const autoChecked = requestedIndex === -1;
    autoItem.className = 'lb-menu-item' + (autoChecked ? ' lb-checked' : '');
    autoItem.setAttribute('aria-pressed', String(autoChecked));
    autoItem.textContent = 'Auto';
    autoItem.addEventListener('click', () => {
      closeMenus(true);
      onSelect(-1);
      setQualityLevels(levels, -1, playingIndex, onSelect);
    });
    items.push(autoItem);

    for (const level of levels) {
      const checked = requestedIndex === level.index;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lb-menu-item' + (checked ? ' lb-checked' : '');
      item.setAttribute('aria-pressed', String(checked));
      const playing = playingIndex === level.index ? ' (playing)' : '';
      item.textContent = `${level.name} · ${formatBitrate(level.bitrate)}${playing}`;
      item.addEventListener('click', () => {
        closeMenus(true);
        onSelect(level.index);
        // Reflect the new selection immediately; the host may also re-call us.
        setQualityLevels(levels, level.index, playingIndex, onSelect);
      });
      items.push(item);
    }

    replaceMenuItems(qualityMenu, items);
  };

  // ── Playlist (populated by the host from the `sources` attribute) ──────
  let playlistState: {
    items: PlaylistEntry[];
    active: number;
    onSelect: (index: number) => void;
  } | null = null;

  const setPlaylist = (
    items: PlaylistEntry[],
    activeIndex: number,
    onSelect: (index: number) => void,
  ): void => {
    // Prev/next + menu are only meaningful with the feature on and 2+ entries.
    if (!has('playlist') || items.length < 2) {
      playlistState = null;
      prevBtn.hidden = true;
      nextBtn.hidden = true;
      playlistBtn.hidden = true;
      playlistMenu.dataset.open = '0';
      playlistMenu.replaceChildren();
      playlistBtn.setAttribute('aria-expanded', 'false');
      refreshShow();
      return;
    }

    playlistState = { items, active: activeIndex, onSelect };
    prevBtn.hidden = false;
    nextBtn.hidden = false;
    playlistBtn.hidden = false;
    prevBtn.disabled = activeIndex <= 0;
    nextBtn.disabled = activeIndex >= items.length - 1;

    const menuItems: HTMLElement[] = [];
    const label = document.createElement('div');
    label.className = 'lb-menu-label';
    label.textContent = 'Playlist';
    menuItems.push(label);

    items.forEach((entry, i) => {
      const checked = i === activeIndex;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lb-menu-item' + (checked ? ' lb-checked' : '');
      item.setAttribute('aria-pressed', String(checked));
      item.textContent = entry.title;
      item.addEventListener('click', () => {
        closeMenus(true);
        onSelect(i);
      });
      menuItems.push(item);
    });

    replaceMenuItems(playlistMenu, menuItems);
  };

  // ── Settings menu (built once; values synced on open) ─────────────────
  const speedItems: HTMLButtonElement[] = [];
  const filterInputs = new Map<FilterSpec['key'], { input: HTMLInputElement; value: HTMLSpanElement }>();

  function buildSettingsMenu(): void {
    const speedLabel = document.createElement('div');
    speedLabel.className = 'lb-menu-label';
    speedLabel.textContent = 'Playback speed';
    settingsMenu.appendChild(speedLabel);

    for (const speed of SPEEDS) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lb-menu-item';
      item.dataset.speed = String(speed);
      item.textContent = speed === 1 ? 'Normal' : `${speed}x`;
      item.addEventListener('click', () => {
        video.playbackRate = speed;
        syncSettings();
      });
      speedItems.push(item);
      settingsMenu.appendChild(item);
    }

    const divider = document.createElement('div');
    divider.className = 'lb-menu-divider';
    settingsMenu.appendChild(divider);

    const displayLabel = document.createElement('div');
    displayLabel.className = 'lb-menu-label';
    displayLabel.textContent = 'Display';
    settingsMenu.appendChild(displayLabel);

    for (const spec of FILTERS) {
      const wrap = document.createElement('div');
      wrap.className = 'lb-filter';

      const head = document.createElement('span');
      const name = document.createElement('span');
      name.textContent = spec.label;
      const value = document.createElement('span');
      head.append(name, value);

      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'lb-range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.value = String(spec.def);
      input.setAttribute('aria-label', spec.label);
      input.addEventListener('input', () => {
        filterValues[spec.key] = Number(input.value);
        value.textContent = `${input.value}${spec.unit}`;
        input.setAttribute('aria-valuetext', spokenFilterValue(spec, Number(input.value)));
        paintRange(input);
        applyFilters();
      });

      wrap.append(head, input);
      settingsMenu.appendChild(wrap);
      filterInputs.set(spec.key, { input, value });
    }

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'lb-reset';
    reset.textContent = 'Reset display';
    reset.addEventListener('click', () => {
      for (const spec of FILTERS) filterValues[spec.key] = spec.def;
      applyFilters();
      syncSettings();
    });
    settingsMenu.appendChild(reset);
  }

  function syncSettings(): void {
    for (const item of speedItems) {
      const checked = Number(item.dataset.speed) === video.playbackRate;
      item.classList.toggle('lb-checked', checked);
      item.setAttribute('aria-pressed', String(checked));
    }
    for (const spec of FILTERS) {
      const entry = filterInputs.get(spec.key);
      if (!entry) continue;
      entry.input.value = String(filterValues[spec.key]);
      entry.value.textContent = `${filterValues[spec.key]}${spec.unit}`;
      entry.input.setAttribute('aria-valuetext', spokenFilterValue(spec, filterValues[spec.key]));
      paintRange(entry.input);
    }
  }

  buildSettingsMenu();

  const syncFullscreen = (): void => {
    const { isFullscreen } = fullscreen;
    fsBtn.innerHTML = icon(isFullscreen ? 'exit-fullscreen' : 'fullscreen');
    fsBtn.setAttribute('aria-label', isFullscreen ? 'Exit fullscreen' : 'Fullscreen');
  };

  const update = (): void => {
    syncFullscreen();
    syncPlay();
    syncVolume();
    syncTime();
    syncPip();
    syncCc();
    syncSettings();
  };

  // ── Media-element listeners ───────────────────────────────────────────
  const onPlay = syncPlay;
  const onPause = syncPlay;
  const onTime = syncTime;
  const onDuration = syncTime;
  const onVol = syncVolume;
  const onRate = syncSettings;
  const onEnterPip = (): void => {
    pipActive = true;
    syncPip();
  };
  const onLeavePip = (): void => {
    pipActive = false;
    syncPip();
  };

  video.addEventListener('play', onPlay);
  video.addEventListener('pause', onPause);
  video.addEventListener('timeupdate', onTime);
  video.addEventListener('durationchange', onDuration);
  video.addEventListener('loadedmetadata', onDuration);
  video.addEventListener('loadeddata', onTime);
  video.addEventListener('emptied', onEmptied);
  video.addEventListener('volumechange', onVol);
  video.addEventListener('ratechange', onRate);
  video.addEventListener('enterpictureinpicture', onEnterPip);
  video.addEventListener('leavepictureinpicture', onLeavePip);

  const trackList = video.textTracks;
  trackList.addEventListener?.('addtrack', syncCc);
  trackList.addEventListener?.('removetrack', syncCc);
  trackList.addEventListener?.('change', syncCc);

  // Close menus on a click anywhere outside a menu or its trigger.
  const onDocPointerDown = (e: Event): void => {
    if (!anyMenuOpen()) return;
    const path = e.composedPath();
    const inside = menus.some((m) => path.includes(m)) || triggers.some((t) => path.includes(t));
    if (!inside) closeMenus();
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);

  // ── Control interactions ──────────────────────────────────────────────
  const onPlayClick = (): void => {
    if (video.paused) void video.play();
    else video.pause();
  };
  const onMuteClick = (): void => {
    video.muted = !video.muted;
  };
  const onVolumeInput = (): void => {
    const v = Number(volume.value);
    video.volume = v;
    video.muted = v === 0;
  };
  const onSeekStart = (): void => {
    scrubbing = true;
  };
  const onSeekInput = (): void => {
    paintRange(seek);
    const live = liveControls?.read();
    if (live) {
      seek.setAttribute('aria-valuetext', liveValueText(live, Number(seek.value)));
      return;
    }
    const position = formatTime(Number(seek.value));
    const duration = formatTime(video.duration || 0);
    time.textContent = `${position} / ${duration}`;
    seek.setAttribute('aria-valuetext', `${position} of ${duration}`);
  };
  const onSeekCommit = (): void => {
    if (liveControls?.read()) liveControls.seek(Number(seek.value));
    else video.currentTime = Number(seek.value);
    scrubbing = false;
  };
  const onSeekKeyDown = (event: KeyboardEvent): void => {
    const live = liveControls?.read();
    if (live && !live.canSeek) return;
    const duration = live?.edge ?? video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || event.altKey || event.ctrlKey || event.metaKey) return;

    // Keep the native range precise for pointers while giving the keyboard
    // the same seek increments as the React player across browsers.
    const step = event.shiftKey ? 30 : 5;
    let target: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        target = video.currentTime + step;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        target = video.currentTime - step;
        break;
      case 'PageUp':
        target = video.currentTime + 60;
        break;
      case 'PageDown':
        target = video.currentTime - 60;
        break;
      case 'Home':
        target = live?.start ?? 0;
        break;
      case 'End':
        target = live?.target ?? duration;
        break;
      default:
        return;
    }
    event.preventDefault();
    scrubbing = false;
    if (live) liveControls?.seek(target);
    else video.currentTime = Math.max(0, Math.min(duration, target));
    syncTime();
  };
  const onAudioClick = (): void => toggleMenu(audioMenu);
  const onQualityClick = (): void => toggleMenu(qualityMenu);
  const onPlaylistClick = (): void => toggleMenu(playlistMenu);
  const onPrevClick = (): void => {
    if (!playlistState || playlistState.active <= 0) return;
    playlistState.onSelect(playlistState.active - 1);
  };
  const onNextClick = (): void => {
    if (!playlistState || playlistState.active >= playlistState.items.length - 1) return;
    playlistState.onSelect(playlistState.active + 1);
  };
  const onCcClick = (): void => toggleMenu(subtitleMenu);
  const onSettingsClick = (): void => {
    syncSettings();
    toggleMenu(settingsMenu);
  };
  const onPipClick = (): void => {
    if (!pipSupported(video)) return;
    if (isPip()) void (document as Document).exitPictureInPicture?.();
    else void video.requestPictureInPicture?.();
  };
  const onFsClick = (): void => fullscreen.toggle();

  playBtn.addEventListener('click', onPlayClick);
  muteBtn.addEventListener('click', onMuteClick);
  volume.addEventListener('input', onVolumeInput);
  seek.addEventListener('pointerdown', onSeekStart);
  seek.addEventListener('input', onSeekInput);
  seek.addEventListener('change', onSeekCommit);
  seek.addEventListener('keydown', onSeekKeyDown);
  audioBtn.addEventListener('click', onAudioClick);
  qualityBtn.addEventListener('click', onQualityClick);
  prevBtn.addEventListener('click', onPrevClick);
  nextBtn.addEventListener('click', onNextClick);
  playlistBtn.addEventListener('click', onPlaylistClick);
  ccBtn.addEventListener('click', onCcClick);
  settingsBtn.addEventListener('click', onSettingsClick);
  pipBtn.addEventListener('click', onPipClick);
  fsBtn.addEventListener('click', onFsClick);

  update();

  const destroy = (): void => {
    video.removeEventListener('play', onPlay);
    video.removeEventListener('pause', onPause);
    video.removeEventListener('timeupdate', onTime);
    video.removeEventListener('durationchange', onDuration);
    video.removeEventListener('loadedmetadata', onDuration);
    video.removeEventListener('loadeddata', onTime);
    video.removeEventListener('emptied', onEmptied);
    video.removeEventListener('volumechange', onVol);
    video.removeEventListener('ratechange', onRate);
    video.removeEventListener('enterpictureinpicture', onEnterPip);
    video.removeEventListener('leavepictureinpicture', onLeavePip);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    trackList.removeEventListener?.('addtrack', syncCc);
    trackList.removeEventListener?.('removetrack', syncCc);
    trackList.removeEventListener?.('change', syncCc);
    captionPage?.destroy();
    root.remove();
  };

  return { element: root, update, setLiveControls, setAudioTracks, setStreamSubtitles, setCaptions, setQualityLevels, setPlaylist, destroy };
}
