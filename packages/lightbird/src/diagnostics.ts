/**
 * `@lightbird/core/diagnostics`: opt-in playback metrics and a local, redacted export.
 *
 * A separate entry, so that pages which do not measure playback do not load it. Nothing here
 * sends data anywhere. A host that wants events elsewhere passes `onEvent`.
 *
 * @experimental The schema can change in a minor release. `DIAGNOSTICS_VERSION` changes with it.
 */
import { describeNativePlaybackError } from './utils/playback-error';
import { secondsBuffered } from './support/playback-health';
import type { PlaybackBackend, PlaybackErrorCode, PlaybackErrorDetail, PlaybackStage } from './utils/playback-error';
import type { PlaybackWarningCode } from './utils/playback-warnings';
import type { PlaybackPath, QualityLevel } from './types';
import type { VideoPlayer } from './video-processor';

export { watchPlaybackWarnings } from './utils/playback-warnings';
export type { PlaybackWarning } from './utils/playback-warnings';

export type { PlaybackPath } from './types';

/** Version of the events and of the report. */
export const DIAGNOSTICS_VERSION = 1;

/** Why a metric has no value. */
export type UnavailableReason =
  /** The browser has no API for it. */
  | 'browser'
  /** The player in use does not report it. */
  | 'player'
  /** Nothing has happened yet that could be measured. */
  | 'not_observed'
  /** The page was in the background, where browsers do not present frames. */
  | 'page_hidden'
  /** The media has no picture. */
  | 'no_video';

/**
 * `network`: the buffer ran empty while the media was downloading. `decoder`: media was
 * buffered, but was not decoded in time. `unknown`: the evidence fits neither.
 */
export type StallCause = 'network' | 'decoder' | 'unknown';

export type SessionEndReason = 'closed' | 'replaced' | 'failed';

export interface DiagnosticsQuality {
  height: number | null;
  bitrate: number | null;
  /** True when the engine picked it, false when the viewer pinned it. */
  automatic: boolean;
}

export type DiagnosticsEventData =
  | { type: 'session_start'; backend: PlaybackBackend; network: boolean }
  | { type: 'path_change'; from: PlaybackPath | null; to: PlaybackPath }
  | { type: 'first_frame'; startupMs: number | null; width: number; height: number }
  | { type: 'playing' | 'pause' | 'ended' }
  | { type: 'stall_start'; cause: StallCause }
  | { type: 'stall_end'; cause: StallCause; durationMs: number; recovered: boolean }
  /** `startup` marks a seek that began before playback did, and the one back from it: the player restores a position or takes a picture. */
  | { type: 'seek_start'; startup: boolean }
  /** `completed` is false when another seek, or the end of the source, came first. */
  | { type: 'seek_end'; startup: boolean; durationMs: number; completed: boolean }
  | { type: 'quality_change'; from: DiagnosticsQuality | null; to: DiagnosticsQuality }
  /** `null` once the problem that was reported is gone. */
  | { type: 'warning'; code: PlaybackWarningCode | null }
  | { type: 'error'; code: PlaybackErrorCode; stage: PlaybackStage; backend: PlaybackBackend; httpStatus: number | null }
  | { type: 'session_end'; reason: SessionEndReason };

export type DiagnosticsEvent = DiagnosticsEventData & {
  version: typeof DIAGNOSTICS_VERSION;
  instanceId: string;
  sessionId: string;
  /** Position in the session, from 0. */
  sequence: number;
  /** Milliseconds since the session started. */
  at: number;
  /** Playback position in seconds. */
  mediaTime: number;
};

/** A value is `null` when it was not measured. `unavailable` then says why. */
export interface DiagnosticsMetrics {
  /** From the start of the session to the first frame on screen. */
  startupMs: number | null;
  stallCount: number;
  stallMs: number;
  /** Completed seeks. Those before playback began are left out. */
  seekCount: number;
  seekP50Ms: number | null;
  seekP95Ms: number | null;
  totalFrames: number | null;
  droppedFrames: number | null;
}

export interface DiagnosticsSession {
  sessionId: string;
  backend: PlaybackBackend;
  /** True for media that is downloaded while it plays. */
  network: boolean;
  active: boolean;
  durationMs: number;
  path: PlaybackPath | null;
  quality: DiagnosticsQuality | null;
  width: number | null;
  height: number | null;
  /** Start and end of each buffered range, in seconds. */
  buffered: Array<[number, number]>;
  metrics: DiagnosticsMetrics;
  unavailable: Partial<Record<keyof DiagnosticsMetrics | 'audioDecoder' | 'quality', UnavailableReason>>;
  events: DiagnosticsEvent[];
  /** Older events that were dropped to keep the list short. The metrics still count them. */
  omittedEvents: number;
}

/** Holds no URL, file name, title, track name, error text or browser identity. */
export interface DiagnosticsReport {
  schema: 'lightbird.playback-diagnostics';
  version: typeof DIAGNOSTICS_VERSION;
  instanceId: string;
  sessions: DiagnosticsSession[];
}

export interface PlaybackDiagnosticsOptions {
  /** Tells several players on a page apart. It is part of the export, so keep it free of personal data. */
  instanceId?: string;
  /** Receives each event as it happens. Sending it anywhere is up to the host. */
  onEvent?: (event: DiagnosticsEvent) => void;
  /** Events kept for each session. Defaults to 500. */
  maxEvents?: number;
  /** Sessions kept for the export. Defaults to 10. */
  maxSessions?: number;
}

/** The parts of a player that are observed. Each is optional, like the engine behind it. */
export type DiagnosticsPlayer = Pick<
  VideoPlayer, 'onPlaybackError' | 'onPlaybackWarning' | 'onMetadataChange' | 'getPlaybackPath'
> & {
  getQualityLevels?(): QualityLevel[];
  getCurrentLevel?(): number;
  getRequestedLevel?(): number;
};

export interface DiagnosticsSessionOptions {
  /** Leave it out for a source that is set on the element directly. */
  player?: DiagnosticsPlayer;
  /** Defaults to `native`. */
  backend?: PlaybackBackend;
  /** True for media that is downloaded while it plays. Stall causes depend on it. */
  network?: boolean;
}

/** Enough for a stable percentile without growing for as long as a page is open. */
const MAX_SEEKS = 200;
/** hls.js moves a stalled video on by tenths of a second to get it going, which the browser reports as a seek. */
const NUDGE_SECONDS = 1;

/** One tenth of a millisecond is finer than browsers report. */
const round = (value: number): number => Math.round(value * 10) / 10;
const finite = (value: number): number => (Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0);

/** The smallest value that at least this share of the values does not exceed. */
function percentile(sorted: number[], share: number): number | null {
  return sorted.length ? sorted[Math.ceil(sorted.length * share) - 1] : null;
}

class Recorder {
  private readonly began = performance.now();
  private readonly listening = new AbortController();
  private readonly unsubscribe: Array<(() => void) | undefined>;
  private events: DiagnosticsEvent[] = [];
  private sequence = 0;
  /** Events and frames before the first `loadstart` belong to the source before this one. */
  private loading = false;
  private hasPlayed = false;
  private wasHidden = document.hidden;
  private audioOnly = false;
  private firstFrame = false;
  private frameRequest?: number;
  private startupMs: number | null = null;
  private path: PlaybackPath | null = null;
  private quality: DiagnosticsQuality | null = null;
  private stall: { at: number; position: number; cause: StallCause } | null = null;
  private stallCount = 0;
  private stallMs = 0;
  private seek: { at: number; from: number; startup: boolean; returns: boolean } | null = null;
  /** The last position the video showed outside a seek. */
  private position = 0;
  /** Where a seek of the startup that has just landed came from, and the next one may go back to. */
  private origin: number | null = null;
  private seekCount = 0;
  private seeks: number[] = [];
  /** Frames of sources that were replaced within the session, and the last reading of this one. */
  private earlierFrames = { total: 0, dropped: 0 };
  private frames: { total: number; dropped: number } | null = null;
  private lastError: PlaybackErrorDetail | null = null;
  private ended: DiagnosticsSession | null = null;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly sessionId: string,
    private readonly instanceId: string,
    private readonly maxEvents: number,
    private readonly options: DiagnosticsSessionOptions,
    private readonly onEvent?: (event: DiagnosticsEvent) => void,
  ) {
    const { player, backend = 'native', network = false } = options;
    this.emit({ type: 'session_start', backend, network });
    this.listen();
    this.requestFrame();
    this.unsubscribe = [
      player?.onPlaybackError?.(error => this.recordError(error)),
      player?.onPlaybackWarning?.(warning => this.emit({ type: 'warning', code: warning?.code ?? null })),
      player?.onMetadataChange?.(() => this.readPlayer()),
    ];
  }

  private listen(): void {
    const { video } = this;
    const { signal } = this.listening;
    const on = (type: string, listener: () => void) =>
      video.addEventListener(type, () => { if (this.loading) listener(); }, { signal });

    video.addEventListener('loadstart', () => { this.loading = true; }, { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.wasHidden = true;
    }, { signal });
    on('loadedmetadata', () => {
      this.audioOnly = video.videoWidth === 0;
      this.readPlayer();
    });
    on('timeupdate', () => {
      if (!video.seeking) {
        this.origin = null;
        this.position = video.currentTime;
      }
      this.readPlayer();
      this.readFrames();
    });
    on('playing', () => {
      this.hasPlayed = true;
      this.endStall(true);
      this.readPlayer();
      this.emit({ type: 'playing' });
    });
    on('waiting', () => this.startStall());
    on('pause', () => {
      this.endStall(false);
      this.emit({ type: 'pause' });
    });
    on('ended', () => {
      this.endStall(false);
      this.emit({ type: 'ended' });
    });
    on('seeking', () => {
      if (this.stall && Math.abs(video.currentTime - this.stall.position) < NUDGE_SECONDS) return;
      this.endStall(false);
      this.endSeek(false);
      const returns = this.origin !== null && Math.abs(video.currentTime - this.origin) < NUDGE_SECONDS;
      const startup = !this.hasPlayed || returns;
      this.seek = { at: performance.now(), from: this.position, startup, returns };
      this.emit({ type: 'seek_start', startup });
    });
    on('seeked', () => this.endSeek(true));
    on('emptied', () => {
      this.endStall(false);
      this.endSeek(false);
      // The next source starts up again, for example after a change of the audio track.
      this.hasPlayed = false;
      this.position = 0;
      this.origin = null;
    });
    on('error', () => {
      const { backend = 'native' } = this.options;
      // The players of streams recover from errors of the element, and report those they cannot recover from.
      if (video.error && backend !== 'hls' && backend !== 'dash') this.recordError(describeNativePlaybackError(video.error, backend));
    });
  }

  private emit(data: DiagnosticsEventData): void {
    if (this.ended) return;
    const event: DiagnosticsEvent = {
      ...data,
      version: DIAGNOSTICS_VERSION,
      instanceId: this.instanceId,
      sessionId: this.sessionId,
      sequence: this.sequence++,
      at: round(performance.now() - this.began),
      mediaTime: this.loading ? finite(this.video.currentTime) : 0,
    };
    this.events.push(event);
    if (this.events.length > this.maxEvents) this.events.shift();
    try {
      this.onEvent?.(event);
    } catch (error) {
      // A failing host must not stop playback.
      console.error('PlaybackDiagnostics: onEvent failed', error);
    }
  }

  private requestFrame(): void {
    this.frameRequest = this.video.requestVideoFrameCallback?.((_now, { width, height }) => {
      if (!this.loading) return this.requestFrame();
      this.firstFrame = true;
      if (!this.wasHidden) this.startupMs = round(performance.now() - this.began);
      this.readPlayer();
      this.emit({ type: 'first_frame', startupMs: this.startupMs, width, height });
    });
  }

  private startStall(): void {
    const { video, options } = this;
    // Waiting for the first frames, or for a seek, is counted as such.
    if (this.stall || !this.hasPlayed || video.seeking || video.paused) return;
    let cause: StallCause = 'decoder';
    if (secondsBuffered(video) < 1) cause = options.network ? 'network' : 'unknown';
    this.stall = { at: performance.now(), position: video.currentTime, cause };
    this.stallCount++;
    this.emit({ type: 'stall_start', cause });
  }

  private endStall(recovered: boolean): void {
    if (!this.stall) return;
    const { at, cause } = this.stall;
    const durationMs = round(performance.now() - at);
    this.stall = null;
    this.stallMs += durationMs;
    this.emit({ type: 'stall_end', cause, durationMs, recovered });
  }

  private endSeek(completed: boolean): void {
    if (!this.seek) return;
    const { at, from, startup, returns } = this.seek;
    const durationMs = round(performance.now() - at);
    this.seek = null;
    this.origin = startup && !returns ? from : null;
    if (completed) this.position = this.video.currentTime;
    if (completed && !startup) {
      this.seekCount++;
      this.seeks = [...this.seeks, durationMs].slice(-MAX_SEEKS);
    }
    this.emit({ type: 'seek_end', startup, durationMs, completed });
  }

  /** Notices a change of the engine, the audio decoder or the quality. */
  private readPlayer(): void {
    const { player } = this.options;
    const path: PlaybackPath | null = player?.getPlaybackPath
      ? player.getPlaybackPath()
      : { engine: 'native', audioDecoder: player ? null : 'browser' };
    const from = this.path;
    if (path && (path.engine !== from?.engine || path.audioDecoder !== from.audioDecoder)) {
      this.path = path;
      this.emit({ type: 'path_change', from, to: path });
    }

    const level = player?.getQualityLevels?.()[player.getCurrentLevel?.() ?? -1];
    if (!level) return;
    const previous = this.quality;
    const quality: DiagnosticsQuality = {
      height: level.height || null,
      bitrate: level.bitrate || null,
      automatic: (player?.getRequestedLevel?.() ?? -1) < 0,
    };
    this.quality = quality;
    if (quality.height !== previous?.height || quality.bitrate !== previous.bitrate || quality.automatic !== previous.automatic) {
      this.emit({ type: 'quality_change', from: previous, to: quality });
    }
  }

  private readFrames(): void {
    const reading = this.loading && this.video.getVideoPlaybackQuality?.();
    if (!reading) return;
    const { totalVideoFrames: total, droppedVideoFrames: dropped } = reading;
    // The browser counts from zero again for each source.
    if (this.frames && total < this.frames.total) {
      this.earlierFrames.total += this.frames.total;
      this.earlierFrames.dropped += this.frames.dropped;
    }
    this.frames = { total, dropped };
  }

  recordError(error: PlaybackErrorDetail): void {
    // The player and the page that handles its failure can both report it.
    if (error === this.lastError || error.code === 'aborted') return;
    this.lastError = error;
    const { code, stage, backend, httpStatus = null } = error;
    this.emit({ type: 'error', code, stage, backend, httpStatus });
  }

  end(reason: SessionEndReason): void {
    if (this.ended) return;
    if (this.loading) this.readPlayer();
    this.endStall(false);
    this.endSeek(false);
    this.emit({ type: 'session_end', reason });
    this.ended = { ...this.snapshot(), active: false };
    this.listening.abort();
    this.unsubscribe.forEach(stop => stop?.());
    if (this.frameRequest !== undefined) this.video.cancelVideoFrameCallback?.(this.frameRequest);
  }

  snapshot(): DiagnosticsSession {
    if (this.ended) return structuredCopy(this.ended);
    // A paused video reports no progress, and its player can still change.
    if (this.loading) this.readPlayer();
    this.readFrames();
    const { video, options, frames, earlierFrames } = this;
    const { player, backend = 'native', network = false } = options;
    const seeks = [...this.seeks].sort((a, b) => a - b);
    const unavailable: DiagnosticsSession['unavailable'] = {};

    if (this.startupMs === null) {
      if (typeof video.requestVideoFrameCallback !== 'function') unavailable.startupMs = 'browser';
      else if (this.audioOnly) unavailable.startupMs = 'no_video';
      else unavailable.startupMs = this.wasHidden ? 'page_hidden' : 'not_observed';
    }
    if (!seeks.length) unavailable.seekP50Ms = unavailable.seekP95Ms = 'not_observed';
    const hasFrames = frames !== null && !this.audioOnly;
    if (!hasFrames) {
      unavailable.totalFrames = unavailable.droppedFrames = this.audioOnly ? 'no_video'
        : typeof video.getVideoPlaybackQuality === 'function' ? 'not_observed' : 'browser';
    }
    if (!this.path) unavailable.audioDecoder = 'not_observed';
    else if (!this.path.audioDecoder) unavailable.audioDecoder = 'player';
    if (!this.quality) unavailable.quality = player?.getQualityLevels?.().length ? 'not_observed' : 'player';

    const buffered: Array<[number, number]> = [];
    for (let i = 0; this.loading && i < video.buffered.length; i++) {
      buffered.push([finite(video.buffered.start(i)), finite(video.buffered.end(i))]);
    }
    return structuredCopy({
      sessionId: this.sessionId,
      backend,
      network,
      active: true,
      durationMs: round(performance.now() - this.began),
      path: this.path,
      quality: this.quality,
      width: (this.loading && video.videoWidth) || null,
      height: (this.loading && video.videoHeight) || null,
      buffered,
      metrics: {
        startupMs: this.startupMs,
        stallCount: this.stallCount,
        stallMs: round(this.stallMs + (this.stall ? performance.now() - this.stall.at : 0)),
        seekCount: this.seekCount,
        seekP50Ms: percentile(seeks, 0.5),
        seekP95Ms: percentile(seeks, 0.95),
        totalFrames: hasFrames ? earlierFrames.total + frames.total : null,
        droppedFrames: hasFrames ? earlierFrames.dropped + frames.dropped : null,
      },
      unavailable,
      events: this.events,
      omittedEvents: this.sequence - this.events.length,
    });
  }
}

/** A host may keep or change what it gets without touching the recording. All of it is plain JSON. */
function structuredCopy(session: DiagnosticsSession): DiagnosticsSession {
  return JSON.parse(JSON.stringify(session)) as DiagnosticsSession;
}

/**
 * Records how playback goes in one player. Create one for each player.
 *
 * @experimental
 * @example
 * const diagnostics = new PlaybackDiagnostics({ onEvent: event => console.log(event) });
 * diagnostics.start(video, { player, backend: 'mkv' });
 * await player.initialize(video);
 * const report = JSON.stringify(diagnostics.export());
 */
export class PlaybackDiagnostics {
  readonly instanceId: string;
  private readonly options: PlaybackDiagnosticsOptions;
  private recorders: Recorder[] = [];
  private started = 0;

  constructor(options: PlaybackDiagnosticsOptions = {}) {
    this.options = options;
    this.instanceId = options.instanceId ?? Math.random().toString(36).slice(2, 10);
  }

  private get latest(): Recorder | undefined {
    return this.recorders[this.recorders.length - 1];
  }

  /**
   * Starts a session, and ends the one before it as `replaced`. Call it before the player is
   * initialized, or before the source is set on the element: startup is measured from here.
   */
  start(video: HTMLVideoElement, options: DiagnosticsSessionOptions = {}): void {
    const { maxEvents = 500, maxSessions = 10, onEvent } = this.options;
    this.end('replaced');
    const sessionId = `${this.instanceId}-${++this.started}`;
    this.recorders = [
      ...this.recorders,
      new Recorder(video, sessionId, this.instanceId, Math.max(1, maxEvents), options, onEvent),
    ].slice(-Math.max(1, maxSessions));
  }

  /**
   * Adds a failure that the player only reported by rejecting `initialize()`. Errors of the
   * element and of `onPlaybackError` are recorded already.
   */
  recordError(error: PlaybackErrorDetail): void {
    this.latest?.recordError(error);
  }

  /** Ends the session. Call it before the player is destroyed. */
  end(reason: SessionEndReason = 'closed'): void {
    this.latest?.end(reason);
  }

  /** The current session, or the last one once it has ended. `null` before the first. */
  getSession(): DiagnosticsSession | null {
    return this.latest?.snapshot() ?? null;
  }

  /** Everything that is recorded, as plain data that is ready for `JSON.stringify`. */
  export(): DiagnosticsReport {
    return {
      schema: 'lightbird.playback-diagnostics',
      version: DIAGNOSTICS_VERSION,
      instanceId: this.instanceId,
      sessions: this.recorders.map(recorder => recorder.snapshot()),
    };
  }
}
