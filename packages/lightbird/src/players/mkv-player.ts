import { PlaybackError } from '../utils/playback-error';
import type { AudioTrack, Subtitle, Chapter } from "../types";
import { SubtitleConverter } from "../subtitles/subtitle-converter";
import { parseChaptersFromFFmpegLog } from "../parsers/chapter-parser";
import { firstInputDescription, streamHeader } from "../parsers/ffmpeg-log";
import { getLanguageName } from "../utils/language-names";
import { PlaybackWarnings, type PlaybackWarning } from "../utils/playback-warnings";
import { createFFmpegWorker } from "../workers/create-ffmpeg-worker";
import type { WorkerInbound, WorkerOutbound } from "../workers/ffmpeg-worker";
import type { EmbeddedMedia, EmbeddedMediaOptions } from "../engine/embedded-media";
import type { AudioStreamInfo, SubtitleStreamInfo } from "../engine/protocol";

/**
 * Waits for a frame without starting playback. The caller owns the URL.
 * Older browsers use current frame data and positive video dimensions.
 * A caller can confirm an audio-only container after the browser loads audio.
 */
export async function canPlayNatively(
  objectUrl: string,
  timeoutMs = 3000,
  signal?: AbortSignal,
  confirmAudioOnly?: () => Promise<boolean>,
): Promise<boolean> {
  if (signal?.aborted) return false;
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const hasFrameCallback = typeof video.requestVideoFrameCallback === 'function';
    let frameCallback: number | undefined;
    let settled = false;
    let frameDeadlinePassed = false;
    let audioProbeStarted = false;
    let audioTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      clearTimeout(audioTimer);
      signal?.removeEventListener('abort', abort);
      if (frameCallback !== undefined) video.cancelVideoFrameCallback?.(frameCallback);
      video.onloadeddata = video.oncanplay = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      return true;
    };

    const finish = (result: boolean) => {
      if (cleanup()) resolve(result);
    };
    const fail = (error: unknown) => {
      if (cleanup()) reject(error);
    };
    const abort = () => finish(false);
    const timer = setTimeout(() => {
      frameDeadlinePassed = true;
      if (audioTimer !== undefined) return;
      if (confirmAudioOnly && !audioProbeStarted && video.videoWidth === 0) {
        audioTimer = setTimeout(abort, 15_000);
      } else {
        abort();
      }
    }, timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    const checkDecodedFrame = () => {
      if (!frameDeadlinePassed && !hasFrameCallback &&
          video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
        finish(true);
      }
    };
    video.onloadeddata = checkDecodedFrame;
    video.oncanplay = () => {
      checkDecodedFrame();
      if (!settled && frameDeadlinePassed && video.videoWidth > 0 && !audioProbeStarted) abort();
      if (!settled && confirmAudioOnly && video.videoWidth === 0 && !audioProbeStarted) {
        audioProbeStarted = true;
        clearTimeout(audioTimer);
        // Metadata may still be loading after the first-frame deadline.
        audioTimer = setTimeout(() => fail(new Error('Timed out reading MKV tracks')), 15_000);
        void confirmAudioOnly().then(audioOnly => {
          clearTimeout(audioTimer);
          audioTimer = undefined;
          if (audioOnly || frameDeadlinePassed) finish(audioOnly);
        }, fail);
      }
    };
    video.onerror = abort;

    if (hasFrameCallback) {
      const onFrame: VideoFrameRequestCallback = (_now, { width, height }) => {
        if (settled || frameDeadlinePassed) return;
        if (width > 0 && height > 0) finish(true);
        else frameCallback = video.requestVideoFrameCallback(onFrame);
      };
      frameCallback = video.requestVideoFrameCallback(onFrame);
    }
    video.preload = 'auto';
    video.src = objectUrl;
    video.load();
  });
}

export class CancellationError extends Error {
  constructor() {
    super('MKVPlayer: operation cancelled');
    this.name = 'CancellationError';
  }
}

/** Enough of an MKV to hold the headers that list its tracks. */
const HEADER_BYTES = 16 * 1024 * 1024;

class MKVVideoCodecError extends PlaybackError {
  constructor() {
    super('video_codec', 'decode', 'mkv');
    this.name = 'MKVVideoCodecError';
  }
}

export interface MKVPlayerFile {
  name: string;
  file: File;
  videoUrl?: string;
  audioTracks: AudioTrack[];
  subtitleTracks: Subtitle[];
  activeAudioTrack: string;
  activeSubtitleTrack: string;
}

interface TrackInfo {
  index: number;
  type: 'video' | 'audio' | 'subtitle';
  codec: string;
  lang?: string;
  title?: string;
  /** Matroska "forced" disposition — VLC marks these in the subtitle menu. */
  forced?: boolean;
  /** Matroska "default" disposition — the track FFmpeg auto-selects. */
  default?: boolean;
}

/**
 * Lists the streams of the input file. A track's `index` is the N in FFmpeg's
 * `0:a:N` / `0:s:N` stream specifiers.
 */
export function parseStreamInfo(logs: string): {
  videoTracks: TrackInfo[];
  audioTracks: TrackInfo[];
  subtitleTracks: TrackInfo[];
} {
  const videoTracks: TrackInfo[] = [];
  const audioTracks: TrackInfo[] = [];
  const subtitleTracks: TrackInfo[] = [];

  // FFmpeg prints a stream's title on an indented `title : …` line *below* the
  // `Stream #…` line (inside its `Metadata:` block), so we track the current
  // stream across lines and attach metadata to it as we go — mirroring how VLC
  // reads the Matroska track Name element.
  let current: TrackInfo | null = null;

  const lines = firstInputDescription(logs).split('\n');
  for (const line of lines) {
    // Any new stream header ends the previous stream's metadata block — including
    // non-media streams we don't track (e.g. Attachment/font streams), so their
    // `title :` lines can't leak onto the last untitled media track.
    if (/^\s*Stream #\d+:\d+/.test(line)) {
      current = null;
    }

    const streamMatch = streamHeader.exec(line);

    if (streamMatch) {
      const [, lang, type, rest] = streamMatch;
      // Codec is the first token after the type; the remainder may carry
      // dispositions like "(default) (forced)".
      const codec = rest.trim().split(/[\s,]/)[0];
      const forced = /\(forced\)/i.test(rest);
      const isDefault = /\(default\)/i.test(rest);
      const t = type.toLowerCase();
      const bucket =
        t === 'video' ? videoTracks : t === 'audio' ? audioTracks : subtitleTracks;

      current = {
        index: bucket.length,
        type: t as TrackInfo['type'],
        codec,
        lang,
        forced,
        default: isDefault,
      };
      bucket.push(current);
      continue;
    }

    // Chapter/program metadata blocks follow the streams — stop attaching their
    // titles to the last stream we saw.
    if (/^\s*(Chapter #|Program )/i.test(line)) {
      current = null;
      continue;
    }

    // Attach the first `title : …` line of the current stream's metadata block.
    // Keep the full value (VLC shows the whole track name; commas are allowed).
    if (current && current.title === undefined) {
      const titleMatch = line.match(/^\s*title\s*:\s*(.+)$/i);
      if (titleMatch) {
        current.title = titleMatch[1].trim();
      }
    }
  }

  return { videoTracks, audioTracks, subtitleTracks };
}

/**
 * Build a VLC-style track label: the embedded track name (verbatim) or a
 * "Track N" fallback, suffixed with the full language name in brackets and a
 * "[Forced]" marker when set — e.g. "Commentary - [English]" or
 * "Track 2 - [Japanese] [Forced]".
 */
function formatTrackName(index: number, t: TrackInfo): string {
  let label = t.title?.trim() || `Track ${index + 1}`;
  const langName = getLanguageName(t.lang);
  if (langName) label += ` - [${langName}]`;
  if (t.forced) label += ' [Forced]';
  return label;
}

/** The engine's streams of one type, in the shape that the FFmpeg log is parsed into. */
function toTrackInfo(streams: Array<AudioStreamInfo | SubtitleStreamInfo>): TrackInfo[] {
  return streams.map(({ type, codec, language, title, forced, default: isDefault }, index) => ({
    index, type, codec, lang: language, title, forced, default: isDefault,
  }));
}

/** Map parsed audio streams to AudioTrack metadata (VLC-style names). */
function buildAudioTracks(tracks: TrackInfo[]): AudioTrack[] {
  return tracks.map((t, i) => ({
    id: String(i),
    name: formatTrackName(i, t),
    lang: t.lang ?? 'unknown',
  }));
}

/**
 * Map parsed subtitle streams to Subtitle metadata (VLC-style names) and
 * (re)populate the id→ffmpeg-stream-index map used for extraction.
 */
function buildSubtitleTracks(
  tracks: TrackInfo[],
  trackMap: Map<string, number>,
): Subtitle[] {
  trackMap.clear();
  return tracks.map((t, i) => {
    const id = String(i);
    trackMap.set(id, i);
    return {
      id,
      name: formatTrackName(i, t),
      lang: t.lang ?? 'unknown',
      type: 'embedded' as const,
    };
  });
}

export class MKVPlayer {
  /**
   * Overrideable in tests to avoid real browser playback probes.
   * @internal
   */
  static _canPlayNatively: typeof canPlayNatively = canPlayNatively;

  /**
   * Replaces createFFmpegWorker in tests.
   * @internal
   */
  static _workerFactory: (() => Worker) | null = null;

  /**
   * Loads the media engine when the first MKV opens. Replaced in tests.
   * @internal
   */
  static _openMedia = async (
    video: HTMLVideoElement, file: File, options: EmbeddedMediaOptions,
  ): Promise<EmbeddedMedia> => {
    const { EmbeddedMedia } = await import('../engine/embedded-media');
    return EmbeddedMedia.open(video, file, options);
  };

  private file: File;
  private media: EmbeddedMedia | null = null;
  private playerFile: MKVPlayerFile;
  private videoElement: HTMLVideoElement | null = null;
  private nativeUrl: string | null = null;
  private audioSwitch: AbortController | null = null;
  private lifetime: AbortController | null = null;
  // Maps subtitle track ID → ffmpeg subtitle stream index
  private subtitleTrackMap: Map<string, number> = new Map();
  // Maps subtitle track ID → blob URL for cleanup
  private subtitleBlobUrls: Map<string, string> = new Map();
  private onProgress?: (progress: number) => void;
  private readonly warnings = new PlaybackWarnings();

  // Parsed chapter data
  private chapters: Chapter[] = [];

  // Maps audioTrackIndex → blob URL of the remuxed video
  private remuxCache: Map<number, string> = new Map();

  // Worker management
  private worker: Worker | null = null;
  private pendingOperations: Map<string, {
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  }> = new Map();

  /**
   * Resolves when the audio tracks, subtitle tracks and chapters are populated.
   * On the FFmpeg path this resolves after initialize() itself. On the native
   * path the probe runs in the background so initialize() returns first —
   * callers that need the real lists should await this promise. That path
   * replaces the promise, so read it after initialize().
   */
  tracksReady: Promise<void> = Promise.resolve();

  constructor(file: File, onProgress?: (progress: number) => void) {
    this.file = file;
    this.onProgress = onProgress;
    this.playerFile = {
      name: file.name,
      file,
      audioTracks: [],
      subtitleTracks: [],
      activeAudioTrack: '0',
      activeSubtitleTrack: '-1',
    };
  }

  /**
   * Reports problems that do not stop playback, such as audio the browser
   * cannot decode, and `null` once the problem is gone. Subscribe before
   * initialization.
   */
  onPlaybackWarning(callback: (warning: PlaybackWarning | null) => void): () => void {
    return this.warnings.subscribe(callback);
  }

  private getWorker(): Worker {
    if (!this.worker) {
      const w = (MKVPlayer._workerFactory ?? createFFmpegWorker)();
      w.onmessage = (event: MessageEvent) => {
        if (this.worker === w) this._handleWorkerMessage(event.data);
      };
      w.onerror = (error) => {
        if (this.worker !== w) return;
        console.error('FFmpeg worker error:', error);
        for (const { reject } of this.pendingOperations.values()) {
          reject(new PlaybackError('worker_asset', 'worker', 'mkv'));
        }
        this.pendingOperations.clear();
        this.worker = null;
        w.terminate();
      };
      this.worker = w;
    }
    return this.worker;
  }

  private _handleWorkerMessage(msg: WorkerOutbound): void {
    const { id, type } = msg;

    if (type === 'PROGRESS') {
      if (this.pendingOperations.has(id)) this.onProgress?.(msg.progress);
      return; // progress messages don't resolve a pending operation
    }

    const pending = this.pendingOperations.get(id);
    if (!pending) return;

    this.pendingOperations.delete(id);

    if (type === 'ERROR') {
      pending.reject(msg.code === 'INVALID_AUDIO_TRACK' ? new RangeError(msg.error) : new PlaybackError(msg.code ?? 'unknown', msg.code === 'worker_asset' ? 'worker' : 'decode', 'mkv'));
    } else {
      pending.resolve(msg);
    }
  }

  private sendToWorker<T>(message: WorkerInbound): Promise<T> {
    return new Promise((resolve, reject) => {
      this.pendingOperations.set(message.id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      try {
        this.getWorker().postMessage(message);
      } catch (error) {
        this.pendingOperations.delete(message.id);
        reject(error);
      }
    });
  }

  async initialize(videoElement: HTMLVideoElement): Promise<MKVPlayerFile> {
    if (this.lifetime) this.destroy();
    this.videoElement = videoElement;
    this.lifetime = new AbortController();
    const { signal } = this.lifetime;
    // Opens while the browser prepares the picture, so that the sound can start with it.
    const opening = MKVPlayer._openMedia(videoElement, this.file, {
      signal,
      onAudioError: () => this._stopEmbeddedAudio(),
    });
    const discardMedia = () => { void opening.then(media => media.close(), () => {}); };

    try {
      const probeUrl = URL.createObjectURL(this.file);
      let keepProbeUrl = false;
      let probeLogs: Promise<string> | undefined;
      let audioOnlyLogs: string | undefined;
      try {
        const nativeOk = await MKVPlayer._canPlayNatively(probeUrl, undefined, signal, async () => {
          const media = await opening.catch(() => undefined);
          if (signal.aborted) return false;
          if (media) return !media.hasVideo && media.audio.length > 0;
          probeLogs ??= this._requestTrackLogs();
          const logs = await probeLogs;
          const { audioTracks, videoTracks } = parseStreamInfo(logs);
          const hasVideoHeader = /^[ \t]*Stream #\d+:\d+[^\r\n]*?:[ \t]*Video:/im.test(firstInputDescription(logs));
          if (videoTracks.length || hasVideoHeader || !audioTracks.length) return false;
          audioOnlyLogs = logs;
          return true;
        });
        if (signal.aborted) throw new CancellationError();
        if (nativeOk) {
          this.nativeUrl = probeUrl;
          keepProbeUrl = true;
          this.playerFile.videoUrl = probeUrl;
          this.playerFile.audioTracks = [{ id: '0', name: 'Default Audio', lang: 'unknown' }];
          videoElement.src = probeUrl;
          if (audioOnlyLogs !== undefined) {
            this._readMetadata(audioOnlyLogs);
            this.tracksReady = Promise.resolve();
          } else {
            this.tracksReady = this._readTracks(videoElement, opening, probeLogs, signal);
          }
          this.onProgress?.(1);
          return this.playerFile;
        }
      } finally {
        if (!keepProbeUrl) URL.revokeObjectURL(probeUrl);
      }
      discardMedia();

      const result = await this.sendToWorker<{ type: 'REMUX_DONE'; data: Uint8Array; logs: string }>({
        id: crypto.randomUUID(),
        type: 'REMUX',
        payload: { file: this.file, fileName: this.file.name, audioTrackIndex: 0 },
      });
      if (signal.aborted) throw new CancellationError();
      const blob = new Blob([result.data as BlobPart], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);
      let keepRemuxUrl = false;
      try {
        const remuxOk = await MKVPlayer._canPlayNatively(url, undefined, signal);
        if (signal.aborted) throw new CancellationError();
        if (!remuxOk) throw new MKVVideoCodecError();
        this._readMetadata(result.logs);
        this.remuxCache.set(0, url);
        keepRemuxUrl = true;
        this.playerFile.videoUrl = url;
        videoElement.src = url;
        this.warnings.watch(videoElement, {});
        this.onProgress?.(1);
      } finally {
        if (!keepRemuxUrl) URL.revokeObjectURL(url);
      }
    } catch (error) {
      discardMedia();
      if (signal.aborted || error instanceof CancellationError) throw new CancellationError();
      this.cancel();
      throw error;
    }

    return this.playerFile;
  }

  /** Lists the tracks, and plays the sound here when the browser cannot decode it. */
  private async _readTracks(
    video: HTMLVideoElement,
    opening: Promise<EmbeddedMedia>,
    probeLogs: Promise<string> | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    let media: EmbeddedMedia;
    try {
      media = await opening;
    } catch {
      if (signal.aborted) return;
      // Apps that do not serve the engine still have FFmpeg, which copies the whole file to list the tracks.
      const trackLogs = probeLogs ?? this._requestTrackLogs();
      void this._watchNative(video, trackLogs, signal);
      return trackLogs.then(logs => {
        if (!signal.aborted) this._readMetadata(logs);
      }).catch(() => {});
    }
    if (signal.aborted) return media.close();
    this.media = media;
    this.chapters = media.chapters;
    this._setTracks(toTrackInfo(media.audio), toTrackInfo(media.subtitles));

    const support = await media.browserSupport();
    // A track switch replaces the source with converted audio.
    if (signal.aborted || this.playerFile.videoUrl !== this.nativeUrl) return;
    const track = media.preferredTrack;
    // A browser plays the first track that it can decode.
    const native = support.findIndex(status => status !== 'unsupported');
    if (native < 0 && track >= 0) {
      this._playEmbeddedAudio(track);
      return;
    }
    if (native > 0) this.playerFile.activeAudioTrack = String(native);
    this.warnings.watch(video, {
      streams: media.descriptions,
      // With a track that the browser says it can play, the silence can be part of the film.
      ...(track >= 0 && !support.includes('supported') && {
        replaceAudio: () => {
          this._playEmbeddedAudio(track);
          return true;
        },
      }),
    });
  }

  private _playEmbeddedAudio(track: number): void {
    const { media, videoElement } = this;
    if (!media || !videoElement) return;
    if (!media.isPlaying) this.warnings.watch(videoElement, {});
    media.play(track);
    this.playerFile.activeAudioTrack = String(track);
  }

  /** After a failure. The picture goes on, and the viewer is told why there is no sound. */
  private _stopEmbeddedAudio(): void {
    const { media, videoElement } = this;
    if (!media || !videoElement) return;
    media.stop();
    this.warnings.watch(videoElement, { streams: media.descriptions });
  }

  private async _requestTrackLogs(file = this.file): Promise<string> {
    const probeResult = await this.sendToWorker<{ type: 'PROBE_DONE'; logs: string }>({
      id: crypto.randomUUID(),
      type: 'PROBE',
      payload: { file, fileName: file.name },
    });
    return probeResult.logs;
  }

  /** Watches the original file for audio that the browser leaves out. */
  private async _watchNative(video: HTMLVideoElement, trackLogs: Promise<string>, signal: AbortSignal): Promise<void> {
    if (!this.warnings.wanted) return;
    const logs = await trackLogs.catch(() => {
      // FFmpeg takes the whole file into memory, which fails for a large one.
      // Its headers are enough to name the codecs.
      if (signal.aborted) return undefined;
      const { file } = this;
      return this._requestTrackLogs(new File([file.slice(0, HEADER_BYTES)], file.name)).catch(() => undefined);
    });
    // A track switch replaces the source with converted audio.
    if (signal.aborted || this.playerFile.videoUrl !== this.nativeUrl) return;
    this.warnings.watch(video, { logs });
  }

  /** Fills the tracks and chapters from an FFmpeg log that describes the file. */
  private _readMetadata(logs: string): void {
    const { audioTracks, subtitleTracks } = parseStreamInfo(logs);

    // No duration is passed, so the last chapter keeps the end FFmpeg lists.
    // The video element may have no metadata yet, or still hold the last video.
    this.chapters = parseChaptersFromFFmpegLog(logs, 0);
    this._setTracks(audioTracks, subtitleTracks);
  }

  private _setTracks(audioTracks: TrackInfo[], subtitleTracks: TrackInfo[]): void {
    // VLC-style names
    this.playerFile.audioTracks = buildAudioTracks(audioTracks);
    if (audioTracks.length === 0) this.playerFile.activeAudioTrack = '-1';
    this.playerFile.subtitleTracks = buildSubtitleTracks(
      subtitleTracks,
      this.subtitleTrackMap,
    );
  }

  private async _remux(audioTrackIndex: number, signal: AbortSignal): Promise<string | undefined> {
    // The initial remux at cache key 0 can also be a video-only MP4.
    const cached = this.playerFile.audioTracks[audioTrackIndex] && this.remuxCache.get(audioTrackIndex);
    if (cached) return cached;

    const opId = crypto.randomUUID();
    const result = await this.sendToWorker<{ type: 'REMUX_DONE'; data: Uint8Array; logs: string }>({
      id: opId,
      type: 'REMUX',
      payload: {
        file: this.file,
        fileName: this.file.name,
        audioTrackIndex,
        requireAudio: true,
      },
    });

    if (signal.aborted) return;
    const blob = new Blob([result.data as BlobPart], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    // Store in cache — revocation happens only in destroy()
    this.remuxCache.set(audioTrackIndex, url);
    return url;
  }

  private async _extractSubtitle(trackIndex: number): Promise<string> {
    const opId = crypto.randomUUID();
    const result = await this.sendToWorker<{ type: 'EXTRACT_SUBTITLE_DONE'; srtText: string }>({
      id: opId,
      type: 'EXTRACT_SUBTITLE',
      payload: {
        file: this.file,
        fileName: this.file.name,
        trackIndex,
      },
    });
    return result.srtText;
  }

  getAudioTracks(): AudioTrack[] {
    return this.playerFile.audioTracks;
  }

  getSubtitles(): Subtitle[] {
    return this.playerFile.subtitleTracks;
  }

  getChapters(): Chapter[] {
    return this.chapters;
  }

  async switchAudioTrack(trackId: string): Promise<void> {
    if (!this.videoElement || this.lifetime?.signal.aborted) return;

    const trackIndex = Number(trackId);
    if (!Number.isSafeInteger(trackIndex) || trackIndex < 0 || String(trackIndex) !== trackId) {
      throw new RangeError(`Invalid MKV audio track ID ${trackId}`);
    }

    this.audioSwitch?.abort();
    if (this.media?.isPlaying && this.media.audio[trackIndex]?.decodable) {
      this._playEmbeddedAudio(trackIndex);
      return;
    }
    this.audioSwitch = new AbortController();
    const { signal } = this.audioSwitch;
    const video = this.videoElement;
    const currentTime = video.currentTime;
    const wasPlaying = !video.paused;

    let url: string | undefined;
    try {
      url = await this._remux(trackIndex, signal);
    } catch (error) {
      if (signal.aborted) return;
      throw error;
    }
    if (signal.aborted || !url) return;
    // The converted copy has sound of its own.
    this.media?.stop();
    this.playerFile.activeAudioTrack = trackId;
    this.playerFile.videoUrl = url;

    video.addEventListener(
      'loadedmetadata',
      () => {
        if (video.src !== url) return;
        video.currentTime = currentTime;
        if (wasPlaying) void video.play().catch(console.error);
      },
      { once: true, signal },
    );
    video.src = url;
    this.warnings.watch(video, {});
  }

  async switchSubtitle(trackId: string): Promise<void> {
    const video = this.videoElement;
    const signal = this.lifetime?.signal;
    if (signal?.aborted) return;
    this.playerFile.activeSubtitleTrack = trackId;
    this.media?.hideSubtitle();

    if (trackId === '-1' || !video) return;

    const trackIndex = this.subtitleTrackMap.get(trackId);
    if (trackIndex === undefined) return; // Not an embedded track – handled elsewhere

    try {
      if (this.media) return await this.media.showSubtitle(trackIndex, trackId);

      // Reuse a previously added track element if it exists
      const selector = `track[data-mkv-id="${trackId}"]`;
      const existing = video.querySelector(
        selector,
      ) as HTMLTrackElement | null;

      if (existing) {
        existing.track.mode = 'hidden';
        return;
      }

      // Extract subtitle from the container and convert to VTT
      const srtContent = await this._extractSubtitle(trackIndex);
      const vttContent = await SubtitleConverter.convertSrtToVtt(srtContent);
      if (signal?.aborted || this.playerFile.activeSubtitleTrack !== trackId || video.querySelector(selector)) return;
      const blob = new Blob([vttContent], { type: 'text/vtt' });
      const url = URL.createObjectURL(blob);
      this.subtitleBlobUrls.set(trackId, url);

      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.src = url;
      track.setAttribute('data-id', trackId);
      track.setAttribute('data-mkv-id', trackId);
      video.appendChild(track);

      // Enable only this track (hidden so our custom overlay can render cues)
      track.track.mode = 'hidden';
    } catch (error) {
      if (!signal?.aborted) console.error('MKVPlayer: Failed to extract subtitle', error);
    }
  }

  /** The ID of the audio track that plays, once `tracksReady` has resolved. */
  getActiveAudioTrackId(): string {
    return this.playerFile.activeAudioTrack;
  }

  getActiveAudioTrack(): string {
    return this.playerFile.activeAudioTrack;
  }

  getActiveSubtitleTrack(): string {
    return this.playerFile.activeSubtitleTrack;
  }

  cancel(): void {
    this.lifetime?.abort();
    this.audioSwitch?.abort();
    this.warnings.stop();
    this.media?.close();
    this.media = null;

    if (!this.worker) return;

    this.worker.terminate();
    this.worker = null;

    for (const { reject } of this.pendingOperations.values()) {
      reject(new CancellationError());
    }
    this.pendingOperations.clear();
  }

  destroy(): void {
    this.cancel();
    this.videoElement?.querySelectorAll('track[data-mkv-id]').forEach(track => track.remove());
    this.videoElement = null;

    if (this.nativeUrl) {
      URL.revokeObjectURL(this.nativeUrl);
      this.nativeUrl = null;
    }

    // Revoke all remux cache entries
    for (const url of this.remuxCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.remuxCache.clear();

    for (const url of this.subtitleBlobUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.subtitleBlobUrls.clear();
  }

  static isCompatible(file: File): boolean {
    return file.name.toLowerCase().endsWith('.mkv');
  }
}
