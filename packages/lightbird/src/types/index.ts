import type { MediaSourceType } from '../source';

export interface Chapter {
  index: number;
  title: string;
  startTime: number;   // seconds
  endTime: number;     // seconds (= next chapter's startTime, or video duration)
}

export interface PlaylistItem {
  id: string;
  name: string;
  url: string;
  type: 'video' | 'stream';
  /** Optional routing hint for a stream URL. */
  sourceType?: MediaSourceType;
  /** Set only on items added via magnet link. */
  source?: 'torrent';
  file?: File;
  duration?: number;
}

export interface TorrentStatus {
  /** `error` also follows `ready` when the torrent breaks off. */
  status: 'idle' | 'loading-metadata' | 'ready' | 'error';
  /** Until the torrent has loaded, the name that the link gives. */
  torrentName: string;
  numPeers: number;
  downloadSpeed: number;
  uploadSpeed: number;
  /** Downloaded part of the video that was opened last, from 0 to 1. */
  progress: number;
  error: string | null;
}

export interface SubtitleCue {
  startTime: number;
  endTime: number;
  text: string;
}

export interface Subtitle {
  id: string;
  name: string;
  lang: string;
  forced?: boolean;
  default?: boolean;
  url?: string; // For external subtitles
  type: 'embedded' | 'external';
  /**
   * Detected source format (vtt, srt, ass, ssa). Defaults to 'vtt'. An embedded track that
   * is 'ass' has styles, which a player draws on the canvas given to `setSubtitleCanvas`.
   */
  format?: 'vtt' | 'srt' | 'ass' | 'ssa';
  /**
   * Set for an embedded track stored as pictures, as on Blu-ray, DVD and television. It has no text. A
   * player draws it on the canvas given to `setSubtitleCanvas`.
   */
  picture?: boolean;
  /** `false` for an embedded track stored as pictures that cannot be shown. */
  supported?: boolean;
}

/** A single subtitle offered by the online search provider. */
export interface SubtitleSearchResult {
  /** Provider-side file identifier used to request the download. */
  fileId: string;
  fileName: string;
  /** ISO 639 language code, lowercased. */
  language: string;
  /** Release name the subtitle was timed against, e.g. "Movie.2019.1080p.BluRay". */
  release: string;
  downloadCount: number;
  rating: number;
  hearingImpaired: boolean;
  /** True when matched by video hash — these are the ones that will be in sync. */
  hashMatch: boolean;
  uploadDate?: string;
}

/** Search criteria. At least one of `hash` or `text` must be present. */
export interface SubtitleSearchQuery {
  /** OpenSubtitles video hash, 16 hex characters. */
  hash?: string;
  /** File size in bytes; the provider requires it alongside a hash. */
  fileSize?: number;
  /** Free-text fallback, usually derived from the filename. */
  text?: string;
  /** ISO 639-1 codes to filter by. Empty means all languages. */
  languages?: string[];
}

export interface AudioTrack {
  id: string;
  name: string;
  lang: string;
}

export interface VideoFilters {
  brightness: number;
  contrast: number;
  saturate: number;
  hue: number;
}

export interface VideoMetadata {
  filename: string;
  fileSize: number | null;
  duration: number;
  container: string;
  width: number;
  height: number;
  frameRate: number | null;
  videoBitrate: number | null;
  videoCodec: string | null;
  colorSpace: string | null;
  audioTracks: AudioTrackMeta[];
  subtitleTracks: SubtitleTrackMeta[];
  /** Number of HLS/adaptive renditions, when playing an adaptive stream. */
  streamRenditions?: number | null;
}

export interface AudioTrackMeta {
  index: number;
  codec: string | null;
  channels: number | null;
  sampleRate: number | null;
  language: string | null;
  bitrate: number | null;
}

export interface SubtitleTrackMeta {
  index: number;
  format: string | null;
  language: string | null;
}

/** Which engine plays the media, and what decodes its sound. */
/** Why the picture is decoded by LightBird, which takes more of the device than the browser's own decoders. */
export interface SoftwareVideo {
  /** FFmpeg's name, such as `mpeg4` for DivX and Xvid. */
  codec: string;
  /** `unsupported_codec`: the browser has no decoder for it. */
  reason: 'unsupported_codec';
}

export interface PlaybackPath {
  /**
   * `native`: the browser plays the original. `incremental`: it gets the original video piece by
   * piece in a container that it can read. `ffmpeg-remux`: it plays a copy that FFmpeg
   * converted. `hls.js` and `native-hls`: an HLS stream, through hls.js or by the
   * browser itself. `shaka`: a DASH stream, through Shaka Player.
   */
  engine: 'native' | 'incremental' | 'ffmpeg-remux' | 'hls.js' | 'native-hls' | 'shaka';
  /** `media-engine` is LightBird's own decoder. `null` when the player does not know. */
  audioDecoder: 'browser' | 'media-engine' | null;
  /** Set while LightBird decodes the picture itself. */
  softwareVideo?: SoftwareVideo;
}

/** A single quality rendition of a stream (e.g. 1080p, 720p). */
export interface QualityLevel {
  index: number;
  height: number;
  bitrate: number;
  name: string;
}

/** Result of initialising a stream via `HLSPlayer` or `DashPlayer`. */
export interface HLSPlayerFile {
  url: string;
  qualityLevels: QualityLevel[];
}
