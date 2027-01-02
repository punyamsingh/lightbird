import { PlaybackError, type PlaybackErrorDetail } from '../utils/playback-error';
import { PlaybackWarnings, type PlaybackWarning } from '../utils/playback-warnings';
import type Hls from 'hls.js';
import { loadRequestPolicy } from '../source/load-request-policy';
import type { MediaRenewalOptions } from '../source/media-kind';
import type { MediaRequestPolicy } from '../source/request-policy';
import type { HlsRecovery } from './hls-recovery';
import type { HlsRenewal, HlsSession } from './hls-renewal';
import type { HlsSubtitles } from './hls-subtitles';
import type { VideoPlayer } from '../video-processor';
import type { AudioTrack, HLSPlayerFile, PlaybackPath, QualityLevel, Subtitle, VideoMetadata } from '../types';

const HLS_MIME_HINTS = ['application/x-mpegurl', 'application/vnd.apple.mpegurl'];

/** True for HLS playlist URLs — a `.m3u8` path or an HLS MIME hint. */
export function isHlsUrl(url: string): boolean {
  if (typeof url !== 'string' || url.length === 0) return false;
  const lower = url.toLowerCase();
  if (HLS_MIME_HINTS.some((hint) => lower.includes(hint))) return true;
  // Ignore query strings and hash fragments when matching the extension.
  return lower.split(/[?#]/)[0].endsWith('.m3u8');
}

/**
 * Map an hls.js MIME codec string (e.g. `avc1.640028`) to a human-friendly
 * label by inspecting the leading four-character codec family. Unknown
 * families fall back to the raw string; empty input yields `null`.
 */
export function parseHlsCodec(codec: string | null | undefined): string | null {
  if (!codec) return null;
  switch (codec.slice(0, 4).toLowerCase()) {
    case 'avc1':
      return 'H.264 (AVC)';
    case 'hvc1':
    case 'hev1':
      return 'H.265 (HEVC)';
    case 'vp09':
      return 'VP9';
    case 'av01':
      return 'AV1';
    default:
      return codec;
  }
}

/** `HTMLMediaElement.audioTracks`, which Safari has and TypeScript's DOM types lack. */
type NativeAudioTracks = EventTarget & ArrayLike<{ label: string; language: string; enabled: boolean }>;

export interface LiveWindow {
  /** Native HLS does not expose its playlist type. */
  kind: 'live' | 'event' | 'unknown';
  start: number;
  edge: number;
  target: number;
  canSeek: boolean;
}

export function liveWindowPosition(window: LiveWindow, time: number): number {
  return Math.max(window.start, Math.min(window.edge, time));
}

/** Plays HLS (`.m3u8`) streams via hls.js, falling back to native HLS (Safari). */
export class HLSPlayer implements VideoPlayer {
  private url: string;
  private readonly playerFile: HLSPlayerFile;
  private hls: Hls | null = null;
  private hlsCtor: typeof Hls | null = null;
  private destroyed = false;
  /** The element that plays the stream itself, when hls.js cannot run. */
  private nativeVideo: HTMLVideoElement | null = null;
  /** Ends the listeners on `nativeVideo`, which outlives this player. */
  private readonly nativeEvents = new AbortController();
  private readonly errorListeners = new Set<(error: PlaybackErrorDetail) => void>();
  private readonly metadataListeners = new Set<() => void>();
  private recovery: HlsRecovery | null = null;
  private subtitles: HlsSubtitles | null = null;
  private readonly warnings = new PlaybackWarnings();
  private session: HlsSession | null = null;
  private renewal: HlsRenewal | null = null;
  /** Undoes what the request policy changed on `nativeVideo`. */
  private restoreNative?: () => void;

  onPlaybackError(callback: (error: PlaybackErrorDetail) => void): () => void {
    this.errorListeners.add(callback);
    return () => this.errorListeners.delete(callback);
  }

  /**
   * Reports a connection or device that is too slow for the stream, and `null`
   * once playback has recovered. Subscribe before initialization.
   */
  onPlaybackWarning(callback: (warning: PlaybackWarning | null) => void): () => void {
    return this.warnings.subscribe(callback);
  }

  /** Without `requests`, hls.js and the browser load the stream with their defaults. */
  constructor(
    url: string,
    private readonly requests?: MediaRequestPolicy,
    private readonly renewalOptions: MediaRenewalOptions = {},
  ) {
    this.url = url;
    this.playerFile = { url, qualityLevels: [] };
  }

  async initialize(videoElement: HTMLVideoElement): Promise<HLSPlayerFile> {
    // Lazy import keeps hls.js out of the MP4/MKV bundle.
    const { requests, renewalOptions } = this;
    const [{ default: HlsCtor }, { HlsRecovery, hlsLoadPolicies }, { HlsSubtitles }, policy, renewals] = await Promise.all([
      import('hls.js'), import('./hls-recovery'), import('./hls-subtitles'),
      requests && Promise.all([import('./hls-loader'), loadRequestPolicy()]),
      renewalOptions.renewSource && import('./hls-renewal'),
    ]).catch(() => {
      throw new PlaybackError('unknown', 'manifest', 'hls');
    });
    // Destroyed while hls.js was loading: the video was closed or replaced, and
    // the element may already hold another source. Leave it alone.
    if (this.destroyed) return this.playerFile;
    this.hlsCtor = HlsCtor;
    this.warnings.watch(videoElement, { network: true });

    const hls = HlsCtor.isSupported() ? new HlsCtor({
      ...hlsLoadPolicies(HlsCtor.DefaultConfig),
      ...(policy && requests && { loader: policy[0].hlsPolicyLoader(requests) }),
    }) : null;
    const use = (url: string) => {
      if (!hls && policy && requests) {
        this.restoreNative?.();
        this.restoreNative = undefined;
        this.restoreNative = policy[1].applyNativePolicy(
          videoElement, requests, url, ['manifest', 'segment', 'key'], 'hls');
      }
      this.url = url;
    };
    const watchErrors = () => {
      this.recovery?.destroy();
      this.recovery = new HlsRecovery(videoElement, hls, error => {
        if (this.renewal) this.renewal.handle(error);
        else this.reportError(error);
      });
    };
    use(this.url);
    watchErrors();
    this.subtitles = new HlsSubtitles(this, videoElement, hls, this.nativeEvents.signal);
    this.session = { player: this, video: videoElement, hls, subtitles: this.subtitles, options: renewalOptions,
      url: () => this.url, use, watchErrors, report: error => this.reportError(error) };
    if (renewals) this.renewal = new renewals.HlsRenewal(this.session);

    if (!hls) {
      // Safari and other native-HLS browsers — hand the URL straight to the element.
      this.nativeVideo = videoElement;
      this.nativeAudioTracks?.addEventListener?.('change', this.subtitles.updateForced, { signal: this.nativeEvents.signal });
      this.watchMetadata(videoElement);
      videoElement.src = this.url;
      return this.playerFile;
    }

    this.hls = hls;
    this.watchMetadata(videoElement, hls);
    hls.loadSource(this.url);
    hls.attachMedia(videoElement);
    return this.playerFile;
  }

  /** Goes on with the same stream at another address. Keeps the place, and the chosen tracks and quality. */
  async renew(url: string): Promise<void> {
    if (!this.session) {
      this.url = url;
      return;
    }
    // Without waiting, so that it replaces a request whose answer is about to come.
    if (this.renewal) return this.renewal.renew(url);
    const { HlsRenewal } = await import('./hls-renewal');
    if (this.session) await (this.renewal ??= new HlsRenewal(this.session)).renew(url);
  }

  private reportError(error: PlaybackErrorDetail): void {
    if (!this.destroyed) this.errorListeners.forEach(callback => callback(error));
  }

  /** The audio tracks the browser lists on the native path, or `undefined` when it has no such list. */
  private get nativeAudioTracks(): NativeAudioTracks | undefined {
    return (this.nativeVideo as { audioTracks?: NativeAudioTracks } | null)?.audioTracks;
  }

  /**
   * What the engine in use lets a page select. Browsers that play HLS themselves
   * choose the rendition, so quality needs hls.js. Audio also works there when
   * the browser lists the stream's tracks, as Safari does.
   */
  getCapabilities(): { audioSelection: boolean; qualitySelection: boolean } {
    const qualitySelection = !!this.hls;
    return { audioSelection: qualitySelection || !!this.nativeAudioTracks, qualitySelection };
  }

  getPlaybackPath(): PlaybackPath | null {
    const engine = this.hls ? 'hls.js' : this.nativeVideo && 'native-hls';
    return engine && { engine, audioDecoder: 'browser' };
  }

  getAudioTracks(): AudioTrack[] {
    if (!this.hls) {
      return Array.from(this.nativeAudioTracks ?? [], ({ label, language }, index) => ({
        id: String(index),
        name: label || language || `Track ${index + 1}`,
        lang: language || 'unknown',
      }));
    }
    return this.hls.audioTracks.map((track) => ({
      id: String(track.id),
      name: track.name,
      lang: track.lang || 'unknown',
    }));
  }

  getSubtitles(): Subtitle[] {
    return this.subtitles?.list() ?? [];
  }

  /**
   * The selected subtitle, or `-1` when off. A forced track that shows only
   * because subtitles are off counts as off.
   */
  getActiveSubtitleTrackId(): string {
    return this.subtitles?.activeId ?? '-1';
  }

  /**
   * Selects a subtitle, or turns subtitles off with `-1`. While they are off, a
   * forced track in the language of the audio still shows. Pass `forced: false`
   * to hide that too, for a page that shows subtitles of its own.
   */
  switchSubtitle(trackId?: string, { forced = true }: { forced?: boolean } = {}): Promise<void> {
    this.subtitles?.select(trackId, forced);
    return Promise.resolve();
  }

  switchAudioTrack(trackId: string): Promise<void> {
    const id = Number(trackId);
    const native = this.nativeAudioTracks;
    if (this.hls) {
      if (!Number.isNaN(id)) this.hls.audioTrack = id;
    } else if (native?.[id]) {
      // An unknown id must not get here: it would turn every track off.
      Array.from(native).forEach((track, index) => { track.enabled = index === id; });
    }
    return Promise.resolve();
  }

  /** Quality renditions — not on `VideoPlayer`; read directly by the quality hook. */
  getQualityLevels(): QualityLevel[] {
    if (!this.hls) return [];
    return this.hls.levels.map((level, index) => ({
      index,
      height: level.height,
      bitrate: level.bitrate,
      name: level.name || (level.height > 0 ? `${level.height}p` : `Level ${index + 1}`),
    }));
  }

  /** The id of the audio track the engine has selected, or `null` when none is known. */
  getActiveAudioTrackId(): string | null {
    const id = this.hls?.audioTrack
      ?? Array.from(this.nativeAudioTracks ?? []).findIndex((track) => track.enabled);
    return id < 0 ? null : String(id);
  }

  /** Pins a quality level; `-1` restores automatic (ABR) selection. */
  setQualityLevel(levelIndex: number): void {
    this.renewal?.pickLevel(levelIndex);
    if (this.hls) this.hls.currentLevel = levelIndex;
  }

  /**
   * Index of the active rendition, or `-1` for automatic (ABR) selection /
   * before the manifest loads / on the native-HLS path. Reflects what hls.js
   * is currently playing, which may differ from the user's requested level
   * while ABR is adapting.
   */
  getCurrentLevel(): number {
    return this.hls?.currentLevel ?? -1;
  }

  /**
   * The requested quality level: `-1` for automatic (ABR) selection, otherwise
   * the index of the pinned rendition. Unchanged by ABR adaptation; use
   * {@link getCurrentLevel} for what is actually playing. Read from hls.js,
   * which moves or clears the pin when it removes a level.
   */
  getRequestedLevel(): number {
    return this.hls?.manualLevel ?? -1;
  }

  /**
   * HLS-specific metadata for the video info panel, derived from the active
   * rendition. Returns an empty object before the manifest loads or on the
   * native-HLS path (where hls.js is never instantiated).
   */
  getMetadata(): Partial<VideoMetadata> {
    const hls = this.hls;
    if (!hls) return {};

    const levels = hls.levels ?? [];
    // During ABR `currentLevel` is the live level (>= 0); guard the rare -1.
    const activeIndex =
      hls.currentLevel >= 0 && hls.currentLevel < levels.length ? hls.currentLevel : 0;
    const active = levels[activeIndex];

    return {
      container: 'HLS',
      videoCodec: parseHlsCodec(active?.videoCodec),
      videoBitrate: active?.bitrate ?? null,
      streamRenditions: levels.length,
      audioTracks: (hls.audioTracks ?? []).map((track, index) => ({
        index,
        codec: track.audioCodec ?? null,
        channels: null,
        sampleRate: null,
        language: track.lang ?? null,
        bitrate: null,
      })),
    };
  }

  /**
   * Subscribe to HLS events that change the info-panel metadata or the track
   * and quality menus (manifest parsed, levels updated, quality level switched,
   * and audio or subtitle track updates and switches). On the native HLS path
   * it reports changes to the browser's audio and text tracks. Subscribe at any time.
   */
  onMetadataChange(callback: () => void): () => void {
    this.metadataListeners.add(callback);
    return () => this.metadataListeners.delete(callback);
  }

  private notifyMetadata = (): void => this.metadataListeners.forEach((callback) => callback());

  private watchMetadata(video: HTMLVideoElement, hls?: Hls): void {
    const { signal } = this.nativeEvents;
    for (const list of [this.nativeAudioTracks, video.textTracks]) {
      ['addtrack', 'removetrack', 'change'].forEach((name) =>
        list?.addEventListener?.(name, this.notifyMetadata, { signal }));
    }
    if (!hls) {
      ['durationchange', 'loadedmetadata', 'progress'].forEach((name) =>
        video.addEventListener(name, this.notifyMetadata, { signal }));
      return;
    }
    const { Events } = this.hlsCtor!;
    [
      Events.MANIFEST_PARSED,
      Events.LEVELS_UPDATED,
      Events.LEVEL_UPDATED,
      Events.LEVEL_SWITCHED,
      Events.AUDIO_TRACKS_UPDATED,
      // hls.js picks the track of a new audio group only after AUDIO_TRACKS_UPDATED.
      Events.AUDIO_TRACK_SWITCHING,
      Events.SUBTITLE_TRACKS_UPDATED,
      Events.SUBTITLE_TRACK_SWITCH,
    ].forEach((event) => hls.on(event, this.notifyMetadata));
  }

  destroy(): void {
    const nativeVideo = this.nativeVideo;
    this.destroyed = true;
    this.errorListeners.clear();
    this.metadataListeners.clear();
    this.warnings.stop();
    this.renewal?.destroy();
    this.renewal = this.session = null;
    this.recovery?.destroy();
    this.recovery = null;
    this.nativeEvents.abort();
    this.subtitles?.destroy();
    this.subtitles = null;
    this.nativeVideo = null;
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (nativeVideo?.getAttribute('src') === this.url) {
      nativeVideo.removeAttribute('src');
      nativeVideo.load();
    }
    this.restoreNative?.();
  }

  /** The latest live seek window. An ended EVENT playlist is exposed as VOD. */
  getLiveWindow(): LiveWindow | null {
    const video = this.hls?.media ?? this.nativeVideo;
    if (!video) return null;
    const details = this.hls?.latestLevelDetails;
    if (!(details?.live ?? (this.nativeVideo === video && video.duration === Infinity))) return null;

    const ranges = video.seekable;
    const index = ranges.length - 1;
    const start = index >= 0 ? Math.max(ranges.start(index), details?.fragmentStart ?? 0) : 0;
    const edge = index >= 0 ? Math.max(start, Math.min(ranges.end(index), details?.edge ?? Infinity)) : start;
    const sync = this.hls?.liveSyncPosition;
    const target = Math.min(edge, Math.max(start, sync ?? edge - 0.05));
    // A bare live feed may expose the few segments needed for startup.
    const minimumWindow = 3 * (details?.targetduration ?? 1);
    return { kind: details ? (details.type === 'EVENT' ? 'event' : 'live') : 'unknown', start, edge, target,
      canSeek: edge - start >= minimumWindow };
  }

  /** Seeks within the current window, or to the engine's live sync target. */
  seekLive(time?: number): void {
    const window = this.getLiveWindow();
    const video = this.hls?.media ?? this.nativeVideo;
    if (!video || !window || window.edge <= window.start) return;
    if (time === undefined) video.currentTime = window.target;
    else if (window.canSeek && Number.isFinite(time)) {
      video.currentTime = liveWindowPosition(window, time);
    }
  }

  static isCompatible(url: string): boolean {
    return isHlsUrl(url);
  }
}
