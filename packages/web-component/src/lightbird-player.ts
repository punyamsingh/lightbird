import type { DashPlayer, HLSPlayer, PlaybackErrorDetail, PlaybackWarning, Subtitle, VideoPlayer } from '@lightbird/core';
import {
  fetchMediaResource, inferMediaSourceType, resolveMediaSourceType,
  type MediaRequestPolicy, type MediaSourceOptions, type MediaSourceType, type RenewMediaSource,
} from '@lightbird/core/source';
import { FullscreenController } from '@lightbird/core/fullscreen';
import { DEFAULT_LOADING_DELAY, LOAD_STAGE_TEXT, LoadStateTracker, type LoadState } from '@lightbird/core/load-state';
import type { Captions } from './captions';
import type { LightBirdEventDetail, SubtitleSource, PlaylistItem } from './types';
import { loadCaptions, loadCore, loadWarnings, type ElementCore } from './load-core';
import {
  createControlBar,
  noteStreamTextTracks,
  parseControlFeatures,
  CONTROL_STYLES,
  type ControlBar,
} from './controls';

/** Native media events re-dispatched on the host as `CustomEvent`s. */
const FORWARDED_EVENTS = [
  'loadedmetadata',
  'loadeddata',
  'canplay',
  'play',
  'playing',
  'pause',
  'timeupdate',
  'seeking',
  'seeked',
  'waiting',
  'ended',
  'ratechange',
  'volumechange',
  'durationchange',
  'error',
] as const;

/** Every video loses a few frames, such as when the window changes its size. */
const LOST_FRAMES = 30;

const SHADOW_STYLES = `
  :host {
    display: block;
    position: relative;
    overflow: hidden;
    background: #000;
  }
  :host([hidden]) { display: none; }
  video {
    display: block;
    width: 100%;
    height: 100%;
  }
  /* Without a colour of the page, captions stay as the browser and the settings of the device have them. */
  video::cue {
    color: var(--lb-caption-color, revert);
    background-color: var(--lb-caption-background, revert);
    font-family: var(--lb-caption-font, revert);
  }
  .lb-styled-subtitles {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .lb-status {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 12px;
    color: #fff;
    font: 14px/1.4 system-ui, sans-serif;
    text-align: center;
    pointer-events: none;
    outline: none;
  }
  .lb-status p { margin: 0; max-width: 480px; }
  .lb-status p:not(:empty) { padding: 6px 12px; border-radius: 8px; background: rgba(20, 20, 20, 0.92); }
  .lb-status .lb-unseen:not(:empty) {
    position: absolute;
    width: 1px; height: 1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .lb-status [hidden] { display: none; }
  .lb-status ::slotted(*) { pointer-events: auto; }
  .lb-loading { display: contents; }
  .lb-spinner {
    width: 40px; height: 40px;
    box-sizing: border-box;
    border: 4px solid rgba(255, 255, 255, 0.3);
    border-top-color: #fff;
    border-radius: 50%;
    animation: lb-spin 1s linear infinite;
  }
  @keyframes lb-spin { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) { .lb-spinner { animation-duration: 4s; } }
  .lb-status button {
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid currentColor;
    border-radius: 8px;
    background: rgba(20, 20, 20, 0.92);
    color: inherit;
    font: inherit;
    cursor: pointer;
    pointer-events: auto;
  }
  .lb-notice {
    position: absolute;
    top: 12px; left: 12px; right: 12px;
    display: flex;
    align-items: flex-start;
    gap: 12px;
    width: fit-content;
    max-width: 560px;
    box-sizing: border-box;
    margin: 0 auto;
    padding: 10px 12px;
    border-radius: 8px;
    background: rgba(20, 20, 20, 0.92);
    color: #fff;
    font: 14px/1.4 system-ui, sans-serif;
  }
  .lb-notice[hidden] { display: none; }
  .lb-notice p { margin: 0; }
  .lb-notice button {
    flex: none;
    min-height: 24px;
    padding: 2px 8px;
    border: 1px solid currentColor;
    border-radius: 4px;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
${CONTROL_STYLES}`;

/** Strips query string and hash, lower-cased, for extension matching. */
function stripUrl(url: string): string {
  return url.split(/[?#]/)[0].toLowerCase();
}

function isSrtSource(src: string): boolean {
  return stripUrl(src).endsWith('.srt');
}

/** Parses the JSON `subtitles` attribute into a validated list. */
function isSameSubtitle(a: SubtitleSource, b: SubtitleSource): boolean {
  return a.src === b.src && a.label === b.label && a.srclang === b.srclang && Boolean(a.default) === Boolean(b.default);
}

/**
 * Keeps the browser from selecting a track that was just added. While another track shows, Chromium
 * also turns on a new one that is the default or in its language. It leaves a `<track>` alone once
 * its mode has changed.
 */
function keepTrackOff(track: TextTrack): void {
  track.mode = 'hidden';
  track.mode = 'disabled';
}

function parseSubtitlesAttribute(value: string | null): SubtitleSource[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is SubtitleSource =>
        !!entry && typeof entry === 'object' && typeof (entry as SubtitleSource).src === 'string',
    );
  } catch {
    return [];
  }
}

/** Parse the JSON `sources` attribute into a validated playlist. */
function parseSourcesAttribute(value: string | null): PlaylistItem[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is PlaylistItem =>
        !!entry && typeof entry === 'object' && typeof (entry as PlaylistItem).src === 'string',
    );
  } catch {
    return [];
  }
}

// SSR-safe base: in Node/SSR `HTMLElement` is undefined, so extending it at
// module load would crash bare imports. The empty fallback lets the module
// evaluate; construction still requires a real DOM (guarded by the
// `customElements`-undefined check in `register()`).
const HTMLElementBase: typeof HTMLElement =
  typeof HTMLElement !== 'undefined'
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

const parseDelay = (value: string | null, fallback: number): number =>
  (value?.trim() && Number(value) >= 0 ? Number(value) : fallback);

/** A file of the core did not load, so there is no code to describe it with. */
const engineFailure = (message: string): PlaybackErrorDetail =>
  ({ code: 'unknown', stage: 'source', backend: 'native', type: 'unknown', message, recoverable: true, retryable: true });

/**
 * The last `asset-base` of an opened video that the core has not been told about. An MP4 does not load
 * the core, but its setting counts for the other players of the page too.
 */
let pendingAssetBase = '';

/**
 * `<lightbird-player>` — a framework-agnostic custom element wrapping
 * `@lightbird/core`. Plays MP4/WebM natively; HLS, DASH and MKV sources lazy-load
 * the core engine (and FFmpeg.wasm, for MKV) only when first encountered.
 *
 * @attr {string} src - Media URL.
 * @attr {'native' | 'hls' | 'dash' | 'mkv'} source-type - Format of `src`, for an address that does not show it.
 * @attr {string} media-id - Names the media. A new `src` with the same ID goes on at the same place.
 * @attr {string} sources - Playlist, as a JSON array of `PlaylistItem`. It takes the place of `src`.
 * @attr {boolean | string} controls - Shows the control bar. A value lists the controls to show, such as `play seek volume`.
 * @attr {boolean} nativecontrols - With `controls`, shows those of the browser.
 * @attr {boolean} autoplay - Starts when ready. Browsers often require `muted` too.
 * @attr {boolean} muted - Starts without sound.
 * @attr {string} poster - Picture to show before playback.
 * @attr {number} loading-delay - Milliseconds that loading, seeking or buffering takes before it shows, 500 by default. `Infinity` never shows it. Errors show at once.
 * @attr {number} poster-delay - Milliseconds that a video takes to load before its poster shows. A faster one shows its first picture instead. 0 by default.
 * @attr {string} subtitles - Subtitle files, as a JSON array of `SubtitleSource`.
 * @attr {string} asset-base - Folder with the files of the media engine, for the whole page.
 * @fires loadedmetadata - The duration and size are known.
 * @fires loadeddata - The first picture is there.
 * @fires canplay - Playback can start.
 * @fires play - Playback was asked for.
 * @fires playing - Playback has started, or goes on after it waited.
 * @fires pause - Playback has paused.
 * @fires timeupdate - The position has changed.
 * @fires seeking - A seek has begun.
 * @fires seeked - A seek has ended.
 * @fires waiting - Playback waits for data.
 * @fires ended - The end was reached.
 * @fires ratechange - The speed has changed.
 * @fires volumechange - The volume has changed, or the sound was turned on or off.
 * @fires durationchange - The duration has changed.
 * @fires error - Playback has failed. `detail` has the reason in `error` and `playbackError`.
 * @fires loadstatechange - What the video waits for has changed. See `loadState`.
 * @fires fullscreenrequest - The viewer wants to enter or leave fullscreen, as `detail.fullscreen` says. `preventDefault()` leaves it to the page, which then calls `reportFullscreen()`.
 * @slot loading - Takes the place of the spinner and its text while the video loads or waits.
 * @slot error - Takes the place of the error message.
 * @slot icon-play - Icon of the Play button.
 * @slot icon-pause - Icon of the Pause button.
 * @slot icon-previous - Icon of the Previous button.
 * @slot icon-next - Icon of the Next button.
 * @slot icon-volume - Icon of the Mute button.
 * @slot icon-muted - Icon of the Unmute button.
 * @slot icon-live - Icon of the Go Live button.
 * @slot icon-audio - Icon of the Audio track button.
 * @slot icon-quality - Icon of the Quality button.
 * @slot icon-subtitles - Icon of the Subtitles button.
 * @slot icon-pip - Icon of the Picture in picture button.
 * @slot icon-settings - Icon of the Settings button.
 * @slot icon-playlist - Icon of the Playlist button.
 * @slot icon-fullscreen - Icon of the Fullscreen button.
 * @slot icon-exit-fullscreen - Icon of the Exit fullscreen button.
 * @csspart video - The video element.
 * @csspart controls - The control bar.
 * @csspart button - Every button of the control bar.
 * @csspart previous-button - The Previous button.
 * @csspart play-button - The Play and Pause button.
 * @csspart next-button - The Next button.
 * @csspart volume-button - The Mute and Unmute button.
 * @csspart live-button - The Go Live button.
 * @csspart audio-button - The Audio track button.
 * @csspart quality-button - The Quality button.
 * @csspart subtitles-button - The Subtitles button.
 * @csspart pip-button - The Picture in picture button.
 * @csspart settings-button - The Settings button.
 * @csspart playlist-button - The Playlist button.
 * @csspart fullscreen-button - The Fullscreen button.
 * @csspart timeline - The seek slider.
 * @csspart volume - The volume slider.
 * @csspart time - The position and the duration.
 * @csspart menu - The menus that the buttons open.
 * @csspart loading - The spinner, the text and the Cancel button of a wait. `display: none` hides them.
 * @csspart spinner - The spinner.
 * @csspart cancel - The button that stops a slow load.
 * @csspart error - The error message.
 * @csspart retry - The button that tries again after an error or a stopped load.
 * @csspart notice - A message about a problem that leaves the video playing.
 * @cssprop {color} --lb-accent - Colour of sliders, selected entries and focus rings.
 * @cssprop {length} --lb-icon-size - Width and height of the icons, 20px by default.
 * @cssprop {length} --lb-timeline-height - Thickness of the seek slider, 4px by default.
 * @cssprop {color} --lb-timeline-color - Its played part. `--lb-accent` by default.
 * @cssprop {color} --lb-timeline-track - The rest of it.
 * @cssprop {color} --lb-timeline-thumb - Its handle.
 * @cssprop {color} --lb-caption-color - Text colour of captions, until the viewer chooses a style.
 * @cssprop {color} --lb-caption-background - Colour behind the text of captions, until the viewer chooses a style.
 * @cssprop {font-family} --lb-caption-font - Font of captions.
 */
export class LightBirdPlayerElement extends HTMLElementBase {
  static readonly tagName = 'lightbird-player';

  static get observedAttributes(): string[] {
    return [
      'src',
      'source-type',
      'media-id',
      'sources',
      'controls',
      'nativecontrols',
      'autoplay',
      'muted',
      'poster',
      'loading-delay',
      'subtitles',
    ];
  }

  private readonly shadow: ShadowRoot;
  private readonly video: HTMLVideoElement;
  /** Where the core player draws subtitles that have styles. */
  private readonly subtitleCanvas: HTMLCanvasElement;
  /** The caption settings of the control bar, once it has subtitles. Until then the browser draws them. */
  private captions: Captions | null = null;
  private captionsLoad: Promise<unknown> | null = null;
  /** What the video waits for. The engines report to it, and `renderLoadState` draws it. */
  private readonly loadTracker = new LoadStateTracker();
  private stopLoadState: (() => void) | null = null;
  private loadStopped = false;
  private fullscreenControl: FullscreenController | null = null;
  private posterTimer: ReturnType<typeof setTimeout> | undefined;
  /** The poster waits for `poster-delay`, or has lost to the first picture. */
  private posterHeld = false;
  private readonly status: HTMLDivElement;
  private readonly spinner: HTMLDivElement;
  private readonly loadingSlot: HTMLSlotElement;
  private readonly errorSlot: HTMLSlotElement;
  private readonly loadingText: HTMLParagraphElement;
  private readonly cancelButton: HTMLButtonElement;
  private readonly errorMessage: HTMLParagraphElement;
  private readonly retryButton: HTMLButtonElement;
  private readonly notice: HTMLDivElement;
  private readonly noticeText: HTMLParagraphElement;
  private sourceGeneration = 0;
  private sourceType?: MediaSourceType;
  private readonly forwardEvent: (event: Event) => void;

  /** Our styled control bar; null when controls are off or native. */
  private controlBar: ControlBar | null = null;
  /** The `controls` attribute value the current bar was built from. */
  private controlsValue: string | null = null;
  /** Parsed `sources` playlist and the index currently playing. */
  private playlist: PlaylistItem[] = [];
  private playlistIndex = 0;

  private corePlayer: VideoPlayer | null = null;
  /** `corePlayer` when it plays an HLS or DASH stream, which adds quality selection and live controls. */
  private streamPlayer: HLSPlayer | DashPlayer | null = null;
  /** The chosen subtitle inside an MKV file, or '-1'. */
  private embeddedSubtitleId = '-1';
  /** The audio track picked for the current source, for engines that do not report one. */
  private selectedAudioTrackId: string | null = null;
  /** Counts the switches, so that only the last one ends the wait for it. */
  private audioSwitch = 0;
  private subtitleSources: SubtitleSource[] = [];
  private requestPolicy: MediaRequestPolicy | null = null;
  private renewHook: RenewMediaSource | null = null;
  /** What `loadSource` opened last, to tell a new address from new media. */
  private opened: { id?: string; src: string | null; type?: MediaSourceType } = { src: null };
  /** Downloads of subtitle files, which end when their track is removed. */
  private readonly subtitleLoads = new Map<HTMLTrackElement, AbortController>();
  private readonly subtitleObjectUrls = new Set<string>();
  /** Bumped on every (re)load so stale async work can detect it was superseded. */
  private sourceLoad: AbortController | null = null;
  private isSetUp = false;

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    this.shadow = root;

    const style = document.createElement('style');
    style.textContent = SHADOW_STYLES;

    this.video = document.createElement('video');
    this.video.setAttribute('part', 'video');
    this.video.playsInline = true;

    this.subtitleCanvas = document.createElement('canvas');
    this.subtitleCanvas.className = 'lb-styled-subtitles';

    this.spinner = document.createElement('div');
    this.spinner.className = 'lb-spinner';
    this.spinner.setAttribute('part', 'spinner');
    const makeSlot = (name: string) => {
      const slot = document.createElement('slot');
      slot.name = name;
      slot.hidden = true;
      // The page can also add or remove its content while it shows.
      slot.addEventListener('slotchange', () => this.renderLoadState());
      return slot;
    };
    this.loadingSlot = makeSlot('loading');
    this.loadingSlot.append(this.spinner);
    this.errorSlot = makeSlot('error');
    // Always rendered, and empty while there is nothing to say: a live region that appears with its text may not be read out.
    this.loadingText = document.createElement('p');
    this.loadingText.setAttribute('role', 'status');
    this.cancelButton = document.createElement('button');
    this.cancelButton.type = 'button';
    this.cancelButton.textContent = 'Cancel';
    this.cancelButton.setAttribute('part', 'cancel');
    this.cancelButton.hidden = true;
    this.cancelButton.addEventListener('click', () => this.cancelLoad());
    const loading = document.createElement('div');
    loading.className = 'lb-loading';
    loading.setAttribute('part', 'loading');
    loading.append(this.loadingSlot, this.loadingText, this.cancelButton);

    this.errorMessage = document.createElement('p');
    this.errorMessage.setAttribute('part', 'error');
    this.errorMessage.setAttribute('role', 'alert');
    this.errorMessage.hidden = true;
    this.retryButton = document.createElement('button');
    this.retryButton.type = 'button';
    this.retryButton.textContent = 'Retry playback';
    this.retryButton.setAttribute('part', 'retry');
    this.retryButton.hidden = true;
    this.retryButton.addEventListener('click', () => this.retry());

    this.notice = document.createElement('div');
    this.notice.className = 'lb-notice';
    this.notice.setAttribute('part', 'notice');
    this.notice.hidden = true;
    this.noticeText = document.createElement('p');
    const dismissNotice = document.createElement('button');
    dismissNotice.type = 'button';
    dismissNotice.textContent = 'Dismiss';
    dismissNotice.addEventListener('click', () => { this.notice.hidden = true; });
    this.notice.append(this.noticeText, dismissNotice);
    // The live region stays rendered: one that appears with its text may not be read out.
    const noticeRegion = document.createElement('div');
    noticeRegion.setAttribute('role', 'status');
    noticeRegion.append(this.notice);
    this.status = document.createElement('div');
    this.status.className = 'lb-status';
    // Takes the focus of a button that goes away when there are no controls to give it to.
    this.status.tabIndex = -1;
    this.status.append(loading, this.errorSlot, this.errorMessage, this.retryButton);
    root.append(style, this.video, this.subtitleCanvas, this.status, noticeRegion);

    this.forwardEvent = (event: Event): void => {
      if (event.type === 'error' && this.video.error) {
        const error = this.video.error;
        // The player of a stream reports its terminal error after recovery.
        if (error.code === 1 || this.streamPlayer) return;
        const generation = this.sourceGeneration;
        const backend = this.sourceType === 'mkv' ? 'mkv' : 'native';
        void loadCore().then(core => {
          if (generation !== this.sourceGeneration || !this.isSetUp) return;
          this.emitPlaybackError(core.describeNativePlaybackError(error, backend));
        }).catch(() => {
          if (generation === this.sourceGeneration && this.isSetUp) this.emitPlaybackError(engineFailure('Playback failed.'));
        });
        return;
      }
      if (event.type === 'loadeddata') {
        this.hideError();
      }
      this.emit(event.type);
    };

    this.onEnded = (): void => {
      if (this.playlist.length > 1 && this.playlistIndex < this.playlist.length - 1) {
        this.selectPlaylistItem(this.playlistIndex + 1);
      }
    };
  }

  private readonly onEnded: () => void;

  /* ----------------------------- lifecycle ----------------------------- */

  connectedCallback(): void {
    if (this.isSetUp) return;
    this.isSetUp = true;

    // Set before the element was defined, a property hides its setter.
    for (const name of ['requests', 'renewSource', 'mediaId', 'assetBase', 'loadingDelay', 'posterDelay'] as const) {
      if (!Object.prototype.hasOwnProperty.call(this, name)) continue;
      const value = this[name];
      delete (this as Partial<Record<typeof name, unknown>>)[name];
      Object.assign(this, { [name]: value });
    }

    for (const type of FORWARDED_EVENTS) {
      this.video.addEventListener(type, this.forwardEvent);
    }

    const stopWatching = this.loadTracker.observe(this.video);
    const unsubscribe = this.loadTracker.subscribe(() => {
      this.renderLoadState();
      this.emit('loadstatechange');
    });
    this.stopLoadState = () => { stopWatching(); unsubscribe(); };
    this.loadTracker.delay = this.loadingDelay;
    this.fullscreenControl = new FullscreenController({
      container: this,
      video: this.video,
      onRequest: (fullscreen) => !this.emit('fullscreenrequest', { fullscreen }, true),
      onChange: () => this.controlBar?.update(),
    });

    if (this.subtitleSources.length === 0 && this.hasAttribute('subtitles')) {
      this.subtitleSources = parseSubtitlesAttribute(this.getAttribute('subtitles'));
    }

    this.playlist = parseSourcesAttribute(this.getAttribute('sources'));

    this.syncMediaAttributes();
    this.syncControlBar();
    this.syncPlaylist(false);
    this.renderSubtitleTracks();
    // Auto-advance to the next playlist entry when the current one ends.
    this.video.addEventListener('ended', this.onEnded);
    this.loadSource();
  }

  disconnectedCallback(): void {
    this.isSetUp = false;

    for (const type of FORWARDED_EVENTS) {
      this.video.removeEventListener(type, this.forwardEvent);
    }
    this.video.removeEventListener('ended', this.onEnded);

    this.loadTracker.reset();
    this.stopLoadState?.();
    clearTimeout(this.posterTimer);
    this.fullscreenControl?.destroy();
    this.fullscreenControl = null;
    this.teardownControlBar();
    this.teardownCorePlayer();
    this.video.removeAttribute('src');
    this.video.load();
    this.removeSubtitleTracks(this.renderedSubtitles);
    this.renderedSubtitles = [];
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isSetUp) return;

    switch (name) {
      case 'src':
      case 'source-type':
        // The playlist, when present, owns playback — ignore bare src changes.
        if (this.playlist.length === 0) this.openSource();
        break;
      case 'media-id':
        // The address usually changes along with it, in either order.
        queueMicrotask(() => {
          if (this.isSetUp && this.playlist.length === 0 && this.opened.id
            && this.opened.id !== this.effectiveSource().id) this.loadSource();
        });
        break;
      case 'sources':
        this.syncPlaylist(true);
        break;
      case 'subtitles':
        this.subtitleSources = parseSubtitlesAttribute(newValue);
        this.renderSubtitleTracks();
        break;
      case 'controls':
      case 'nativecontrols':
        this.syncMediaAttributes();
        this.syncControlBar();
        this.renderLoadState();
        break;
      case 'loading-delay':
        this.loadTracker.delay = this.loadingDelay;
        break;
      default:
        this.syncMediaAttributes();
    }
  }

  /* ----------------------------- properties ---------------------------- */

  /** The media URL reflected by the `src` attribute. */
  get src(): string {
    return this.getAttribute('src') ?? '';
  }
  set src(value: string) {
    if (value) this.setAttribute('src', value);
    else this.removeAttribute('src');
  }

  get controls(): boolean {
    return this.hasAttribute('controls');
  }
  set controls(value: boolean) {
    this.toggleAttribute('controls', !!value);
  }

  /**
   * When set alongside `controls`, the browser's built-in `<video>` controls
   * are used instead of LightBird's styled bar.
   */
  get nativeControls(): boolean {
    return this.hasAttribute('nativecontrols');
  }
  set nativeControls(value: boolean) {
    this.toggleAttribute('nativecontrols', !!value);
  }

  get autoplay(): boolean {
    return this.hasAttribute('autoplay');
  }
  set autoplay(value: boolean) {
    this.toggleAttribute('autoplay', !!value);
  }

  get muted(): boolean {
    return this.video.muted;
  }
  set muted(value: boolean) {
    this.video.muted = !!value;
    this.toggleAttribute('muted', !!value);
  }

  get poster(): string {
    return this.getAttribute('poster') ?? '';
  }
  set poster(value: string) {
    if (value) this.setAttribute('poster', value);
    else this.removeAttribute('poster');
  }

  /**
   * Milliseconds that loading, seeking or buffering takes before it shows. Shorter waits pass
   * without a word. 0 shows them at once, `Infinity` never. Errors always show at once.
   */
  get loadingDelay(): number {
    return parseDelay(this.getAttribute('loading-delay'), DEFAULT_LOADING_DELAY);
  }
  set loadingDelay(value: number) {
    this.setAttribute('loading-delay', String(value));
  }

  /**
   * Milliseconds that a video takes to load before its poster shows. A faster one shows its first
   * picture instead. Counts from the next source.
   */
  get posterDelay(): number {
    return parseDelay(this.getAttribute('poster-delay'), 0);
  }
  set posterDelay(value: number) {
    this.setAttribute('poster-delay', String(value));
  }

  get subtitles(): SubtitleSource[] {
    return this.subtitleSources.map((entry) => ({ ...entry }));
  }
  set subtitles(value: SubtitleSource[]) {
    this.subtitleSources = Array.isArray(value) ? value.map((entry) => ({ ...entry })) : [];
    if (this.isSetUp) this.renderSubtitleTracks();
  }

  /**
   * Headers and credentials for the requests of this player, by origin and kind. Set it before
   * `src`: a source that is loading without one keeps the browser's defaults. A new policy
   * applies to the requests that a stream still makes, and to sources and subtitle files that
   * are loaded after it. It is a property only, so no token shows in the page.
   */
  get requests(): MediaRequestPolicy | null {
    return this.requestPolicy;
  }
  set requests(value: MediaRequestPolicy | null) {
    const added = !this.requestPolicy && !!value;
    this.requestPolicy = value ?? null;
    if (added) this.refetchSubtitles();
  }

  /**
   * Names the media, whatever its address. A new `src` with the same ID goes on at the same
   * place. Another ID is other media.
   */
  get mediaId(): string {
    return this.getAttribute('media-id') ?? '';
  }
  set mediaId(value: string) {
    if (value) this.setAttribute('media-id', value);
    else this.removeAttribute('media-id');
  }

  /**
   * Folder with the files of the media engine and, if the page needs it, the FFmpeg core. A path
   * or a URL. It counts for the whole page, from the next video that is opened.
   */
  get assetBase(): string {
    return this.getAttribute('asset-base') ?? '';
  }
  set assetBase(value: string) {
    if (value) this.setAttribute('asset-base', value);
    else this.removeAttribute('asset-base');
  }

  /**
   * Called when the address of the source may have expired. Playback goes on at the address it
   * resolves to. `null` shows the error. Set it before `src`.
   */
  get renewSource(): RenewMediaSource | null {
    return this.renewHook;
  }
  set renewSource(value: RenewMediaSource | null) {
    this.renewHook = value ?? null;
  }

  /** Current playback position in seconds. Assign a value to seek. */
  get currentTime(): number {
    return this.video.currentTime;
  }
  set currentTime(value: number) {
    this.video.currentTime = value;
  }

  get duration(): number {
    return this.video.duration;
  }

  get paused(): boolean {
    return this.video.paused;
  }

  get ended(): boolean {
    return this.video.ended;
  }

  get volume(): number {
    return this.video.volume;
  }
  set volume(value: number) {
    this.video.volume = value;
  }

  get playbackRate(): number {
    return this.video.playbackRate;
  }
  set playbackRate(value: number) {
    this.video.playbackRate = value;
  }

  /** The underlying `<video>` element living inside the shadow root. */
  get mediaElement(): HTMLVideoElement {
    return this.video;
  }

  /**
   * What the video waits for, and why it failed. Content in the slots `loading` and `error` can
   * show it. The event `loadstatechange` tells when it changes.
   * @experimental
   */
  get loadState(): LoadState {
    return this.loadTracker.state;
  }

  /** Whether the player fills the screen, in the fullscreen of the browser or in one that the page reports. */
  get fullscreen(): boolean {
    return this.fullscreenControl?.isFullscreen ?? false;
  }

  /* ------------------------------ methods ------------------------------ */

  /** Start playback, returning the browser's playback promise. */
  play(): Promise<void> {
    return Promise.resolve(this.video.play());
  }

  /** Pause the underlying video element. */
  pause(): void {
    this.video.pause();
  }

  /** Opens the source again, as the Retry button does, and plays it. */
  retry(): void {
    if (this.isSetUp) this.loadSource(true);
  }

  /** Stops a video that is still being opened, as the Cancel button does. `retry()` opens it again. */
  cancelLoad(): void {
    if (this.isOpening()) this.stopLoading();
  }

  /**
   * Tells the player that the page has made it fill the screen, or that this is over. For a page
   * that answers `fullscreenrequest` itself.
   */
  reportFullscreen(fullscreen: boolean): void {
    this.fullscreenControl?.report(fullscreen);
  }

  /* ------------------------------ internals ---------------------------- */

  /** Returns false when the page has prevented the default. */
  private emit(type: string, more?: Partial<LightBirdEventDetail>, cancelable = false): boolean {
    return this.dispatchEvent(new CustomEvent(type, { detail: { ...this.snapshot(), ...more }, composed: true, cancelable }));
  }

  private isOpening(): boolean {
    const { stage } = this.loadTracker.state;
    return stage === 'opening' || stage === 'processing';
  }

  private snapshot(): LightBirdEventDetail {
    const v = this.video;
    return {
      currentTime: v.currentTime,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      paused: v.paused,
      volume: v.volume,
      muted: v.muted,
      playbackRate: v.playbackRate,
    };
  }

  private syncMediaAttributes(): void {
    // Native `<video>` controls appear only when the caller opts in via
    // `nativecontrols`; otherwise LightBird renders its own styled bar.
    this.video.controls = this.hasAttribute('controls') && this.hasAttribute('nativecontrols');
    this.video.autoplay = this.hasAttribute('autoplay');
    this.video.muted = this.hasAttribute('muted');

    this.syncPoster();
  }

  /** Mount or unmount the styled control bar to match the current attributes. */
  private syncControlBar(): void {
    const wantBar = this.hasAttribute('controls') && !this.hasAttribute('nativecontrols');
    const featureValue = this.getAttribute('controls');

    if (wantBar) {
      // The feature allow-list is baked in at creation, so rebuild the bar when
      // the `controls` value changes (or when first showing it).
      if (!this.controlBar || this.controlsValue !== featureValue) {
        this.teardownControlBar();
        this.controlsValue = featureValue;
        this.controlBar = createControlBar(
          this.video, this, this.fullscreenControl!, parseControlFeatures(featureValue), () => this.addCaptionSettings(),
        );
        this.shadow.appendChild(this.controlBar.element);
        // A core player may already be loaded — backfill its audio tracks and quality levels.
        if (this.sourceLoad && this.corePlayer) void this.syncAudioTracks(this.sourceLoad.signal);
        this.syncQualityLevels();
        this.syncStreamSubtitles();
        // Backfill the playlist into the freshly-created bar.
        if (this.playlist.length > 0) this.syncPlaylist(false);
      } else {
        this.controlBar.update();
      }
    } else if (this.controlBar) {
      this.teardownControlBar();
      this.controlsValue = null;
    }
  }

  private teardownControlBar(): void {
    this.controlBar?.destroy();
    this.controlBar = null;
    this.captions?.destroy();
    this.captions = null;
    this.captionsLoad = null;
    this.syncCaptionStyle();
  }

  /** Once for each control bar. */
  private addCaptionSettings(): void {
    if (this.captionsLoad) return;
    const load = this.captionsLoad = loadCaptions().then(({ createCaptions }) => {
      if (this.captionsLoad !== load) return;
      this.captions = createCaptions(this.video, this.subtitleCanvas);
      let restyle = this.restyles();
      this.captions.settings.subscribe(() => {
        if (restyle === this.restyles()) return;
        restyle = !restyle;
        this.syncCaptionStyle();
      });
      this.nameCaptionMedia();
      this.syncCaptionStyle();
      this.controlBar?.setCaptions(this.captions);
    }).catch(() => {
      // Subtitles work without their settings.
    });
  }

  /** Whether the viewer's caption style replaces the one that a subtitle brings. */
  private restyles(): boolean {
    return this.captions?.settings.getState().preferences.restyle ?? false;
  }

  private nameCaptionMedia(): void {
    const { src, id } = this.effectiveSource();
    this.captions?.settings.setMedia(id ? { id } : src);
  }

  private get embeddedSubtitle(): Subtitle | undefined {
    return this.corePlayer?.getSubtitles().find(({ id }) => id === this.embeddedSubtitleId);
  }

  /** Where the core player draws styled and picture subtitles, unless the text of styled ones is shown like that of others. */
  private get drawnCanvas(): HTMLCanvasElement | null {
    return this.restyles() && !this.embeddedSubtitle?.picture ? null : this.subtitleCanvas;
  }

  private syncCaptionStyle(): void {
    this.corePlayer?.setSubtitleCanvas?.(this.drawnCanvas);
    this.syncEmbeddedModes();
  }

  /** The source to play now: the active playlist entry, or the `src` attribute. */
  private effectiveSource(): { src: string | null; id?: string; poster?: string; type?: MediaSourceType } {
    if (this.playlist.length > 0) {
      const item = this.playlist[this.playlistIndex];
      return { src: item?.src ?? null, id: item?.id, poster: item?.poster, type: item?.type };
    }
    const type = this.getAttribute('source-type') as MediaSourceType | null;
    return { src: this.getAttribute('src'), id: this.mediaId || undefined, type: type ?? undefined };
  }

  /** A view of the policy, so that a stream that is playing uses the latest one. */
  private livePolicy(): MediaRequestPolicy | undefined {
    if (!this.requestPolicy) return undefined;
    const current = () => this.requestPolicy?.rules ?? [];
    return { get rules() { return current(); } };
  }

  /** Loads the source, or goes on at its new address when it is the media that is open. */
  private openSource(): void {
    const { src, id, type } = this.effectiveSource();
    const { opened, corePlayer } = this;
    if (!src || !id || id !== opened.id || type !== opened.type || !corePlayer) {
      this.loadSource();
      return;
    }
    if (src === opened.src) return;
    opened.src = src;
    // A file that was downloaded as a whole does not need its address any more.
    void corePlayer.renew?.(src);
  }

  private loadSource(autoplay = false): void {
    const generation = ++this.sourceGeneration;
    this.loadStopped = false;
    const { src, id, type } = this.effectiveSource();
    this.opened = { id, src, type };
    this.nameCaptionMedia();
    this.sourceType = undefined;
    this.teardownCorePlayer();
    // First, so that the focus does not move to a Retry button that is about to go.
    this.hideError();
    if (src) this.loadTracker.start();
    else this.loadTracker.reset();
    // The page hears of it at once, and can cancel, open something else or take the player away.
    if (generation !== this.sourceGeneration || !this.isSetUp) return;
    this.holdPoster();

    if (!src) {
      this.video.removeAttribute('src');
      this.video.load();
      return;
    }

    pendingAssetBase = this.assetBase || pendingAssetBase;
    const inferred = inferMediaSourceType(src, type);
    const requests = this.livePolicy();
    const options: MediaSourceOptions = {
      requests, mediaId: id,
      renewSource: this.renewHook ? (request) => this.renewHook?.(request) ?? null : undefined,
    };
    // The core player gives the video element the access of the policy, and can change its address.
    const usesCore = !!(requests || id || options.renewSource);
    if (!usesCore && inferred === 'native') {
      this.loadNative(src, autoplay);
      return;
    }
    const load = new AbortController();
    this.sourceLoad = load;
    const route = (type: MediaSourceType) => {
      if (load.signal.aborted) return;
      if (type === 'native' && !usesCore) this.loadNative(src, autoplay);
      else void this.loadViaCore(src, type, load.signal, autoplay, options);
    };
    this.video.removeAttribute('src');
    this.video.load();
    if (inferred) route(inferred);
    else {
      void resolveMediaSourceType(src, { signal: load.signal, requests }).then(route, async (error) => {
        const core = await loadCore().catch(() => null);
        if (load.signal.aborted) return;
        if (core) this.emitPlaybackError(core.describePlaybackError(error, 'source', 'native'));
        else this.emitPlaybackError(engineFailure('The playback engine could not load.'));
      });
    }
  }

  private sourceAttached(): void {
    this.loadTracker.attached();
    // The controls of the browser take over, which is no change of the state.
    this.renderLoadState();
  }

  /** Stops a slow load. Retry starts it again. */
  private stopLoading(): void {
    this.sourceGeneration += 1;
    this.opened = { src: null };
    this.teardownCorePlayer();
    this.video.removeAttribute('src');
    this.video.load();
    this.loadStopped = true;
    this.retryButton.hidden = false;
    this.loadTracker.reset();
  }

  private hideError(): void {
    this.errorMessage.hidden = true;
    this.retryButton.hidden = true;
    this.renderLoadState();
  }

  /** Draws what the video waits for. An error has its own text, which `emitPlaybackError` sets. */
  private renderLoadState(): void {
    const { stage, visible } = this.loadTracker.state;
    // The controls of the browser have a spinner, once it has something to load.
    const show = visible && stage !== 'failed' && !(this.video.controls && this.video.hasAttribute('src'));
    const text = show ? LOAD_STAGE_TEXT[stage] ?? '' : this.loadStopped ? 'Loading stopped.' : '';
    const { loadingSlot, errorSlot } = this;
    const findFocus = () => this.shadow.activeElement ?? (this.getRootNode() as Document).activeElement;
    const focused = findFocus();
    /** The part with the focus that can go away: a button, or content of the page. */
    const surface = [this.cancelButton, this.retryButton].find((button) => button === focused)
      ?? [loadingSlot, errorSlot].find((slot) => slot.assignedElements().some((element) => element.contains(focused)));
    loadingSlot.hidden = !show;
    errorSlot.hidden = stage !== 'failed';
    // Content of the page replaces the words on the screen. They are still read out, once.
    const hideWords = (words: HTMLElement, slot: HTMLSlotElement) =>
      words.classList.toggle('lb-unseen', !slot.hidden && slot.assignedElements().length > 0);
    hideWords(this.loadingText, loadingSlot);
    hideWords(this.errorMessage, errorSlot);
    if (this.loadingText.textContent !== text) this.loadingText.textContent = text;
    this.cancelButton.hidden = !show || !this.isOpening();
    // What was in use has gone. Focus stays in the player.
    if (surface?.hidden) {
      const ownButtons = errorSlot.hidden ? [] : errorSlot.assignedElements().flatMap((element) => [...element.querySelectorAll('button')]);
      const controls = this.controlBar?.element.querySelectorAll('button') ?? [];
      for (const next of [...ownButtons, this.retryButton, this.cancelButton, ...controls, this.status]) {
        if (next.hidden) continue;
        next.focus({ preventScroll: true });
        // A button inside a closed menu does not take it, nor one that the page hides.
        if (findFocus() === next) break;
      }
    }
  }

  /** Keeps the poster back for `poster-delay`, so that it does not flash before a video that loads at once. */
  private holdPoster(): void {
    clearTimeout(this.posterTimer);
    const delay = this.posterDelay;
    this.posterHeld = delay > 0;
    this.syncPoster();
    if (!this.posterHeld || !(delay < 2 ** 31)) return;
    this.posterTimer = setTimeout(() => {
      if (this.loadTracker.state.stage === 'ready' && this.video.readyState >= 2) return;
      this.posterHeld = false;
      this.syncPoster();
    }, delay);
  }

  /** The poster of the playlist entry, or else the one of the attribute. */
  private syncPoster(): void {
    const poster = !this.posterHeld && (this.effectiveSource().poster || this.getAttribute('poster'));
    if (poster) this.video.poster = poster;
    else this.video.removeAttribute('poster');
  }

  private loadNative(src: string, autoplay: boolean): void {
    this.video.src = src;
    this.watchNative();
    this.sourceAttached();
    if (autoplay) void this.video.play().catch(() => {});
  }

  /**
   * The checks for slow playback are in the core, which a video that plays smoothly does without.
   * They load when it has to wait for data, or has lost some frames.
   */
  private watchNative(): void {
    const { video } = this;
    const { signal } = this.sourceLoad ??= new AbortController();
    let loads = false;
    const check = ({ type }: Event): void => {
      const waits = type === 'waiting' && video.currentTime > 0 && !video.seeking;
      if (loads || !(waits || (video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0) > LOST_FRAMES)) return;
      loads = true;
      void loadWarnings().then(({ watchPlaybackWarnings }) => {
        if (!signal.aborted) watchPlaybackWarnings(video, (warning) => this.showNotice(warning), { network: true, signal });
      }).catch(() => {}); // The video plays on without them.
    };
    for (const type of ['waiting', 'timeupdate']) video.addEventListener(type, check, { signal });
  }

  /** Re-parse the `sources` attribute and refresh the playlist UI/playback. */
  private syncPlaylist(reload: boolean): void {
    const next = parseSourcesAttribute(this.getAttribute('sources'));
    const changed =
      next.length !== this.playlist.length ||
      next.some((item, i) => (['src', 'type', 'id'] as const).some((key) => item[key] !== this.playlist[i]?.[key]));
    const openId = this.playlist[this.playlistIndex]?.id;
    this.playlist = next;
    // The entry that is open stays open, wherever it is in the new list.
    if (changed) this.playlistIndex = Math.max(0, openId ? next.findIndex(({ id }) => id === openId) : 0);

    this.controlBar?.setPlaylist(
      this.playlist.map((item, i) => ({ title: item.title || `Track ${i + 1}` })),
      this.playlistIndex,
      (index) => this.selectPlaylistItem(index),
    );

    if (!reload) return;
    this.syncPoster();
    if (changed) this.openSource();
  }

  /** Jump to a playlist entry and start it. */
  private selectPlaylistItem(index: number): void {
    if (index < 0 || index >= this.playlist.length || index === this.playlistIndex) {
      if (index === this.playlistIndex) return;
    }
    if (index < 0 || index >= this.playlist.length) return;
    this.playlistIndex = index;
    this.loadSource(true);
    // Refresh the menu's checked state + prev/next disabled state.
    this.controlBar?.setPlaylist(
      this.playlist.map((item, i) => ({ title: item.title || `Track ${i + 1}` })),
      this.playlistIndex,
      (i) => this.selectPlaylistItem(i),
    );
  }

  /** Lazy-loads `@lightbird/core` to handle HLS and DASH streams, MKV files, and any source with a request policy or an ID. */
  private async loadViaCore(
    src: string,
    backend: MediaSourceType,
    signal: AbortSignal,
    autoplay: boolean,
    options: MediaSourceOptions,
  ): Promise<void> {
    let core: ElementCore | undefined;
    this.sourceType = backend;
    try {
      core = await loadCore();
      if (signal.aborted) return;
      const assetBase = this.assetBase || pendingAssetBase;
      pendingAssetBase = '';
      if (assetBase) core.configureLightBird({ assetBase });

      const player = backend === 'mkv'
        ? await core.prepareVideoPlayer(src, { ...options, type: backend, signal })
        : core.createVideoPlayer(src, [], undefined, { ...options, type: backend });
      if (signal.aborted) {
        player.destroy();
        return;
      }
      this.corePlayer = player;
      this.streamPlayer = player instanceof core.HLSPlayer || player instanceof core.DashPlayer ? player : null;
      player.onPlaybackError?.(error => {
        if (!signal.aborted) this.emitPlaybackError(error);
      });
      player.onPlaybackWarning?.(warning => this.showNotice(warning));
      player.setSubtitleCanvas?.(this.drawnCanvas);
      await player.initialize(this.video);
      if (signal.aborted) return;
      this.sourceAttached();
      if (signal.aborted) return;
      void this.syncAudioTracks(signal);
      this.syncQualityLevels();
      this.syncStreamSubtitles();
      void player.tracksReady?.then(() => {
        if (!signal.aborted) this.syncStreamSubtitles();
      }, () => {});
      // Re-sync audio and quality when the manifest updates (delayed manifest,
      // alternate audio, adaptation) so menus never show stale selections.
      player.onMetadataChange?.(() => {
        if (signal.aborted || this.corePlayer !== player) return;
        void this.syncAudioTracks(signal);
        this.syncQualityLevels();
        this.syncStreamSubtitles();
      });
      if (autoplay) void this.video.play().catch(() => {});
    } catch (error) {
      if (signal.aborted) return;
      this.teardownCorePlayer();
      if (core) this.emitPlaybackError(core.describePlaybackError(error, "source", backend));
      else this.emitPlaybackError(engineFailure('The playback engine could not load.'));
    }
  }

  /**
   * Surface the core player's audio tracks in the control bar. Tracks may
   * populate asynchronously (MKV native path), so we await `tracksReady` and
   * check the cancellation signal before touching the UI.
   */
  private async syncAudioTracks(signal: AbortSignal): Promise<void> {
    const player = this.corePlayer;
    if (!player) return;

    try {
      await player.tracksReady;
    } catch {
      // tracksReady may reject if the player was torn down — fall through and
      // bail on the cancellation check below.
    }
    if (signal.aborted || this.corePlayer !== player) return;

    const tracks = player.getAudioTracks().map((t) => ({ id: t.id, name: t.name }));
    // Prefer the engine's own selection, then the user's, while still listed.
    const active =
      [player.getActiveAudioTrackId?.(), this.selectedAudioTrackId].find((id) =>
        tracks.some((t) => t.id === id),
      ) ?? tracks[0]?.id ?? '0';
    this.controlBar?.setAudioTracks(tracks, active, (id) => {
      if (signal.aborted) return;
      const request = ++this.audioSwitch;
      this.loadTracker.start('switching');
      if (signal.aborted || request !== this.audioSwitch) return;
      void player.switchAudioTrack(id).finally(() => {
        if (!signal.aborted && request === this.audioSwitch) this.loadTracker.attached();
      }).then(() => {
        if (!signal.aborted) this.selectedAudioTrackId = id;
      }).catch((error) => {
        if (!signal.aborted) {
          void loadCore().then(core => {
            if (!signal.aborted) this.emitPlaybackError(core.describePlaybackError(error, "decode", "mkv"), false);
          });
        }
      });
    });
  }

  /**
   * Surface the quality renditions of a stream in the control bar.
   * Re-synchronized on manifest updates so the menu never shows stale levels.
   */
  private syncQualityLevels(): void {
    const player = this.streamPlayer;
    this.controlBar?.setLiveControls(player ? {
      read: () => player.getLiveWindow?.() ?? null,
      seek: (time) => player.seekLive?.(time),
    } : null);
    if (!player) return;
    this.controlBar?.setQualityLevels(
      player.getQualityLevels(),
      player.getRequestedLevel(),
      player.getCurrentLevel(),
      (index) => player.setQualityLevel(index),
    );
  }

  private syncStreamSubtitles(): void {
    if (this.corePlayer && !this.streamPlayer) return this.syncEmbeddedSubtitles(this.corePlayer);
    const player = this.streamPlayer;
    const signal = this.sourceLoad?.signal;
    this.controlBar?.setStreamSubtitles(player && signal ? {
      tracks: player.getSubtitles?.() ?? [],
      activeId: player.getActiveSubtitleTrackId?.() ?? '-1',
      browserOnly: player.getPlaybackPath?.()?.engine === 'native-hls',
      onSelect: (id, options) => {
        if (signal.aborted) return;
        void player.switchSubtitle(id, options).then(() => {
          if (!signal.aborted) this.syncStreamSubtitles();
        });
      },
    } : null);
  }

  /** Lists the subtitles inside an MKV file in the control bar. */
  private syncEmbeddedSubtitles(player: VideoPlayer): void {
    const tracks = player.getSubtitles().filter(({ supported }) => supported !== false);
    const show = async (id: string): Promise<void> => {
      if (this.corePlayer !== player) return;
      this.embeddedSubtitleId = id;
      this.syncCaptionStyle();
      this.syncStreamSubtitles();
      await player.switchSubtitle(id);
      if (this.corePlayer === player) this.syncEmbeddedModes();
    };
    this.controlBar?.setStreamSubtitles({
      tracks: tracks.map(({ id, name, format, picture }) => ({ id, name, styled: format === 'ass', picture })),
      activeId: this.embeddedSubtitleId,
      onSelect: (id) => void show(id).catch((error) => this.emitError(error)),
    });
  }

  /** The browser draws plain cues. The core player draws styled ones and pictures from a hidden track. */
  private syncEmbeddedModes(): void {
    if (this.streamPlayer || !this.corePlayer) return;
    const active = this.embeddedSubtitle;
    const drawn = !!active?.picture || (active?.format === 'ass' && !this.restyles());
    for (const element of this.video.querySelectorAll<HTMLTrackElement>('track[data-mkv-id]')) {
      const mode = element.dataset.mkvId !== this.embeddedSubtitleId ? 'disabled' : drawn ? 'hidden' : 'showing';
      if (element.track.mode !== mode) element.track.mode = mode;
    }
  }

  /** The `<track>` elements of `subtitleSources`, as they were last rendered. */
  private renderedSubtitles: Array<{ element: HTMLTrackElement; subtitle: SubtitleSource }> = [];

  /**
   * Leaves the tracks alone that stay in the list, since a new `<track>` starts unselected. What is
   * showing stays the only one that shows, also when a new file is the default.
   */
  private renderSubtitleTracks(): void {
    const previous = this.renderedSubtitles;
    let next = 0;
    this.renderedSubtitles = this.subtitleSources.map((subtitle) => {
      const index = previous.findIndex((entry, i) => i >= next && isSameSubtitle(entry.subtitle, subtitle));
      if (index === -1) return { element: this.createSubtitleTrack(subtitle), subtitle };
      next = index + 1;
      return previous[index];
    });

    const removed = previous.filter((entry) => !this.renderedSubtitles.includes(entry));
    const wasShowing = removed.some(({ element }) => element.track?.mode === 'showing');
    this.removeSubtitleTracks(removed);
    const added = this.renderedSubtitles.filter((entry) => !previous.includes(entry));
    const replaced = wasShowing && added.some(({ subtitle }) => subtitle.default);
    // Styled subtitles are drawn from a hidden track.
    const isShowing = this.embeddedSubtitleId !== '-1' || Array.from(this.video.textTracks).some((track) =>
      track.mode === 'showing' && ['subtitles', 'captions'].includes(track.kind));
    this.renderedSubtitles.reduceRight<HTMLTrackElement | null>((following, entry) => {
      if (added.includes(entry)) this.video.insertBefore(entry.element, following);
      return entry.element;
    }, null);
    for (const { element, subtitle } of added) {
      if (isShowing || (wasShowing && !replaced)) keepTrackOff(element.track);
      if (this.requestPolicy || isSrtSource(subtitle.src)) void this.attachFetchedSubtitle(element, subtitle.src);
    }

    // Let the styled bar show/hide its CC toggle for the new track set.
    this.controlBar?.update();

    // The file that was showing is gone, so the subtitles are off. The stream's forced ones may show again.
    if (wasShowing && !replaced) {
      void this.streamPlayer?.switchSubtitle('-1').then(() => this.syncStreamSubtitles());
    }
  }

  private createSubtitleTrack(subtitle: SubtitleSource): HTMLTrackElement {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.setAttribute('data-lightbird', '');
    if (subtitle.label) track.label = subtitle.label;
    if (subtitle.srclang) track.srclang = subtitle.srclang;
    if (subtitle.default) track.default = true;
    // An SRT file, and one with a request policy, gets its address once it is fetched.
    if (!this.requestPolicy && !isSrtSource(subtitle.src)) track.src = subtitle.src;
    return track;
  }

  /** Loads the files again that were added before there was a policy. Their tracks stay as selected. */
  private refetchSubtitles(): void {
    for (const { element, subtitle } of this.renderedSubtitles) {
      if (this.subtitleObjectUrls.has(element.src)) continue;
      this.subtitleLoads.get(element)?.abort();
      element.removeAttribute('src');
      void this.attachFetchedSubtitle(element, subtitle.src);
    }
  }

  /** Fetches a subtitle file, converts SRT to VTT via core, attaches a blob URL. */
  private async attachFetchedSubtitle(track: HTMLTrackElement, src: string): Promise<void> {
    const load = new AbortController();
    this.subtitleLoads.set(track, load);
    // The track may have been removed, or be loaded again with a policy, while we wait.
    const isStale = () => load.signal.aborted || !track.isConnected;
    try {
      const requests = this.livePolicy();
      const [core, response] = await Promise.all([
        isSrtSource(src) ? loadCore() : null,
        requests ? fetchMediaResource({ url: src, kind: 'text', signal: load.signal }, requests) : fetch(src),
      ]);
      if (!response.ok) {
        // The address can hold a signature, so it is not in the message.
        throw new Error(`lightbird-player: failed to fetch a subtitle file (HTTP ${response.status})`);
      }
      if (isStale()) return;
      const text = await response.text();
      if (isStale()) return;
      const vtt = core ? await core.SubtitleConverter.convertSrtToVtt(text) : text;
      if (isStale()) return;
      const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      this.subtitleObjectUrls.add(url);
      track.src = url;
    } catch (error) {
      if (!load.signal.aborted) this.emitError(error);
    } finally {
      if (this.subtitleLoads.get(track) === load) this.subtitleLoads.delete(track);
    }
  }

  private emitPlaybackError(error: PlaybackErrorDetail, offerRetry = true): void {
    if (error.code === 'aborted') return;
    this.errorMessage.hidden = false;
    this.errorMessage.textContent = error.message;
    this.retryButton.hidden = !offerRetry || !error.retryable;
    // Without a retry it is about one track. The video goes on.
    if (offerRetry) this.loadTracker.fail(error);
    this.emit('error', { error: error.message, playbackError: error });
  }

  /** Shows a problem that leaves the video playing. The core player reports `null` once it is gone. */
  private showNotice(warning: PlaybackWarning | null): void {
    this.noticeText.textContent = warning?.message ?? '';
    this.notice.hidden = !warning;
  }

  private emitError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.emit('error', { error: message });
  }

  private teardownCorePlayer(): void {
    this.sourceLoad?.abort();
    this.sourceLoad = null;
    const player = this.corePlayer;
    if (this.streamPlayer) noteStreamTextTracks(this.video);
    this.corePlayer = null;
    this.streamPlayer = null;
    this.controlBar?.setLiveControls(null);
    this.controlBar?.setStreamSubtitles(null);
    this.selectedAudioTrackId = null;
    this.embeddedSubtitleId = '-1';
    this.controlBar?.setAudioTracks([], '0', () => {});
    this.controlBar?.setQualityLevels([], -1, -1, () => {});
    try {
      player?.destroy();
    } catch {
      // A failed teardown must not block reloading.
    }
  }

  private removeSubtitleTracks(entries: Array<{ element: HTMLTrackElement }>): void {
    for (const { element } of entries) {
      this.subtitleLoads.get(element)?.abort();
      element.remove();
      if (this.subtitleObjectUrls.delete(element.src)) URL.revokeObjectURL(element.src);
    }
  }
}
