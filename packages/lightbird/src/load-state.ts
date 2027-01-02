/**
 * What a player shows while a video opens or waits for data. Both players of LightBird use it, and a
 * player of your own can too: tell the tracker what you load, and draw what `state` says.
 * @see docs/public-api.md
 */
import type { PlaybackErrorDetail } from './utils/playback-error';

/**
 * - `idle`: nothing is open.
 * - `opening`: from the start of a load to the first picture.
 * - `processing`: the file is being converted, as part of opening it.
 * - `ready`: it plays, or can play.
 * - `seeking`: the picture at the new position is not there yet.
 * - `buffering`: playback has run dry.
 * - `switching`: another audio track is being prepared.
 * - `failed`: see `error`.
 * @experimental
 */
export type LoadStage = 'idle' | 'opening' | 'processing' | 'ready' | 'seeking' | 'buffering' | 'switching' | 'failed';

/** @experimental */
export interface LoadState {
  /** What happens now, without any delay. */
  readonly stage: LoadStage;
  /** How much of the work is done, above 0 and below 1. `null` when that is not known. */
  readonly progress: number | null;
  /** Whether to show it. A wait shows once it has outlasted the delay, a failure at once. */
  readonly visible: boolean;
  readonly error: PlaybackErrorDetail | null;
}

/** Milliseconds that a wait takes before it shows, unless the player sets another delay. @experimental */
export const DEFAULT_LOADING_DELAY = 500;

/** The words for each stage that a viewer waits in. @experimental */
export const LOAD_STAGE_TEXT: Partial<Record<LoadStage, string>> = {
  opening: 'Loading video...',
  processing: 'Processing video...',
  seeking: 'Seeking...',
  buffering: 'Buffering...',
  switching: 'Switching audio track...',
};

const EVENTS = ['loadstart', 'emptied', 'suspend', 'loadeddata', 'canplay', 'play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'timeupdate', 'ended'];
/** The longest time that setTimeout takes. It fires at once for a longer one. */
const MAX_TIMEOUT = 2 ** 31 - 1;
const NETWORK_IDLE = 1;
const HAVE_CURRENT_DATA = 2;
const HAVE_FUTURE_DATA = 3;

/**
 * Follows one video element. The player reports what the element cannot know: that a source is being
 * prepared, how far a conversion is, and that it failed. The rest is read from the element.
 * @experimental
 */
export class LoadStateTracker {
  /** Milliseconds before a wait shows. 0 shows it at once, `Infinity` never. Counts from the next wait. */
  delay = DEFAULT_LOADING_DELAY;
  private current: LoadState = { stage: 'idle', progress: null, visible: false, error: null };
  private video: HTMLVideoElement | null = null;
  private stopObserving: (() => void) | null = null;
  private isOpen = false;
  /** What the player does itself. Until it is done, the element may still hold the source before. */
  private work: 'opening' | 'switching' | null = null;
  private isProcessing = false;
  private progress: number | null = null;
  private error: PlaybackErrorDetail | null = null;
  private hasPicture = false;
  /** The browser has stopped loading until playback starts, as it does on phones. */
  private suspended = false;
  private outlasted = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<(state: LoadState) => void>();

  get state(): LoadState {
    return this.current;
  }

  /** Calls back with each new state. Returns a function that stops it. */
  subscribe(listener: (state: LoadState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Follows a video element instead of the one before. Returns a function that stops it. */
  observe(video: HTMLVideoElement): () => void {
    this.stopObserving?.();
    this.video = video;
    const update = ({ type }: Event) => {
      if (type === 'suspend') this.suspended = video.networkState === NETWORK_IDLE;
      if (type === 'loadstart' || type === 'play' || type === 'seeking' || type === 'emptied') this.suspended = false;
      // A video that failed was loaded again and has a picture, maybe after its error was dismissed.
      if (type === 'loadeddata' && (this.error || !this.isOpen) && video.readyState >= HAVE_CURRENT_DATA) {
        this.error = this.work = null;
        // With its picture there, a further wait is no longer part of opening it.
        this.isOpen = this.hasPicture = true;
      }
      // While the viewer drags along the timeline, each new position gets its own delay.
      this.update(type === 'seeking' && this.current.stage === 'seeking');
    };
    for (const type of EVENTS) video.addEventListener(type, update);
    const stop = () => {
      for (const type of EVENTS) video.removeEventListener(type, update);
      if (this.stopObserving === stop) this.video = this.stopObserving = null;
    };
    this.stopObserving = stop;
    return stop;
  }

  /**
   * A source is being opened, or `'switching'`: another audio track of the one that is open is being
   * prepared. Call `attached()` once the video element has it.
   */
  start(work: 'opening' | 'switching' = 'opening'): void {
    this.work = work;
    this.isOpen = true;
    this.isProcessing = false;
    this.progress = this.error = null;
    if (work === 'opening') this.hasPicture = this.suspended = false;
    this.update(true);
  }

  /** The player has done its part. From here on the video element tells how far it is. */
  attached(): void {
    this.work = this.progress = null;
    this.update();
  }

  /** How much of a conversion is done. Only a value between 0 and 1 counts as known. */
  setProgress(progress: number): void {
    if (!this.work) return;
    this.progress = progress > 0 && progress < 1 ? progress : null;
    if (this.progress) this.isProcessing = true;
    this.update();
  }

  /** Opening or playing it failed. Shows at once, until something else is opened or the video loads after all. */
  fail(error: PlaybackErrorDetail): void {
    this.error = error;
    this.work = this.progress = null;
    this.update();
  }

  /** Nothing is open any more, or the viewer has dismissed the error. */
  reset(): void {
    this.isOpen = false;
    this.work = this.progress = this.error = null;
    this.update();
  }

  private findStage(): LoadStage {
    if (this.error) return 'failed';
    if (!this.isOpen) return 'idle';
    if (this.work === 'switching') return 'switching';
    if (this.work) return this.isProcessing ? 'processing' : 'opening';
    const { video } = this;
    if (!video) return 'ready';
    const hasFrame = video.readyState >= HAVE_CURRENT_DATA;
    // Paused, one picture is enough, unless the video is about to start by itself.
    const isEnough = video.paused && (this.suspended || (hasFrame && (this.hasPicture || !video.autoplay)));
    // A player may go somewhere else before it shows anything, such as to where the viewer left off.
    const isMoving = !this.hasPicture && video.seeking && !this.suspended;
    if (!isMoving && (video.ended || video.readyState >= HAVE_FUTURE_DATA || isEnough)) {
      this.hasPicture ||= hasFrame;
      return 'ready';
    }
    if (!this.hasPicture) return 'opening';
    // hls.js gets a stuck video going with small seeks. They are part of the same wait.
    return video.seeking && this.current.stage !== 'buffering' ? 'seeking' : 'buffering';
  }

  private update(restart = false): void {
    const stage = this.findStage();
    const isWaiting = stage !== 'idle' && stage !== 'ready' && stage !== 'failed';
    if (!isWaiting) this.outlasted = false;
    if (!isWaiting || restart) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (isWaiting && !this.outlasted && !this.timer) {
      if (this.delay <= 0) this.outlasted = true;
      else if (this.delay <= MAX_TIMEOUT) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.outlasted = true;
          this.update();
        }, this.delay);
      }
    }
    const { progress, error, current } = this;
    const visible = this.outlasted || stage === 'failed';
    if (stage === current.stage && progress === current.progress && visible === current.visible && error === current.error) return;
    this.current = { stage, progress, visible, error };
    this.listeners.forEach(listener => listener(this.current));
  }
}
