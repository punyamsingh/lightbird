import type { PlaybackErrorDetail } from './utils/playback-error';
import { inferMediaSourceType, type MediaSource, type MediaSourceOptions } from './source/media-kind';
import type { NativeSession } from './source/native-session';
import type { PlaybackWarning } from './utils/playback-warnings';
import { SimplePlayer, type SimplePlayerFile } from './players/simple-player';
import { MKVPlayer, type MKVPlayerFile } from './players/mkv-player';
import { HLSPlayer, type LiveWindow } from './players/hls-player';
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
  /**
   * Go on with the same media at another address, for example before the old one expires. Keeps the
   * position, playback, and the chosen tracks and quality. Only players of a URL have it.
   */
  renew?(url: string): Promise<void>;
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

/** Construct a player using an explicit type or synchronous filename/MIME detection. */
export function createVideoPlayer(
  source: MediaSource,
  externalSubtitles: File[] = [],
  onProgress?: (progress: number) => void,
  options: Omit<MediaSourceOptions, 'signal'> = {},
): VideoPlayer {
  const type = inferMediaSourceType(source, options.type);
  if (typeof source === 'string') {
    if (type === 'hls') return new HLSPlayer(source, options.requests, options);
    let url = source;
    let video: HTMLVideoElement | undefined;
    let session: NativeSession | undefined;
    const errorListeners = new Set<(error: PlaybackErrorDetail) => void>();
    const startSession = async () => {
      const element = video;
      const { NativeSession } = await import('./source/native-session');
      // Not when the player was destroyed while the code was loading.
      if (element && video === element) {
        session ??= new NativeSession(element, url, options, error => errorListeners.forEach(report => report(error)));
      }
      return session;
    };
    return {
      async initialize(element) {
        video = element;
        if (options.requests || options.renewSource) await (await startSession())?.open();
        else element.src = url;
        return { url, qualityLevels: [] };
      },
      onPlaybackError(callback) {
        errorListeners.add(callback);
        return () => errorListeners.delete(callback);
      },
      async renew(next) {
        if (!video) url = next;
        // At once where possible, so that it replaces a request whose answer is about to come.
        else await (session ?? await startSession())?.renew(next);
      },
      getAudioTracks: () => [],
      getSubtitles: () => [],
      getPlaybackPath: () => ({ engine: 'native', audioDecoder: 'browser' }),
      async switchAudioTrack() {},
      async switchSubtitle() {},
      destroy() {
        errorListeners.clear();
        if (session) session.destroy();
        else if (video?.getAttribute('src') === url) {
          video.removeAttribute('src');
          video.load();
        }
        video = session = undefined;
      },
    };
  }
  const file = 'name' in source ? source as File : new File([source], 'video', { type: source.type });
  return type === 'mkv' ? new MKVPlayer(file, onProgress) : new SimplePlayer(file, externalSubtitles);
}

/** Resolve ambiguous URLs and prepare remote MKV files before constructing the engine. */
export async function prepareVideoPlayer(source: MediaSource, options: MediaSourceOptions = {}): Promise<VideoPlayer> {
  options.signal?.throwIfAborted();
  const type = inferMediaSourceType(source, options.type);
  if (typeof source !== 'string' || (type && type !== 'mkv')) {
    return createVideoPlayer(source, [], undefined, options);
  }
  const { prepareRemotePlayer } = await import('./source/prepare-remote-source');
  const prepared = await prepareRemotePlayer(source, options);
  return prepared.player ?? createVideoPlayer(prepared.source, [], undefined, { ...options, type: prepared.type });
}
