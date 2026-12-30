import type { PcmChunk } from './pcm';

/** A chunk that starts within this many seconds of the end of the last one continues it. */
const JOIN = 0.05;

/** Where the channels of a smaller layout go in a larger one, as Web Audio up-mixes "speakers". */
const UPMIX: Record<number, Record<number, number[][]>> = {
  1: { 2: [[0, 1]], 4: [[0, 1]], 6: [[2]] },
  2: { 4: [[0], [1]], 6: [[0], [1]] },
  4: { 6: [[0], [1], [4], [5]] },
};

/** Copies `from` into `to`, which can have more channels. */
export function mixInto(to: Float32Array[], from: Float32Array[], offset = 0): void {
  const map = UPMIX[from.length]?.[to.length];
  from.forEach((samples, i) => {
    for (const channel of map ? map[i] : [i]) to[channel].set(samples, offset);
  });
}

interface Placed {
  start: number;
  time: number;
  channels: Float32Array[];
}

/**
 * Decoded audio of one uninterrupted read, addressed by sample index.
 *
 * Containers round timestamps (Matroska to a millisecond), so chunks that nearly touch are joined
 * without a gap and each keeps its own time for the conversion between index and media time.
 * A real gap reads as silence.
 */
export class PcmBuffer {
  /** Index of the first sample held, and of the one after the last. */
  start: number;
  end: number;
  /** Media time of `end`. */
  endTime: number;
  /** The most channels seen so far. `read` returns this many. */
  channelCount = 1;
  /** The media has no audio after `end`. */
  complete = false;
  private chunks: Placed[] = [];
  private placed = false;

  constructor(readonly sampleRate: number, from: number) {
    this.start = this.end = Math.round(from * sampleRate);
    this.endTime = from;
  }

  append(chunk: PcmChunk): void {
    let { time, channels } = chunk;
    const gap = time - this.endTime;
    let start = this.end;
    if (!this.placed || Math.abs(gap) > JOIN) start += Math.round(gap * this.sampleRate);
    if (!this.placed) this.start = Math.min(this.start, start);
    const overlap = this.placed ? Math.max(0, this.end - start) : 0;
    this.placed = true;
    if (overlap >= channels[0].length) return;
    if (overlap > 0) {
      start += overlap;
      time += overlap / this.sampleRate;
      channels = channels.map((samples) => samples.subarray(overlap));
    }
    this.chunks.push({ start, time, channels });
    this.end = start + channels[0].length;
    this.endTime = time + channels[0].length / this.sampleRate;
    this.channelCount = Math.max(this.channelCount, channels.length);
  }

  indexOf(time: number): number {
    let base: { start: number; time: number } | undefined = this.chunks[0];
    for (const chunk of this.chunks) {
      if (chunk.time > time) break;
      base = chunk;
    }
    base ??= { start: this.end, time: this.endTime };
    return Math.round(base.start + (time - base.time) * this.sampleRate);
  }

  timeOf(index: number): number {
    let base: { start: number; time: number } | undefined = this.chunks[0];
    for (const chunk of this.chunks) {
      if (chunk.start > index) break;
      base = chunk;
    }
    base ??= { start: this.end, time: this.endTime };
    return base.time + (index - base.start) / this.sampleRate;
  }

  /** Whether a read up to `index` gives everything the media has there. */
  has(index: number): boolean {
    return this.complete || index <= this.end;
  }

  read(index: number, frames: number): Float32Array[] {
    const result = Array.from({ length: this.channelCount }, () => new Float32Array(frames));
    for (const { start, channels } of this.chunks) {
      const from = Math.max(index, start);
      const to = Math.min(index + frames, start + channels[0].length);
      if (from < to) {
        mixInto(result, channels.map((samples) => samples.subarray(from - start, to - start)), from - index);
      }
    }
    return result;
  }

  /** Forgets what lies before `index`. */
  trim(index: number): void {
    let count = 0;
    while (count < this.chunks.length && this.chunks[count].start + this.chunks[count].channels[0].length <= index) count++;
    if (count > 0) this.chunks.splice(0, count);
    this.start = Math.max(this.start, Math.min(index, this.end));
  }
}
