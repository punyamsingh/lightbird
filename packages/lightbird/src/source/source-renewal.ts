/**
 * Asks the host for a new address when access to a source has expired, and loads it in the place of
 * the old one. Loaded only when a host renews addresses.
 */
import type { MediaRenewalOptions } from './media-kind';
import type { PlaybackErrorDetail } from '../utils/playback-error';

/** New addresses in a row that may fail before the error is shown. */
export const MAX_RENEWALS = 2;
const ANSWER_TIMEOUT_MS = 15_000;
/** A new address that has worked this long was a good one. Loading something is not enough: one segment may still be refused. */
const SETTLED_MS = 30_000;
/** A video with an autoplay attribute starts within this time once it has loaded. */
const AUTOPLAY_MS = 1000;

/** Whether a new address could help. Browsers often hide the status of a refused request. */
export function mayHaveExpired({ code, stage, httpStatus }: PlaybackErrorDetail): boolean {
  if (code === 'authorization' || httpStatus === 410) return true;
  // The video element calls a refused address an unsupported one.
  if (code === 'unsupported') return stage === 'playback';
  return httpStatus === undefined && ['unavailable', 'unreadable', 'cors'].includes(code);
}

/** The host may have an address later on, so the viewer can try again. */
export const canRetry = (error: PlaybackErrorDetail): PlaybackErrorDetail =>
  ({ ...error, retryable: true, recoverable: true });

/** The new address, `null` when the host has none, or `undefined` when it failed or took too long. */
export async function askForSource(
  { mediaId, renewSource }: MediaRenewalOptions,
  url: string,
  error: PlaybackErrorDetail,
  signal?: AbortSignal,
): Promise<string | null | undefined> {
  const request = new AbortController();
  const stop = () => request.abort();
  if (signal?.aborted) return undefined;
  signal?.addEventListener('abort', stop, { once: true });
  const timeout = setTimeout(stop, ANSWER_TIMEOUT_MS);
  try {
    const answer = await Promise.race([
      new Promise<undefined>(resolve => request.signal.addEventListener('abort', () => resolve(undefined), { once: true })),
      Promise.resolve().then(() => renewSource?.({ mediaId, url, error: { ...error }, signal: request.signal })),
    ]);
    return answer === null || (typeof answer === 'string' && answer) ? answer : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', stop);
  }
}

/** Remembers which of the page's subtitle files show. The result brings that back. */
export function holdSubtitleFiles(video: HTMLVideoElement): () => void {
  const files = Array.from(video.querySelectorAll('track'), ({ track }) => ({ track, mode: track?.mode }));
  return () => files.forEach(({ track, mode }) => {
    if (track && track.mode !== mode) track.mode = mode;
  });
}

export interface RenewalTarget {
  /** The address in use. */
  url(): string;
  /** Loads another address in place. Rejects or throws when it cannot. */
  open(url: string): void | Promise<void>;
  report(error: PlaybackErrorDetail): void;
}

/** Owns the one request for a new address that a session can have at a time. */
export class SourceRenewal {
  private readonly events = new AbortController();
  private request: AbortController | null = null;
  private attempts = 0;
  private loadedAt = Infinity;
  private failed = false;
  /** The viewer paused, rather than that the video has yet to start by itself. */
  private paused = false;
  /** Addresses that are being loaded into the element, and how it was before the first of them. */
  private reopening: { turn: number; paused: boolean; defaultRate: number; lentRate: number } | null = null;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly options: MediaRenewalOptions,
    private readonly target: RenewalTarget,
  ) {
    const { signal } = this.events;
    video.addEventListener('loadeddata', () => {
      this.loadedAt = performance.now();
      this.failed = false;
    }, { signal });
    // A load does not fire these, so they come from the viewer, the page or a start by itself.
    video.addEventListener('pause', () => { this.paused = true; }, { signal });
    video.addEventListener('play', () => { this.paused = false; }, { signal });
    // Emptying the element can take several steps, and each sets the default speed.
    video.addEventListener('ratechange', () => {
      if (this.reopening?.lentRate === video.defaultPlaybackRate) video.defaultPlaybackRate = this.reopening.lentRate = video.playbackRate;
    }, { signal });
  }

  /** Takes an error. It is reported unless a new address makes up for it. */
  handle(error: PlaybackErrorDetail): void {
    if (this.request || this.events.signal.aborted) return;
    this.failed = true;
    if (performance.now() - this.loadedAt > SETTLED_MS) this.attempts = 0;
    if (!this.options.renewSource || !mayHaveExpired(error)) this.target.report(error);
    else if (this.attempts >= MAX_RENEWALS) {
      this.attempts = 0;
      this.target.report(canRetry(error));
    } else void this.ask(error);
  }

  private async ask(error: PlaybackErrorDetail): Promise<void> {
    this.attempts++;
    const request = this.request = new AbortController();
    const url = await askForSource(this.options, this.target.url(), error, request.signal);
    // Closed, or the host has set an address itself in the meantime.
    if (this.request !== request) return;
    this.request = null;
    if (url) void this.open(url, error);
    else this.target.report(url === null ? error : canRetry(error));
  }

  private async open(url: string, error?: PlaybackErrorDetail): Promise<void> {
    const { failed } = this;
    this.failed = false;
    try {
      await this.target.open(url);
    } catch (reason) {
      // The address before it is still in place, as it was.
      this.failed = failed;
      const detail = (reason as { detail?: PlaybackErrorDetail } | null)?.detail ?? error;
      if (detail && !this.events.signal.aborted) this.target.report(detail);
    }
  }

  /** An address that the host gives by itself. It replaces one that was asked for. */
  renew(url: string): Promise<void> {
    if (this.events.signal.aborted) return Promise.resolve();
    const idle = !this.request && !this.failed;
    this.cancel();
    // A page that renders again may repeat the address that it just returned.
    return idle && url === this.target.url() ? Promise.resolve() : this.open(url);
  }

  /**
   * Loads another address into the element. Gives back what a load resets: whether it plays, its
   * speed, and which of the page's subtitle files show. `load` can take a moment to empty the element.
   * What the viewer picks in that moment stays, and only the last of several addresses gives it back.
   */
  reopen(load: () => void | Promise<unknown>, position: number): void | Promise<void> {
    const { video } = this;
    const { playbackRate } = video;
    // While another address loads, the element says nothing about the viewer.
    const before = this.reopening ?? { turn: 0, paused: video.paused, defaultRate: video.defaultPlaybackRate, lentRate: 0 };
    const { paused } = before;
    // An address that failed before it played says nothing new.
    if (!this.reopening) this.paused = paused && (this.paused || video.played.length > 0 || performance.now() - this.loadedAt > AUTOPLAY_MS);
    this.reopening = before;
    const turn = ++before.turn;
    // The browser sets this speed when it empties the element.
    video.defaultPlaybackRate = before.lentRate = playbackRate;
    const showFiles = holdSubtitleFiles(video);
    this.loadedAt = Infinity;
    /** Whether this is still the address to load. */
    const finish = () => {
      if (this.reopening !== before || before.turn !== turn) return false;
      this.endReopening();
      return true;
    };
    const restore = () => {
      if (!finish()) return;
      showFiles();
      // Before the metadata is there, this is where the element starts.
      if (position > 0) video.currentTime = position;
      // The viewer may have paused in the meantime. This also keeps an autoplay attribute from starting it.
      if (this.paused) video.pause();
      else if (!paused) void video.play()?.catch(() => {});
    };
    try {
      const loading = load();
      if (loading) return loading.then(restore, (error: unknown) => {
        finish();
        throw error;
      });
    } catch (error) {
      finish();
      throw error;
    }
    restore();
  }

  private endReopening(): void {
    const { video, reopening } = this;
    this.reopening = null;
    // A page that sets a speed for the next source too keeps it.
    if (reopening && video.defaultPlaybackRate === reopening.lentRate) video.defaultPlaybackRate = reopening.defaultRate;
  }

  private cancel(): void {
    const { request } = this;
    this.request = null;
    request?.abort();
  }

  destroy(): void {
    this.events.abort();
    this.endReopening();
    this.cancel();
  }
}
