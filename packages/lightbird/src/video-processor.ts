import type { PlaybackErrorDetail } from './utils/playback-error';
import type { PlaybackWarning } from './utils/playback-warnings';
import { SimplePlayer, type SimplePlayerFile } from './players/simple-player';
import { MKVPlayer, type MKVPlayerFile } from './players/mkv-player';
import { HLSPlayer, isHlsUrl, type LiveWindow } from './players/hls-player';
import type { AudioTrack, Subtitle, Chapter, HLSPlayerFile, PlaybackPath, VideoMetadata } from "./types";

/** The media description returned by the selected playback engine. */
export type ProcessedFile = SimplePlayerFile | MKVPlayerFile | HLSPlayerFile;

/** The lifecycle and track controls shared by LightBird's playback engines. */
export interface VideoPlayer {
  /** Attach the media source to an HTML video element and return its description. */
  initialize(videoElement: HTMLVideoElement): Promise<ProcessedFile>;
  /** Return the audio tracks currently known to the player. */
  getAudioTracks(): AudioTrack[];
  /** Return the subtitle tracks currently known to the player. */
  getSubtitles(): Subtitle[];
  /** HLS-only: the selected stream subtitle ID, or '-1' when off. */
  getActiveSubtitleTrackId?(): string;
  getLiveWindow?(): LiveWindow | null;
  seekLive?(time?: number): void;
  /** Subtitle files that come with the video, one at a time as they arrive. */
  getSubtitleFiles?(): AsyncIterable<File>;
  /** Return chapter markers when the player supplies them. */
  getChapters?(): Chapter[];
  /** The ID of the audio track the engine has selected, or `null` when unknown. */
  getActiveAudioTrackId?(): string | null;
  /** Select an audio track by its ID. */
  switchAudioTrack(trackId: string): Promise<void>;
  /**
   * Select a subtitle track by its ID. HLS-only: `-1` keeps showing the stream's
   * forced subtitles, unless `forced` is false.
   */
  switchSubtitle(trackId: string, options?: { forced?: boolean }): Promise<void>;
  /**
   * Draw the styled subtitles inside the file, those with the format `ass`, on a canvas that
   * covers the video element. The text is also the accessible name of the canvas, so do not
   * show the cues of such a track as well. `null` stops it.
   */
  setSubtitleCanvas?(canvas: HTMLCanvasElement | null): void;
  /** Release resources owned by this player. */
  destroy(): void;
  /** Cancel loading or processing when the playback engine supports it. */
  cancel?(): void;
  /**
   * Resolves when tracks and chapters are fully populated. Only meaningful for
   * MKVPlayer on the native path (where the probe runs after initialize()).
   * For all other players/paths this is already resolved when initialize() returns.
   */
  tracksReady?: Promise<void>;
  /** How the media is being played, or `null` while that is not decided. It can change during playback. */
  getPlaybackPath?(): PlaybackPath | null;
  /** HLS-only: metadata derived from the active rendition (see HLSPlayer). */
  getMetadata?(): Partial<VideoMetadata>;
  /** Subscribe to changes of the tracks or metadata during playback. Returns an unsubscribe fn. */
  onMetadataChange?(callback: () => void): () => void;
  /** Subscribe to terminal engine failures before initialization. */
  onPlaybackError?(callback: (error: PlaybackErrorDetail) => void): () => void;
  /**
   * Subscribe, before initialization, to problems that leave the video playing,
   * such as audio the browser cannot decode. The callback gets `null` once the
   * reported problem is gone.
   */
  onPlaybackWarning?(callback: (warning: PlaybackWarning | null) => void): () => void;
}

export function createVideoPlayer(
  source: File | string,
  externalSubtitles: File[] = [],
  onProgress?: (progress: number) => void,
): VideoPlayer {
  // String sources are remote URLs; only HLS streams have a dedicated player.
  if (typeof source === 'string') {
    if (isHlsUrl(source)) {
      return new HLSPlayer(source);
    }
    throw new Error(
      `createVideoPlayer: unsupported URL "${source}" — only HLS (.m3u8) stream URLs are supported; pass a File for other formats.`,
    );
  }

  // Smart format detection for File sources
  if (MKVPlayer.isCompatible(source)) {
    return new MKVPlayer(source, onProgress);
  }
  // Everything else, unknown formats included, goes to the browser's own player.
  return new SimplePlayer(source, externalSubtitles);
}

