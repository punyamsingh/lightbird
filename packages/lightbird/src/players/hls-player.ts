import { PlaybackError, type PlaybackErrorDetail } from '../utils/playback-error';
import { PlaybackWarnings, type PlaybackWarning } from '../utils/playback-warnings';
import type Hls from 'hls.js';
import type { HlsRecovery } from './hls-recovery';
import type { VideoPlayer } from '../video-processor';
import type { AudioTrack, HLSPlayerFile, QualityLevel, Subtitle, VideoMetadata } from '../types';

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
  private readonly url: string;
  private readonly playerFile: HLSPlayerFile;
  private hls: Hls | null = null;
  private hlsCtor: typeof Hls | null = null;
  private destroyed = false;
  private video: HTMLVideoElement | null = null;
  private readonly streamTextTracks = new WeakSet<TextTrack>();
  private readonly textTrackIds = new WeakMap<TextTrack, string>();
  private nextTextTrackId = 0;
  /** The element that plays the stream itself, when hls.js cannot run. */
  private nativeVideo: HTMLVideoElement | null = null;
  /** Ends the listeners on `nativeVideo`, which outlives this player. */
  private readonly nativeEvents = new AbortController();
  private readonly errorListeners = new Set<(error: PlaybackErrorDetail) => void>();
  private recovery: HlsRecovery | null = null;
  private readonly warnings = new PlaybackWarnings();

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

  constructor(url: string) {
    this.url = url;
    this.playerFile = { url, qualityLevels: [] };
  }

  async initialize(videoElement: HTMLVideoElement): Promise<HLSPlayerFile> {
    // Lazy import keeps hls.js out of the MP4/MKV bundle.
    const [{ default: HlsCtor }, { HlsRecovery, hlsLoadPolicies }] = await Promise.all([
      import('hls.js'), import('./hls-recovery'),
    ]).catch(() => {
      throw new PlaybackError('unknown', 'manifest', 'hls');
    });
    // Destroyed while hls.js was loading: the video was closed or replaced, and
    // the element may already hold another source. Leave it alone.
    if (this.destroyed) return this.playerFile;
    this.hlsCtor = HlsCtor;
    this.video = videoElement;
    videoElement.textTracks?.addEventListener?.('addtrack', (event) => {
      const track = (event as TrackEvent).track;
      if (track) this.streamTextTracks.add(track as TextTrack);
    }, { signal: this.nativeEvents.signal });
    this.warnings.watch(videoElement, { network: true });

    if (!HlsCtor.isSupported()) {
      // Safari and other native-HLS browsers — hand the URL straight to the element.
      this.nativeVideo = videoElement;
      this.recovery = new HlsRecovery(videoElement, null, error => this.reportError(error));
      videoElement.src = this.url;
      return this.playerFile;
    }

    const hls = new HlsCtor(hlsLoadPolicies(HlsCtor.DefaultConfig));
    this.hls = hls;
    this.recovery = new HlsRecovery(videoElement, hls, error => this.reportError(error));
    hls.loadSource(this.url);
    hls.attachMedia(videoElement);
    return this.playerFile;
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
    return [...this.playlistSubtitles, ...this.browserSubtitles].map(({ subtitle }) => subtitle);
  }

  private get playlistSubtitles() {
    return (this.hls?.subtitleTracks ?? []).map((track, index) => ({
      index,
      subtitle: {
        // Playlist indexes can change when a rendition uses another subtitle group.
        id: 'hls:' + encodeURIComponent(JSON.stringify([track.lang ?? '', track.name, track.forced])),
        name: track.name,
        lang: track.lang ?? 'unknown',
        type: 'embedded' as const,
        forced: track.forced,
        default: track.default,
      },
    }));
  }

  private get browserSubtitles() {
    const external = new Set(Array.from(this.video?.querySelectorAll('track') ?? [], node => node.track));
    return Array.from(this.video?.textTracks ?? []).flatMap((track) => {
      const kind: string = track.kind;
      if (external.has(track) || !['subtitles', 'captions', 'forced'].includes(kind)) return [];
      if (this.hls && (!this.streamTextTracks.has(track)
        || !['textTrack1', 'textTrack2', 'textTrack3', 'textTrack4'].some(key => key in track))) {
        // hls.js 1.6 marks CEA tracks with their channel. Alternate subtitle
        // renditions also have DOM tracks, but their IDs belong to the playlist.
        return [];
      }
      let id = this.textTrackIds.get(track);
      if (!id) {
        id = 'hls-text:' + this.nextTextTrackId++;
        this.textTrackIds.set(track, id);
      }
      return [{
        track,
        subtitle: {
          id,
          name: track.label || track.language || (kind === 'captions' ? 'Closed captions' : 'Subtitles'),
          lang: track.language || 'unknown',
          type: 'embedded' as const,
          forced: kind === 'forced' || undefined,
        },
      }];
    });
  }

  getActiveSubtitleTrackId(): string {
    const browserId = this.browserSubtitles.find(({ track }) => track.mode === 'showing')?.subtitle.id;
    return browserId ?? (this.hls?.subtitleDisplay
      ? this.playlistSubtitles[this.hls.subtitleTrack]?.subtitle.id ?? '-1'
      : '-1');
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

  switchSubtitle(trackId?: string): Promise<void> {
    const playlist = this.playlistSubtitles.find(({ subtitle }) => subtitle.id === trackId);
    const browser = this.browserSubtitles;
    const selected = browser.find(({ subtitle }) => subtitle.id === trackId);
    if (!playlist && !selected && trackId !== '-1') return Promise.resolve();

    if (this.hls) {
      this.hls.subtitleDisplay = Boolean(playlist);
      this.hls.subtitleTrack = playlist?.index ?? -1;
    }
    browser.forEach(({ track }) => {
      const mode = track === selected?.track ? 'showing' : 'disabled';
      if (track.mode !== mode) track.mode = mode;
    });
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
   * it reports changes to the browser's audio and text tracks.
   */
  onMetadataChange(callback: () => void): () => void {
    const hls = this.hls;
    const HlsCtor = this.hlsCtor;
    const lists = [this.nativeAudioTracks, this.video?.textTracks];
    const names = ['addtrack', 'removetrack', 'change'];
    lists.forEach(list => names.forEach(name =>
      list?.addEventListener?.(name, callback, { signal: this.nativeEvents.signal })));
    const unsubscribeLists = () => lists.forEach(list => names.forEach(name =>
      list?.removeEventListener?.(name, callback)));
    if (!hls || !HlsCtor) {
      const video = this.nativeVideo;
      const events = ['durationchange', 'loadedmetadata', 'progress'];
      events.forEach(event => video?.addEventListener(event, callback, { signal: this.nativeEvents.signal }));
      return () => {
        unsubscribeLists();
        events.forEach(event => video?.removeEventListener(event, callback));
      };
    }

    const events = [
      HlsCtor.Events.MANIFEST_PARSED,
      HlsCtor.Events.LEVELS_UPDATED,
      HlsCtor.Events.LEVEL_UPDATED,
      HlsCtor.Events.LEVEL_SWITCHED,
      HlsCtor.Events.AUDIO_TRACKS_UPDATED,
      // hls.js picks the track of a new audio group only after AUDIO_TRACKS_UPDATED.
      HlsCtor.Events.AUDIO_TRACK_SWITCHING,
      HlsCtor.Events.SUBTITLE_TRACKS_UPDATED,
      HlsCtor.Events.SUBTITLE_TRACK_SWITCH,
    ];
    events.forEach((event) => hls.on(event, callback));
    return () => {
      unsubscribeLists();
      events.forEach((event) => hls.off(event, callback));
    };
  }

  destroy(): void {
    const nativeVideo = this.nativeVideo;
    this.destroyed = true;
    this.errorListeners.clear();
    this.warnings.stop();
    this.recovery?.destroy();
    this.recovery = null;
    this.nativeEvents.abort();
    this.browserSubtitles.forEach(({ track }) => { track.mode = 'disabled'; });
    this.video = null;
    this.nativeVideo = null;
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (nativeVideo?.getAttribute('src') === this.url) {
      nativeVideo.removeAttribute('src');
      nativeVideo.load();
    }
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
