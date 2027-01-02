import type { SubtitleSource } from './media-engine';
import type { EmbeddedCue } from './protocol';
import { captionOffset, OFFSET_CHANGE } from '../subtitles/caption-clock';

/** Seconds of cues to have ready before playback gets to them. */
const AHEAD = 60;

/** Fills a text track with the cues around the playback position of a video element. */
export class SubtitleFeed {
  private reading: AbortController | undefined;
  /** What the current read has covered. */
  private from = 0;
  private reached = 0;
  private readonly added = new Map<string, VTTCue>();
  /** The ASS events of each cue. Lines that only differ in style, such as a glow, share one. */
  readonly events = new Map<TextTrackCue, Set<string>>();
  /** Called after `events` has changed. */
  onEvent: (() => void) | undefined;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly track: TextTrack,
    private readonly source: SubtitleSource,
    private readonly onError: (error: unknown) => void,
  ) {}

  start(): void {
    this.stop();
    this.video.addEventListener('seeking', this.onSeeking);
    this.video.addEventListener(OFFSET_CHANGE, this.onSeeking);
    void this.read();
  }

  /** Keeps the cues for the next start. */
  stop(): void {
    this.video.removeEventListener('seeking', this.onSeeking);
    this.video.removeEventListener(OFFSET_CHANGE, this.onSeeking);
    this.reading?.abort();
    this.reading = undefined;
  }

  /** The time in the file of the cues that are due. */
  private get position(): number {
    return Math.max(0, this.video.currentTime - captionOffset(this.video));
  }

  private readonly onSeeking = () => {
    const { position } = this;
    if (position < this.from || position > this.reached) void this.read();
  };

  private async read(): Promise<void> {
    this.reading?.abort();
    const { signal } = this.reading = new AbortController();
    this.from = this.reached = this.position;
    try {
      for await (const cue of this.source.read(this.from, signal)) {
        if (signal.aborted) return;
        // One without text only shows how far the file has been read.
        if (cue.text) this.add(cue);
        this.reached = Math.max(this.reached, cue.startTime);
        // Hardly more is read from the file while no cue is taken.
        await this.untilNear(cue.startTime, signal);
        if (signal.aborted) return;
      }
      this.reached = Infinity;
    } catch (error) {
      if (!signal.aborted) this.onError(error);
    }
  }

  private add({ startTime, endTime, text, event }: EmbeddedCue): void {
    const key = `${startTime} ${endTime} ${text}`;
    let cue = this.added.get(key);
    if (!cue) {
      this.added.set(key, cue = new VTTCue(startTime, endTime, text));
      this.track.addCue(cue);
    }
    if (event !== undefined) {
      this.events.set(cue, (this.events.get(cue) ?? new Set()).add(event));
      this.onEvent?.();
    }
  }

  private untilNear(time: number, signal: AbortSignal): Promise<void> {
    const { video } = this;
    const near = () => signal.aborted || time <= this.position + AHEAD;
    if (near()) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (!near()) return;
        video.removeEventListener('timeupdate', check);
        signal.removeEventListener('abort', check);
        resolve();
      };
      video.addEventListener('timeupdate', check);
      signal.addEventListener('abort', check);
    });
  }
}
