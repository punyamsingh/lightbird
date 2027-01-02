import type { PlaybackWarningCode } from '../utils/playback-warnings';
import type { DecodeStatus } from './decode-support';

/** What one interval of playback looked like. Paused and hidden time is never sampled. */
export interface HealthSample {
  /** Seconds that passed, and the media seconds that played in them. */
  elapsed: number;
  advanced: number;
  playbackRate: number;
  /** The browser ran out of decoded media at some point. */
  waited: boolean;
  /** Seconds of media loaded past the playback position, or that were when a wait began. */
  bufferedAhead: number;
  /** False while the viewer has the sound off. */
  audible: boolean;
  /** Bytes decoded since the source loaded. Only Chromium counts them. */
  audioBytes?: number;
  videoBytes?: number;
  /** Frames decoded in the interval, and how many of those were not shown. */
  frames?: number;
  droppedFrames?: number;
}

export interface HealthOptions {
  /**
   * Whether the browser should decode the file's audio. Leave it out when the
   * file has no audio or its tracks are not known: neither can be told apart
   * from audio that fails to decode.
   */
  audio?: DecodeStatus;
  /** True for media that is still being downloaded while it plays. */
  network?: boolean;
  /** True for a picture that LightBird decodes, and not the browser. */
  software?: boolean;
  /** True for a video that has played before, so that its first wait is not taken for the start. */
  started?: boolean;
}

const WINDOW = 10;
/** Slow samples of one kind, out of the window, that make a warning. */
const SLOW_LIMIT = 5;
/** Smooth samples in a row that take it back. */
const RECOVERY = 5;
/** A track can start late, so silence alone needs longer to count than silence the browser announced. */
const SILENT_LIMIT = { unsupported: 2, supported: 10, unknown: 10 };
const LOW_FRAME_RATE = 24;

/** Turns playback samples into the one problem worth reporting, or `null`. */
export class PlaybackHealth {
  private recent: Array<PlaybackWarningCode | null> = [];
  private slow: PlaybackWarningCode | null = null;
  private silentSamples = 0;
  /** Samples left in which playback that has not moved yet may still be starting up. */
  private startup: number;

  constructor(private readonly options: HealthOptions) {
    this.startup = options.started ? 0 : WINDOW;
  }

  /** Playback started, resumed or moved: the wait that follows is expected. */
  settle(): void {
    this.recent = [];
    this.startup = WINDOW;
  }

  /** The cause may be gone, such as a high playback rate. */
  forgetSlowness(): void {
    this.slow = null;
  }

  add(sample: HealthSample): PlaybackWarningCode | null {
    this.addAudio(sample);
    this.addSpeed(sample);
    return this.current;
  }

  get current(): PlaybackWarningCode | null {
    const { audio } = this.options;
    return audio && this.silentSamples >= SILENT_LIMIT[audio] ? 'audio_unsupported' : this.slow;
  }

  private addAudio({ audible, advanced, audioBytes, videoBytes }: HealthSample): void {
    if (audioBytes) this.silentSamples = 0;
    else if (audible && advanced > 0 &&
        (audioBytes === undefined ? this.options.audio === 'unsupported' : videoBytes)) {
      this.silentSamples++;
    }
  }

  private addSpeed(sample: HealthSample): void {
    const { elapsed, advanced, playbackRate, waited, bufferedAhead, frames = 0, droppedFrames = 0 } = sample;
    const stalled = waited && advanced < elapsed * playbackRate / 2;
    if (advanced <= 0 && waited && this.startup > 0) {
      this.startup--;
      return;
    }
    this.startup = 0;

    // Frames that were decoded in time can still be dropped because the display
    // is slower than the video, so drops only count when too few are left.
    const dropping = droppedFrames > frames / 5 && (frames - droppedFrames) / elapsed < LOW_FRAME_RATE;
    let cause: PlaybackWarningCode | null = null;
    const starved = stalled && bufferedAhead < 1;
    if (starved && this.options.network) cause = 'network_slow';
    else if (starved ? this.options.software : stalled || dropping) cause = 'decoder_slow';

    this.recent = [...this.recent, cause].slice(-WINDOW);
    if (cause && this.recent.filter(entry => entry === cause).length >= SLOW_LIMIT) this.slow = cause;
    else if (this.recent.length >= RECOVERY && this.recent.slice(-RECOVERY).every(entry => !entry)) this.slow = null;
  }
}

type CountingVideo = HTMLVideoElement & {
  webkitAudioDecodedByteCount?: number;
  webkitVideoDecodedByteCount?: number;
};

export function secondsBuffered({ buffered, currentTime }: HTMLVideoElement): number {
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= currentTime + 0.1 && buffered.end(i) >= currentTime) {
      return buffered.end(i) - currentTime;
    }
  }
  return 0;
}

/** Samples a playing video once a second and reports each change of its health. */
export function watchHealth(
  element: HTMLVideoElement,
  options: HealthOptions,
  signal: AbortSignal,
  onChange: (code: PlaybackWarningCode | null) => void,
): void {
  if (signal.aborted) return;
  const video: CountingVideo = element;
  let health = new PlaybackHealth(options);
  let reported: PlaybackWarningCode | null = null;
  let last: { at: number; time: number; frames?: number; dropped?: number } | null = null;
  /** What was buffered when the current wait began, or `null` while there is none. */
  let waitedWith: number | null = null;
  /** Whether that wait goes on. `waitedWith` outlives it, until the next sample. */
  let waiting = false;

  const report = () => {
    if (health.current === reported) return;
    reported = health.current;
    onChange(reported);
  };
  const sample = () => {
    const { currentTime, duration } = video;
    if (video.paused || video.ended || (video.seeking && waitedWith === null) || document.hidden || duration - currentTime < 1) {
      last = null;
      return;
    }
    const quality = video.getVideoPlaybackQuality?.();
    const starved = video.readyState < video.HAVE_FUTURE_DATA;
    const previous = last;
    last = {
      at: performance.now(),
      time: currentTime,
      frames: quality?.totalVideoFrames,
      dropped: quality?.droppedVideoFrames,
    };
    if (previous) {
      health.add({
        elapsed: (last.at - previous.at) / 1000,
        advanced: currentTime - previous.time,
        playbackRate: video.playbackRate,
        waited: waitedWith !== null || starved,
        bufferedAhead: waitedWith ?? secondsBuffered(video),
        audible: !video.muted && video.volume > 0,
        audioBytes: video.webkitAudioDecodedByteCount,
        videoBytes: video.webkitVideoDecodedByteCount,
        frames: quality && last.frames! - (previous.frames ?? 0),
        droppedFrames: quality && last.dropped! - (previous.dropped ?? 0),
      });
      report();
    }
    // After a wait browsers load several seconds before they play on, so what is
    // buffered by then no longer shows why playback stopped.
    if (!starved) waitedWith = null;
  };
  const listen = (target: EventTarget, types: string[], listener: () => void) =>
    types.forEach(type => target.addEventListener(type, listener, { signal }));

  const restart = () => {
    last = waitedWith = null;
    waiting = false;
    health.settle();
  };

  listen(video, ['waiting'], () => {
    waiting = true;
    waitedWith ??= secondsBuffered(video);
  });
  listen(video, ['playing'], () => { waiting = false; });
  listen(video, ['play'], restart);
  listen(video, ['seeking'], () => {
    // Stream players jump ahead when a live stream gets too far behind, so a
    // seek out of a wait for data does not clear what led to it.
    if (waiting && waitedWith !== null && waitedWith < 1) last = null;
    else restart();
  });
  listen(document, ['visibilitychange'], restart);
  listen(video, ['ratechange'], () => { restart(); health.forgetSlowness(); report(); });
  listen(video, ['emptied'], () => { restart(); health = new PlaybackHealth({ ...options, started: false }); report(); });
  const timer = setInterval(sample, 1000);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
}
