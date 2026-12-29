import type { AudioTrack, Subtitle, Chapter } from "../types";
import { SubtitleConverter } from "../subtitles/subtitle-converter";
import { parseChaptersFromFFmpegLog } from "../parsers/chapter-parser";
import { firstInputDescription, streamHeader } from "../parsers/ffmpeg-log";
import { getLanguageName } from "../utils/language-names";
import { createFFmpegWorker } from "../workers/create-ffmpeg-worker";
import type { WorkerInbound, WorkerOutbound } from "../workers/ffmpeg-worker";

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

class MKVVideoCodecError extends Error {
  constructor() {
    super('This MKV could not display video. Try a version encoded as H.264 MP4.');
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

  private file: File;
  private playerFile: MKVPlayerFile;
  private videoElement: HTMLVideoElement | null = null;
  private objectUrl: string | null = null;
  private _cancelled = false;
  private readiness: AbortController | null = null;
  // Maps subtitle track ID → ffmpeg subtitle stream index
  private subtitleTrackMap: Map<string, number> = new Map();
  // Maps subtitle track ID → blob URL for cleanup
  private subtitleBlobUrls: Map<string, string> = new Map();
  private onProgress?: (progress: number) => void;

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

  private getWorker(): Worker {
    if (!this.worker) {
      const w = (MKVPlayer._workerFactory ?? createFFmpegWorker)();
      w.onmessage = (event: MessageEvent) => {
        this._handleWorkerMessage(event.data);
      };
      w.onerror = (error) => {
        console.error('FFmpeg worker error:', error);
        for (const { reject } of this.pendingOperations.values()) {
          reject(error);
        }
        this.pendingOperations.clear();
        if (this.worker === w) {
          this.worker = null;
        }
        w.terminate();
      };
      this.worker = w;
    }
    return this.worker;
  }

  private _handleWorkerMessage(msg: WorkerOutbound): void {
    const { id, type } = msg;

    if (type === 'PROGRESS') {
      this.onProgress?.(msg.progress);
      return; // progress messages don't resolve a pending operation
    }

    const pending = this.pendingOperations.get(id);
    if (!pending) return;

    this.pendingOperations.delete(id);

    if (type === 'ERROR') {
      pending.reject(msg.code === 'INVALID_AUDIO_TRACK' ? new RangeError(msg.error) : new Error(msg.error));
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
      this.getWorker().postMessage(message);
    });
  }

  async initialize(videoElement: HTMLVideoElement): Promise<MKVPlayerFile> {
    this.videoElement = videoElement;
    this._cancelled = false;
    this.readiness?.abort();
    const readiness = new AbortController();
    this.readiness = readiness;
    const { signal } = readiness;

    try {
      const probeUrl = URL.createObjectURL(this.file);
      let probeLogs: Promise<string> | undefined;
      let audioOnlyLogs: string | undefined;
      try {
        const nativeOk = await MKVPlayer._canPlayNatively(probeUrl, undefined, signal, async () => {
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
          this.objectUrl = probeUrl;
          this.playerFile.videoUrl = probeUrl;
          this.playerFile.audioTracks = [{ id: '0', name: 'Default Audio', lang: 'unknown' }];
          videoElement.src = probeUrl;
          this.onProgress?.(1);
          if (audioOnlyLogs !== undefined) {
            this._readMetadata(audioOnlyLogs);
            this.tracksReady = Promise.resolve();
          } else {
            this.tracksReady = (probeLogs ?? this._requestTrackLogs()).then(logs => {
              if (!this._cancelled) this._readMetadata(logs);
            }).catch(() => {});
          }
          return this.playerFile;
        }
      } finally {
        if (this.objectUrl !== probeUrl) URL.revokeObjectURL(probeUrl);
      }

      const result = await this.sendToWorker<{ type: 'REMUX_DONE'; data: Uint8Array; logs: string }>({
        id: crypto.randomUUID(),
        type: 'REMUX',
        payload: { file: this.file, fileName: this.file.name, audioTrackIndex: 0 },
      });
      if (signal.aborted) throw new CancellationError();
      const blob = new Blob([result.data as BlobPart], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);
      try {
        const remuxOk = await MKVPlayer._canPlayNatively(url, undefined, signal);
        if (signal.aborted) throw new CancellationError();
        if (!remuxOk) throw new MKVVideoCodecError();
        this._readMetadata(result.logs);
        this.remuxCache.set(0, url);
        this.objectUrl = url;
        this.playerFile.videoUrl = url;
        videoElement.src = url;
        this.onProgress?.(1);
      } finally {
        if (this.objectUrl !== url) URL.revokeObjectURL(url);
      }
    } catch (error) {
      if (signal.aborted || error instanceof CancellationError) throw new CancellationError();
      this.cancel();
      throw error;
    } finally {
      if (this.readiness === readiness) this.readiness = null;
    }

    return this.playerFile;
  }

  private async _requestTrackLogs(): Promise<string> {
    const probeResult = await this.sendToWorker<{ type: 'PROBE_DONE'; logs: string }>({
      id: crypto.randomUUID(),
      type: 'PROBE',
      payload: { file: this.file, fileName: this.file.name },
    });
    return probeResult.logs;
  }

  /** Fills the tracks and chapters from an FFmpeg log that describes the file. */
  private _readMetadata(logs: string): void {
    const { audioTracks, subtitleTracks } = parseStreamInfo(logs);

    // No duration is passed, so the last chapter keeps the end FFmpeg lists.
    // The video element may have no metadata yet, or still hold the last video.
    this.chapters = parseChaptersFromFFmpegLog(logs, 0);

    // VLC-style names
    this.playerFile.audioTracks = buildAudioTracks(audioTracks);
    if (audioTracks.length === 0) this.playerFile.activeAudioTrack = '-1';
    this.playerFile.subtitleTracks = buildSubtitleTracks(
      subtitleTracks,
      this.subtitleTrackMap,
    );
  }

  private async _remux(audioTrackIndex: number): Promise<string> {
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

    const blob = new Blob([result.data as BlobPart], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    // Store in cache — revocation happens only in destroy()
    this.remuxCache.set(audioTrackIndex, url);
    this.objectUrl = url;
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
    if (!this.videoElement) return;

    const trackIndex = Number(trackId);
    if (!Number.isSafeInteger(trackIndex) || trackIndex < 0 || String(trackIndex) !== trackId) {
      throw new RangeError(`Invalid MKV audio track ID ${trackId}`);
    }

    const currentTime = this.videoElement.currentTime;
    const wasPlaying = !this.videoElement.paused;

    const url = await this._remux(trackIndex);
    this.playerFile.activeAudioTrack = trackId;
    this.playerFile.videoUrl = url;
    this.videoElement.src = url;

    this.videoElement.addEventListener(
      'loadedmetadata',
      () => {
        // The element may hold the next video by now.
        if (this.videoElement!.src !== url) return;
        this.videoElement!.currentTime = currentTime;
        if (wasPlaying) {
          this.videoElement!.play().catch(console.error);
        }
      },
      { once: true },
    );
  }

  async switchSubtitle(trackId: string): Promise<void> {
    this.playerFile.activeSubtitleTrack = trackId;

    if (trackId === '-1' || !this.videoElement) return;

    const trackIndex = this.subtitleTrackMap.get(trackId);
    if (trackIndex === undefined) return; // Not an embedded track – handled elsewhere

    try {
      // Reuse a previously added track element if it exists
      const existing = this.videoElement.querySelector(
        `track[data-mkv-id="${trackId}"]`,
      ) as HTMLTrackElement | null;

      if (existing) {
        existing.track.mode = 'hidden';
        return;
      }

      // Extract subtitle from the container and convert to VTT
      const srtContent = await this._extractSubtitle(trackIndex);
      const vttContent = await SubtitleConverter.convertSrtToVtt(srtContent);
      const blob = new Blob([vttContent], { type: 'text/vtt' });
      const url = URL.createObjectURL(blob);
      this.subtitleBlobUrls.set(trackId, url);

      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.src = url;
      track.setAttribute('data-id', trackId);
      track.setAttribute('data-mkv-id', trackId);
      this.videoElement.appendChild(track);

      // Enable only this track (hidden so our custom overlay can render cues)
      track.track.mode = 'hidden';
    } catch (error) {
      console.error('MKVPlayer: Failed to extract subtitle', error);
    }
  }

  getActiveAudioTrack(): string {
    return this.playerFile.activeAudioTrack;
  }

  getActiveSubtitleTrack(): string {
    return this.playerFile.activeSubtitleTrack;
  }

  cancel(): void {
    this._cancelled = true;
    this.readiness?.abort();

    if (!this.worker) return;

    this.worker.terminate();
    this.worker = null;

    for (const { reject } of this.pendingOperations.values()) {
      reject(new CancellationError());
    }
    this.pendingOperations.clear();
  }

  destroy(): void {
    this._cancelled = true;
    this.readiness?.abort();
    // Reject any in-flight operations so callers don't hang
    for (const { reject } of this.pendingOperations.values()) {
      reject(new Error('MKVPlayer destroyed'));
    }
    this.pendingOperations.clear();

    // Terminate the worker so the FFmpeg WASM thread is killed
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }

    // Revoke all remux cache entries
    for (const url of this.remuxCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.remuxCache.clear();

    // Also revoke objectUrl explicitly (handles native fallback URL which is
    // stored in this.objectUrl but NOT in remuxCache)
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl); // safe to call twice — second call is a no-op
      this.objectUrl = null;
    }

    for (const url of this.subtitleBlobUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.subtitleBlobUrls.clear();
  }

  static isCompatible(file: File): boolean {
    return file.name.toLowerCase().endsWith('.mkv');
  }
}
