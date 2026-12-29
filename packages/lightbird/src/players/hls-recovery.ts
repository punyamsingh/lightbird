import Hls, { type ErrorData, type HlsConfig, type LoaderConfig } from 'hls.js';
import { classifyHlsError } from './hls-error';
import { describeNativePlaybackError, PlaybackError, playbackRequestError, type PlaybackErrorDetail } from '../utils/playback-error';

const MAX_MEDIA_RECOVERIES = 2;
const NETWORK_RETRY = { maxNumRetry: 3, retryDelayMs: 400, maxRetryDelayMs: 1600 };

function withRetries(policy: { default: LoaderConfig }): { default: LoaderConfig } {
  return {
    default: {
      ...policy.default,
      timeoutRetry: { ...NETWORK_RETRY, maxNumRetry: 2 },
      errorRetry: {
        ...NETWORK_RETRY,
        shouldRetry: (config, count, _timeout, response, retry) => retry || (
          Boolean(config && count < config.maxNumRetry) &&
          (response?.code === 408 || response?.code === 429)
        ),
      },
    },
  };
}

/** Let hls.js retry individual requests within the same session and abort them on destroy. */
export function hlsLoadPolicies(config: HlsConfig): Partial<HlsConfig> {
  return {
    manifestLoadPolicy: withRetries(config.manifestLoadPolicy),
    playlistLoadPolicy: withRetries(config.playlistLoadPolicy),
    fragLoadPolicy: withRetries(config.fragLoadPolicy),
    keyLoadPolicy: withRetries(config.keyLoadPolicy),
  };
}

function clampPosition(video: HTMLVideoElement, position: number): number {
  const ranges = video.seekable;
  if (!ranges.length) return Number.isFinite(video.duration) ? Math.min(position, video.duration) : position;

  let closest = ranges.start(0);
  for (let i = 0; i < ranges.length; i++) {
    const start = ranges.start(i);
    const end = ranges.end(i);
    if (position >= start && position <= end) return position;
    const candidate = position < start ? start : end;
    if (Math.abs(candidate - position) < Math.abs(closest - position)) closest = candidate;
  }
  return closest;
}

/** Owns the one recovery timer and all media listeners for an HLS session. */
export class HlsRecovery {
  private readonly events = new AbortController();
  private restorePosition: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private terminal = false;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly hls: Hls | null,
    private readonly report: (detail: PlaybackErrorDetail) => void,
  ) {
    video.addEventListener('error', this.onVideoError, { signal: this.events.signal });
    hls?.on(Hls.Events.ERROR, this.onHlsError);
  }

  private onVideoError = () => {
    const error = this.video.error;
    if (!error || this.terminal || this.events.signal.aborted) return;
    const detail = describeNativePlaybackError(error, 'hls');
    if (detail.code === 'aborted') return;
    // The native backend exposes no request status. Retry only its network and decoder errors.
    if ((detail.code === 'decode' || (!this.hls && detail.code === 'unavailable')) && this.scheduleRecovery()) return;
    this.fail(detail);
  };

  private onHlsError = (_: typeof Hls.Events.ERROR, error: ErrorData) => {
    if (!error.fatal || this.terminal || this.events.signal.aborted) return;
    const { code, stage, status } = classifyHlsError(error);
    // Fatal network errors come after the engine exhausted the request policy.
    // Recover an actual decoder error, including a duplicate signal from hls.js.
    if (error.type === Hls.ErrorTypes.MEDIA_ERROR && this.video.error?.code === 3 &&
        (status === undefined || status < 400) && code === 'decode' && this.scheduleRecovery()) return;
    this.fail(code
      ? new PlaybackError(code, stage, 'hls').detail
      : playbackRequestError(stage === 'manifest' ? 'manifest' : 'source', 'hls', status).detail);
  };

  private scheduleRecovery(): boolean {
    if (this.timer !== null) return true;
    if (this.attempts >= MAX_MEDIA_RECOVERIES) return false;
    const delay = 400 * 2 ** this.attempts++;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.recover();
    }, delay);
    return true;
  }

  private recover(): void {
    const { video, hls } = this;
    const paused = video.paused;
    const lastPosition = video.currentTime;
    this.restorePosition?.abort();
    this.restorePosition = new AbortController();
    video.addEventListener('loadedmetadata', () => {
      if (lastPosition > 0) video.currentTime = clampPosition(video, lastPosition);
      // A paused video with an autoplay attribute must stay paused after reattachment.
      if (paused && video.paused && video.autoplay) video.pause();
    }, { once: true, signal: this.restorePosition.signal });

    if (hls) hls.recoverMediaError();
    else video.load();
    // Queue play now so a subsequent user pause can cancel this play attempt.
    if (!paused) void video.play().catch(() => {});
  }

  private fail(detail: PlaybackErrorDetail): void {
    this.terminal = true;
    this.destroy();
    if (this.hls?.loadingEnabled) this.hls.stopLoad();
    this.report(detail);
  }

  destroy(): void {
    this.events.abort();
    this.restorePosition?.abort();
    this.hls?.off(Hls.Events.ERROR, this.onHlsError);
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
