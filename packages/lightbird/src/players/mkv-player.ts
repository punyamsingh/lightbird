import { getAssetBase } from '../config';
import { PlaybackError } from '../utils/playback-error';
import type { AudioTrack, Subtitle, Chapter, PlaybackPath } from "../types";
import { SubtitleConverter } from "../subtitles/subtitle-converter";
import { parseChaptersFromFFmpegLog } from "../parsers/chapter-parser";
import { buildAudioTracks, buildSubtitleTracks, toTrackInfo, type TrackInfo } from "../utils/track-lists";
import { PlaybackWarnings, type PlaybackWarning } from "../utils/playback-warnings";
import type { ByteSource } from "../source/byte-source";
import { createFFmpegWorker } from "../workers/create-ffmpeg-worker";
import type { WorkerInbound, WorkerOutbound, WorkerRequest } from "../workers/ffmpeg-worker";
import type { EmbeddedMedia, EmbeddedMediaOptions } from "../engine/embedded-media";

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

export interface MKVPlayerFile {
  name: string;
  /** Empty while a file on a server plays without having been downloaded as a whole. */
  file: File;
  videoUrl?: string;
  audioTracks: AudioTrack[];
  subtitleTracks: Subtitle[];
  activeAudioTrack: string;
  activeSubtitleTrack: string;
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
    video: HTMLVideoElement, file: Blob | ByteSource, options: EmbeddedMediaOptions,
  ): Promise<EmbeddedMedia> => {
    const { EmbeddedMedia } = await import('../engine/embedded-media');
    return EmbeddedMedia.open(video, file, options);
  };

  protected file: File;
  private media: EmbeddedMedia | null = null;
  private subtitleCanvas: HTMLCanvasElement | null = null;
  protected playerFile: MKVPlayerFile;
  private videoElement: HTMLVideoElement | null = null;
  private nativeUrl: string | null = null;
  /** The latest one that gives the file piece by piece. */
  private streamUrl: string | undefined;
  private audioSwitch: AbortController | null = null;
  protected lifetime: AbortController | null = null;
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
      pending.reject(msg.code === 'INVALID_AUDIO_TRACK' ? new RangeError(msg.error) : new PlaybackError(msg.code ?? 'unknown', msg.code === 'worker_asset' ? 'worker' : 'decode', 'mkv', undefined, msg.asset));
    } else {
      pending.resolve(msg);
    }
  }

  private sendToWorker<T>(message: WorkerRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      this.pendingOperations.set(message.id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      try {
        this.getWorker().postMessage({ ...message, baseURL: getAssetBase() } satisfies WorkerInbound);
      } catch (error) {
        this.pendingOperations.delete(message.id);
        reject(error);
      }
    });
  }

  async initialize(videoElement: HTMLVideoElement): Promise<MKVPlayerFile> {
    const signal = this.begin(videoElement);
    // Opens while the browser prepares the picture, so that the sound can start with it.
    const opening = this.openMedia(videoElement, this.file, signal);
    const discardMedia = () => { void opening.then(media => media.close(), () => {}); };
    const enough = new AbortController();
    signal.addEventListener('abort', () => enough.abort());
    opening.then(media => media.limitProbe(enough), () => {});

    try {
      const probeUrl = URL.createObjectURL(this.file);
      let keepProbeUrl = false;
      let probeLogs: Promise<string> | undefined;
      let audioOnlyLogs: string | undefined;
      try {
        const canPlay = async (until: AbortSignal) => {
          const playable = await MKVPlayer._canPlayNatively(probeUrl, undefined, until, async () => {
            const media = await opening.catch(() => undefined);
            if (signal.aborted) return false;
            if (media) return !media.hasVideo && media.audio.length > 0;
            const logs = await (probeLogs ??= this._requestTrackLogs());
            const { hasOnlyAudio } = await import('../parsers/stream-info');
            if (hasOnlyAudio(logs)) audioOnlyLogs = logs;
            return !!audioOnlyLogs;
          });
          this.checkActive(signal);
          return playable;
        };
        let nativeOk = await canPlay(enough.signal);
        if (!nativeOk && await this.playStream(opening, signal)) return this.playerFile;
        // The browser may have had no time to answer.
        nativeOk ||= enough.signal.aborted && await canPlay(signal);
        if (nativeOk) {
          this.nativeUrl = probeUrl;
          keepProbeUrl = true;
          this.playerFile.videoUrl = probeUrl;
          this.playerFile.audioTracks = [{ id: '0', name: 'Default Audio', lang: 'unknown' }];
          videoElement.src = probeUrl;
          if (audioOnlyLogs) {
            await this._readMetadata(audioOnlyLogs);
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
      this.checkActive(signal);
      const blob = new Blob([result.data as BlobPart], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);
      let keepRemuxUrl = false;
      try {
        const remuxOk = await MKVPlayer._canPlayNatively(url, undefined, signal);
        this.checkActive(signal);
        if (!remuxOk) throw new PlaybackError('video_codec', 'decode', 'mkv');
        await this._readMetadata(result.logs);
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

  protected begin(video: HTMLVideoElement): AbortSignal {
    if (this.lifetime) this.destroy();
    this.videoElement = video;
    this.lifetime = new AbortController();
    return this.lifetime.signal;
  }

  protected openMedia(video: HTMLVideoElement, file: Blob | ByteSource, signal: AbortSignal): Promise<EmbeddedMedia> {
    return MKVPlayer._openMedia(video, file, {
      signal,
      onAudioError: () => this._stopEmbeddedAudio(),
      onStream: url => { this.playerFile.videoUrl = this.streamUrl = url; },
    });
  }

  /**
   * Gives the element the file piece by piece. False when it cannot be played that way. Throws when
   * converting the file would not help either.
   */
  protected async playStream(opening: Promise<EmbeddedMedia>, signal: AbortSignal): Promise<boolean> {
    const media = await opening.catch(() => undefined);
    // Players ask for them as soon as the element knows the video, which is before it shows a picture.
    if (media) this.chapters = media.chapters;
    const track = await media?.stream();
    this.checkActive(signal);
    if (!media || track === undefined) return false;
    this._useMedia(media);
    if (track >= 0) this.playerFile.activeAudioTrack = String(track);
    this.watchStream(media);
    this.onProgress?.(1);
    return true;
  }

  protected checkActive(signal: AbortSignal): void {
    if (signal.aborted) throw new CancellationError();
  }

  protected get isStreaming(): boolean {
    return !!this.media?.isStreaming;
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
      // Apps that do not serve the engine still have FFmpeg, which can list tracks from a mounted File.
      const trackLogs = probeLogs ?? this._requestTrackLogs();
      void this._watchNative(video, trackLogs, signal);
      return trackLogs.then(logs => {
        if (!signal.aborted) return this._readMetadata(logs);
      }).catch(() => {});
    }
    if (signal.aborted) return media.close();
    this._useMedia(media);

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

  private _useMedia(media: EmbeddedMedia): void {
    this.media = media;
    media.setSubtitleCanvas(this.subtitleCanvas);
    this.chapters = media.chapters;
    this._setTracks(toTrackInfo(media.audio), toTrackInfo(media.subtitles));
  }

  protected watchStream(media: EmbeddedMedia, network?: boolean): void {
    this.warnings.watch(this.videoElement!, {
      network, software: !!media.softwareVideo, streams: media.isPlaying ? undefined : media.descriptions,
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
    this.watchStream(media);
  }

  private async _requestTrackLogs(): Promise<string> {
    const probeResult = await this.sendToWorker<{ type: 'PROBE_DONE'; logs: string }>({
      id: crypto.randomUUID(),
      type: 'PROBE',
      payload: { file: this.file },
    });
    return probeResult.logs;
  }

  /** Watches the original file for audio that the browser leaves out. */
  private async _watchNative(video: HTMLVideoElement, trackLogs: Promise<string>, signal: AbortSignal): Promise<void> {
    if (!this.warnings.wanted) return;
    const logs = await trackLogs.catch(() => undefined);
    // A track switch replaces the source with converted audio.
    if (signal.aborted || this.playerFile.videoUrl !== this.nativeUrl) return;
    this.warnings.watch(video, { logs });
  }

  /** Fills the tracks and chapters from an FFmpeg log that describes the file. */
  private async _readMetadata(logs: string): Promise<void> {
    const { parseStreamInfo } = await import('../parsers/stream-info');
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

  protected async remux(audioTrackIndex: number, signal: AbortSignal): Promise<string | undefined> {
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
    this.audioSwitch = new AbortController();
    const { signal } = this.audioSwitch;
    const video = this.videoElement;
    const { media } = this;

    // The browser plays one track of the file as it is. Piece by piece, it gets the one that is wanted.
    if (media) {
      const track = await media.stream(trackIndex, video.currentTime);
      if (signal.aborted) return;
      if (track !== undefined) {
        this.playerFile.activeAudioTrack = trackId;
        this.watchStream(media);
        return;
      }
    }

    let url: string | undefined;
    try {
      url = await this.remux(trackIndex, signal);
    } catch (error) {
      if (signal.aborted) return;
      throw error;
    }
    if (signal.aborted || !url) return;
    // The converted copy has sound of its own.
    this.media?.stop();
    this.media?.stopStream();
    this.playerFile.activeAudioTrack = trackId;
    this.playerFile.videoUrl = url;

    // The video has moved on while the file was converted.
    const { currentTime, paused } = video;
    video.addEventListener(
      'loadedmetadata',
      () => {
        if (video.src !== url) return;
        video.currentTime = currentTime;
        if (!paused) void video.play().catch(console.error);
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

  setSubtitleCanvas(canvas: HTMLCanvasElement | null): void {
    this.subtitleCanvas = canvas;
    this.media?.setSubtitleCanvas(canvas);
  }

  getPlaybackPath(): PlaybackPath | null {
    const { videoUrl } = this.playerFile;
    const softwareVideo = this.media?.softwareVideo;
    return videoUrl ? {
      engine: videoUrl === this.nativeUrl ? 'native' : videoUrl === this.streamUrl ? 'incremental' : 'ffmpeg-remux',
      audioDecoder: this.media?.isPlaying ? 'media-engine' : 'browser',
      ...(softwareVideo && { softwareVideo }),
    } : null;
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
