import type { PcmChunk, PcmSource } from './pcm';
import { PcmBuffer } from './pcm-buffer';

/** Decode through this much missed audio before it is better to start again further on. */
const CATCH_UP = 10;

const LAYOUTS = [1, 2, 4, 6];

function check({ sampleRate, channels }: PcmChunk): void {
  if (!LAYOUTS.includes(channels.length)) {
    throw new Error(`Cannot play audio with ${channels.length} channels.`);
  }
  if (!(sampleRate > 0)) throw new Error(`Cannot play audio at ${sampleRate} Hz.`);
}

/** Reads one PcmSource into a bounded buffer. */
export class PcmFeed {
  /** Set by the first chunk after a seek. */
  buffer: PcmBuffer | null = null;
  /** The last read ended with an error. What was decoded before it still plays. */
  failed = false;
  private from = NaN;
  private limit = 0;
  private reading: AbortController | null = null;
  private room: (() => void) | null = null;
  private reported = false;

  constructor(
    private readonly source: PcmSource,
    private readonly onChange: () => void,
    private readonly onError: ((error: unknown) => void) | undefined,
  ) {}

  /** Moves to `time`, keeping what is already decoded where possible. */
  seek(time: number): void {
    const { buffer } = this;
    if (buffer && !this.failed) {
      const index = buffer.indexOf(time);
      if (index >= buffer.start && (buffer.complete || index < buffer.end)) return;
    }
    // The browser can settle on a slightly different time than the one that was asked for.
    if (!buffer && this.reading && Math.abs(time - this.from) < 0.1) return;
    this.halt();
    this.buffer = null;
    this.failed = false;
    this.from = time;
    this.limit = Math.max(this.limit, time);
    this.reading = new AbortController();
    void this.run(time, this.reading.signal);
  }

  /** Frees what lies before `keep` and lets decoding go on up to `limit`, in media time. */
  advance(keep: number, limit: number): void {
    const { buffer } = this;
    this.limit = limit;
    if (buffer) {
      if (this.reading && !buffer.complete && keep > buffer.endTime + CATCH_UP) {
        this.seek(keep);
        return;
      }
      buffer.trim(buffer.indexOf(keep));
    }
    this.room?.();
  }

  /** Stops decoding. What is in the buffer stays. */
  halt(): void {
    this.reading?.abort();
    this.reading = null;
    this.room?.();
  }

  /** Gives up on the source, or on what is left of it. Reported once. */
  fail(error: unknown): void {
    this.halt();
    this.failed = true;
    if (this.buffer) this.buffer.complete = true;
    if (this.reported) return;
    this.reported = true;
    this.onError?.(error);
  }

  private async run(from: number, signal: AbortSignal): Promise<void> {
    try {
      let buffer: PcmBuffer | null = null;
      for await (const chunk of this.source.read(from, signal)) {
        if (signal.aborted) return;
        if (!chunk.channels[0]?.length) continue;
        check(chunk);
        if (!buffer) this.buffer = buffer = new PcmBuffer(chunk.sampleRate, from);
        if (chunk.sampleRate !== buffer.sampleRate) throw new Error('The sample rate changed during playback.');
        buffer.append(chunk);
        this.onChange();
        while (!signal.aborted && buffer.endTime >= this.limit) {
          await new Promise<void>((resolve) => {
            this.room = () => {
              this.room = null;
              resolve();
            };
          });
        }
        if (signal.aborted) return;
      }
      if (signal.aborted || !buffer) return;
      buffer.complete = true;
      this.onChange();
    } catch (error) {
      if (signal.aborted) return;
      this.fail(error);
      this.onChange();
    }
  }
}
