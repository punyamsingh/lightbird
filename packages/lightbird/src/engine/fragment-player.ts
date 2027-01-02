import type { Fragment } from './protocol';
import type { FragmentSource } from './media-engine';

/** Seconds of media kept ready after the current time. */
const AHEAD = 30;
/** Seconds kept before it, so that a short jump back needs no reading. */
const BEHIND = 10;
/** A jump this far past what has been read waits for the reading to get there. */
const CATCH_UP = 3;
/** Seconds of a new source to have after the current time before it takes over, so that it plays on from there. */
const TAKE_OVER = 0.5;
/** Seconds that the browser may take for the first picture, once it has data, before it is taken not to play this. */
const READY_SECONDS = 15;

type MediaSourceClass = typeof MediaSource;

function mediaSourceClass(): MediaSourceClass | undefined {
  // iPhones only have the managed kind, which can drop data by itself.
  const scope = globalThis as { MediaSource?: MediaSourceClass; ManagedMediaSource?: MediaSourceClass };
  return scope.MediaSource ?? scope.ManagedMediaSource;
}

export function canPlayFragments(type: string): boolean {
  return mediaSourceClass()?.isTypeSupported(type) ?? false;
}

export interface FragmentPlayerOptions {
  /** MIME type with codecs. */
  type: string;
  duration: number | undefined;
  /** Where to start. */
  from?: number;
  ahead?: number;
  behind?: number;
  /** Reading has failed. Without this, or when it returns false, the element reports an error. */
  onError?: (error: unknown) => boolean;
}

/**
 * Plays fragments on a video element through Media Source Extensions. What has been read is one
 * stretch of the media around the current time. A jump out of it starts a new one there.
 */
export class FragmentPlayer {
  readonly url: string;
  private readonly media: MediaSource;
  private buffer: SourceBuffer | undefined;
  private reading: AbortController | undefined;
  /** Settles once the last read has let go of the buffer. */
  private idle: Promise<void> = Promise.resolve();
  /** What the current read has covered. */
  private start: number;
  private end: number;
  private keys: number[] = [];
  private ahead: number;
  private wake: (() => void) | undefined;
  private destroyed = false;
  private readonly remotePlayback: boolean;
  /** What the buffer was told to expect. */
  private type: string;
  /** Ends the wait of `replace`. */
  private replaced: ((done: boolean) => void) | undefined;
  /** Whether the buffer still has media of the source before. */
  private outdated = false;

  constructor(
    private readonly video: HTMLVideoElement,
    private source: FragmentSource,
    private readonly options: FragmentPlayerOptions,
  ) {
    this.type = options.type;
    const Media = mediaSourceClass()!;
    this.media = new Media();
    this.ahead = options.ahead ?? AHEAD;
    this.start = this.end = options.from ?? 0;
    this.url = URL.createObjectURL(this.media);
    this.remotePlayback = video.disableRemotePlayback;
    // Safari only opens a managed source when the video cannot go to another device.
    if (!('MediaSource' in globalThis)) video.disableRemotePlayback = true;
    this.media.addEventListener('sourceopen', this.open, { once: true });
    video.addEventListener('seeking', this.onSeeking);
    for (const type of ['timeupdate', 'waiting', 'stalled']) video.addEventListener(type, this.onProgress);
    video.src = this.url;
    if (options.from) video.currentTime = options.from;
  }

  /** Whether the browser shows a picture. Errors up to then are not for the viewer. */
  async ready(signal: AbortSignal): Promise<boolean> {
    const { video } = this;
    let frame: number | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const done = new AbortController();
    const shown = await new Promise<boolean>((resolve) => {
      const loaded = () => { if (video.videoWidth > 0) resolve(true); };
      if (signal.aborted) return resolve(false);
      signal.addEventListener('abort', () => resolve(false), { signal: done.signal });
      video.addEventListener('loadeddata', loaded, { signal: done.signal });
      video.addEventListener('error', (event) => {
        event.stopImmediatePropagation();
        resolve(false);
      }, { capture: true, signal: done.signal });
      frame = video.requestVideoFrameCallback?.(() => resolve(true));
      let left = READY_SECONDS;
      // A slow server can need any time to send the first of it.
      timer = setInterval(() => { if (this.end > this.start && --left <= 0) resolve(false); }, 1000);
    });
    done.abort();
    clearInterval(timer);
    if (frame !== undefined) video.cancelVideoFrameCallback?.(frame);
    return shown && !signal.aborted;
  }

  /**
   * Goes on with another source of the same picture, such as one with other sound. The element keeps
   * its address, time and picture. The old source plays until enough of the new one has been read.
   *
   * Resolves to whether the new one plays. It does not after a later call, or when the browser
   * cannot change to `type`. Errors are not for the viewer, as the caller can start anew.
   */
  async replace(source: FragmentSource, type: string, signal: AbortSignal): Promise<boolean> {
    this.replaced?.(false);
    const { video, buffer, options } = this;
    if (this.destroyed || video.error || (type !== options.type && buffer && !buffer.changeType)) return false;
    this.source = source;
    options.type = type;
    // Nothing has been read yet.
    if (!buffer) return this.ready(signal);
    const done = new AbortController();
    const plays = await new Promise<boolean>((resolve) => {
      this.replaced = resolve;
      this.outdated = true;
      // The second comes instead when there was no picture to move yet.
      for (const event of ['seeked', 'loadeddata']) {
        video.addEventListener(event, () => { if (!this.outdated) resolve(true); }, { signal: done.signal });
      }
      video.addEventListener('error', (event) => {
        event.stopImmediatePropagation();
        resolve(false);
      }, { capture: true, signal: done.signal });
      this.read(video.currentTime, true);
    });
    done.abort();
    return plays;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.replaced?.(false);
    this.reading?.abort();
    this.wake?.();
    const { video } = this;
    video.removeEventListener('seeking', this.onSeeking);
    for (const type of ['timeupdate', 'waiting', 'stalled']) video.removeEventListener(type, this.onProgress);
    video.disableRemotePlayback = this.remotePlayback;
    URL.revokeObjectURL(this.url);
  }

  private readonly open = (): void => {
    if (this.destroyed) return;
    const { duration, type } = this.options;
    try {
      this.media.duration = duration ?? Infinity;
      this.buffer = this.media.addSourceBuffer(type);
      this.type = type;
    } catch (error) {
      this.fail(error);
      return;
    }
    // The element may have been moved before it had a source to read.
    this.read(this.video.currentTime || this.start);
  };

  private readonly onSeeking = (): void => {
    if (!this.buffer || this.destroyed) return;
    const { currentTime } = this.video;
    if (currentTime < this.start || currentTime > this.end + CATCH_UP) this.read(currentTime);
    else this.onProgress();
  };

  private readonly onProgress = (): void => {
    this.wake?.();
    this.crossGap();
  };

  /** Replaces what is there by the media around `time`, at once or when that has reached the current time. */
  private read(time: number, later = false): void {
    this.reading?.abort();
    this.wake?.();
    const { signal } = this.reading = new AbortController();
    this.start = this.end = time;
    this.keys = [];
    this.idle = this.idle.then(() => this.run(time, signal, later)).catch((error) => {
      if (!signal.aborted && !this.destroyed) this.fail(error);
    });
  }

  private async run(time: number, signal: AbortSignal, later: boolean): Promise<void> {
    if (signal.aborted) return;
    if (!later) await this.clear();
    let first = true;
    const add = async (fragment: Fragment) => {
      if (signal.aborted) return;
      await this.append(fragment, signal);
      if (signal.aborted) return;
      if (first) this.start = Math.min(time, fragment.start);
      first = false;
      this.end = Math.max(this.end, fragment.end);
      this.keys.push(...fragment.keys);
    };
    let held: Fragment[] | undefined = later ? [] : undefined;
    const takeOver = async () => {
      const fragments = held!;
      held = undefined;
      await this.clear();
      for (const fragment of fragments) await add(fragment);
      // Browsers only go on in the middle of a group of frames after a seek. It also drops decoded sound.
      if (!signal.aborted) this.video.currentTime = this.video.currentTime;
    };
    for await (const fragment of this.source.read(time, signal)) {
      if (signal.aborted) return;
      if (held) {
        held.push(fragment);
        if (fragment.end < this.video.currentTime + TAKE_OVER) continue;
        await takeOver();
      } else {
        await add(fragment);
      }
      if (signal.aborted) return;
      this.crossGap();
      while (!signal.aborted && this.end - this.video.currentTime > this.ahead) await this.progress();
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    if (held) await takeOver();
    if (signal.aborted) return;
    this.end = Infinity;
    if (this.media.readyState === 'open') this.media.endOfStream();
  }

  private async clear(): Promise<void> {
    const buffer = this.buffer!;
    // Ends the fragment that the last read may have left unfinished.
    if (this.media.readyState === 'open') buffer.abort();
    if (buffer.buffered.length) await this.change(() => buffer.remove(0, Infinity));
    this.outdated = false;
    const { type } = this.options;
    if (type === this.type || this.destroyed) return;
    buffer.changeType(type);
    this.type = type;
  }

  private async append({ data }: Fragment, signal: AbortSignal): Promise<void> {
    await this.forget(this.options.behind ?? BEHIND);
    for (;;) {
      if (signal.aborted) return;
      try {
        await this.change(() => this.buffer!.appendBuffer(data as BufferSource));
        return;
      } catch (error) {
        if ((error as Error).name !== 'QuotaExceededError') throw error;
      }
      // The browser holds no more. Keep less from now on, and wait until some of it has played.
      const waiting = this.end - this.video.currentTime;
      this.ahead = Math.max(1, Math.min(this.ahead, waiting) * 0.8);
      if (await this.forget(1)) continue;
      if (waiting < 1) throw new Error('The video needs more memory than the browser gives it.');
      await this.progress();
    }
  }

  /** Frees what lies more than `seconds` back. The browser removes whole groups of frames. */
  private async forget(seconds: number): Promise<boolean> {
    const until = this.video.currentTime - seconds;
    const key = this.keys.filter((time) => time <= until).pop();
    if (key === undefined || !(key > this.start)) return false;
    await this.change(() => this.buffer!.remove(0, key));
    this.keys = this.keys.filter((time) => time >= key);
    this.start = key;
    return true;
  }

  /** Skips a moment for which the media has no picture or no sound, where the browser would stop. */
  private crossGap(): void {
    const { video, buffer } = this;
    // Before the first fragment, what is there belongs to another moment.
    if (!buffer || this.destroyed || !(this.end > this.start) || video.readyState > 2 || (video.readyState === 2 && video.paused)) return;
    const { currentTime } = video;
    const { buffered } = buffer;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.end(i) > currentTime + 0.1 && buffered.start(i) <= currentTime) return;
      if (buffered.start(i) > currentTime) {
        if (currentTime >= this.start) video.currentTime = buffered.start(i) + 0.001;
        return;
      }
    }
    // A managed source has dropped it.
    if (this.end !== Infinity && this.end > currentTime + 1 && currentTime >= this.start) this.read(currentTime);
  }

  private progress(): Promise<void> {
    return new Promise((resolve) => { this.wake = resolve; });
  }

  private change(start: () => void): Promise<void> {
    const buffer = this.buffer!;
    return new Promise((resolve, reject) => {
      const done = new AbortController();
      const settle = (act: () => void) => () => {
        done.abort();
        act();
      };
      buffer.addEventListener('updateend', settle(resolve), { signal: done.signal });
      // The source is closed when the element gets another one, and then no event comes.
      this.media.addEventListener('sourceclose', settle(resolve), { signal: done.signal });
      try {
        start();
      } catch (error) {
        settle(() => reject(error))();
      }
    });
  }

  private fail(error: unknown): void {
    if (this.options.onError?.(error) || this.media.readyState !== 'open') return;
    const stage = (error as { detail?: { stage?: string } }).detail?.stage;
    this.media.endOfStream(stage === 'source' ? 'network' : 'decode');
  }
}
