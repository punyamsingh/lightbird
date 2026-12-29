import { PlaybackError, playbackRequestError, type PlaybackErrorDetail } from '../utils/playback-error';
import type Hls from 'hls.js';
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

/** Plays HLS (`.m3u8`) streams via hls.js, falling back to native HLS (Safari). */
export class HLSPlayer implements VideoPlayer {
  private readonly url: string;
  private readonly playerFile: HLSPlayerFile;
  private hls: Hls | null = null;
  private hlsCtor: typeof Hls | null = null;
  private destroyed = false;
  private readonly errorListeners = new Set<(error: PlaybackErrorDetail) => void>();

  onPlaybackError(callback: (error: PlaybackErrorDetail) => void): () => void {
    this.errorListeners.add(callback);
    return () => this.errorListeners.delete(callback);
  }

  constructor(url: string) {
    this.url = url;
    this.playerFile = { url, qualityLevels: [] };
  }

  async initialize(videoElement: HTMLVideoElement): Promise<HLSPlayerFile> {
    // Lazy import keeps hls.js out of the MP4/MKV bundle.
    const [{ default: HlsCtor }, { classifyHlsError }] = await Promise.all([
      import('hls.js'), import('./hls-error'),
    ]).catch(() => {
      throw new PlaybackError('unknown', 'manifest', 'hls');
    });
    // Destroyed while hls.js was loading: the video was closed or replaced, and
    // the element may already hold another source. Leave it alone.
    if (this.destroyed) return this.playerFile;
    this.hlsCtor = HlsCtor;

    if (!HlsCtor.isSupported()) {
      // Safari and other native-HLS browsers — hand the URL straight to the element.
      videoElement.src = this.url;
      return this.playerFile;
    }

    const hls = new HlsCtor();
    this.hls = hls;
    hls.on(HlsCtor.Events.ERROR, (_event, data) => {
      if (this.destroyed || !data.fatal) return;
      const { code, stage, status } = classifyHlsError(data);
      const error = code
        ? new PlaybackError(code, stage, 'hls')
        : playbackRequestError(stage === 'manifest' ? 'manifest' : 'source', 'hls', status);
      this.errorListeners.forEach(callback => callback(error.detail));
    });
    hls.loadSource(this.url);
    hls.attachMedia(videoElement);
    return this.playerFile;
  }

  getAudioTracks(): AudioTrack[] {
    if (!this.hls) return [];
    return this.hls.audioTracks.map((track) => ({
      id: String(track.id),
      name: track.name,
      lang: track.lang || 'unknown',
    }));
  }

  getSubtitles(): Subtitle[] {
    // In-manifest HLS subtitle tracks are a stretch goal — see the HLS plan.
    return [];
  }

  switchAudioTrack(trackId: string): Promise<void> {
    if (this.hls) {
      const id = Number(trackId);
      if (!Number.isNaN(id)) this.hls.audioTrack = id;
    }
    return Promise.resolve();
  }

  switchSubtitle(): Promise<void> {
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

  /** The id of the audio track hls.js has selected, or `null` when none is known. */
  getActiveAudioTrackId(): string | null {
    const id = this.hls?.audioTrack ?? -1;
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
   * audio tracks updated, audio track switching). Returns an unsubscribe
   * function. A no-op on the native-HLS path.
   */
  onMetadataChange(callback: () => void): () => void {
    const hls = this.hls;
    const HlsCtor = this.hlsCtor;
    if (!hls || !HlsCtor) return () => {};

    const events = [
      HlsCtor.Events.MANIFEST_PARSED,
      HlsCtor.Events.LEVELS_UPDATED,
      HlsCtor.Events.LEVEL_SWITCHED,
      HlsCtor.Events.AUDIO_TRACKS_UPDATED,
      // hls.js picks the track of a new audio group only after AUDIO_TRACKS_UPDATED.
      HlsCtor.Events.AUDIO_TRACK_SWITCHING,
    ];
    events.forEach((event) => hls.on(event, callback));
    return () => events.forEach((event) => hls.off(event, callback));
  }

  destroy(): void {
    this.destroyed = true;
    this.errorListeners.clear();
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
  }

  static isCompatible(url: string): boolean {
    return isHlsUrl(url);
  }
}
