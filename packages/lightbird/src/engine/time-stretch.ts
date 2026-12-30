import { mixInto, type PcmBuffer } from './pcm-buffer';

/** Compares every fourth sample first. The best match is then refined at full resolution. */
const COARSE = 4;

/** Where the output stands: everything needed to carry on without an audible seam. */
export interface Cursor {
  /** Index in the buffer that would continue the output unchanged. NaN when there is none. */
  position: number;
  /** One hop of samples from there, or `null` to come in from silence. */
  tail: Float32Array[] | null;
}

export interface Hop {
  samples: Float32Array[];
  /** Index of the first sample used. */
  from: number;
  /** The output does not simply continue the hop before it. */
  spliced: boolean;
  next: Cursor;
}

function mono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const sum = new Float32Array(channels[0].length);
  for (const samples of channels) for (let i = 0; i < sum.length; i++) sum[i] += samples[i];
  return sum;
}

function every(samples: Float32Array, step: number): Float32Array {
  const result = new Float32Array(Math.floor(samples.length / step));
  for (let i = 0; i < result.length; i++) {
    for (let j = 0; j < step; j++) result[i] += samples[i * step + j];
  }
  return result;
}

/** The offset in [first, last] where `area` looks most like `tail`, `start` if none is better. */
function bestOffset(area: Float32Array, tail: Float32Array, first: number, last: number, start: number): number {
  let best = start;
  let bestScore = -Infinity;
  const score = (offset: number) => {
    let dot = 0;
    let energy = 1e-9;
    for (let i = 0; i < tail.length; i++) {
      const sample = area[offset + i];
      dot += sample * tail[i];
      energy += sample * sample;
    }
    return dot / Math.sqrt(energy);
  };
  if (start >= first && start <= last) bestScore = score(start) + 1e-9;
  for (let offset = first; offset <= last; offset++) {
    const value = score(offset);
    if (value > bestScore) {
      best = offset;
      bestScore = value;
    }
  }
  return best;
}

/**
 * Makes the next `hop` samples of output, for media around `target`. Returns `null` until the
 * buffer holds enough.
 *
 * This is WSOLA, the method Chromium uses for `playbackRate`: the output continues the input
 * unchanged for as long as that stays within `reach` samples of the target. Then it crossfades, over
 * one hop, to the place near the target that looks most like what would have come next. That
 * changes the speed without the pitch, and at normal speed it is an exact copy until the clock
 * asks for a correction.
 */
export function stretch(buffer: PcmBuffer, cursor: Cursor, target: number, hop: number, reach: number): Hop | null {
  const { position, tail } = cursor;
  const spliced = !(tail && Math.abs(target - position) <= reach);
  if (!buffer.has((spliced ? target + reach : position) + 2 * hop)) return null;

  let from = spliced ? target : position;
  if (spliced && tail) {
    const area = mono(buffer.read(target - reach, 2 * reach + hop));
    const wanted = mono(tail);
    const middle = Math.floor(reach / COARSE);
    const coarse = COARSE * bestOffset(
      every(area, COARSE), every(wanted, COARSE), 0, Math.floor((2 * reach) / COARSE), middle,
    );
    from += bestOffset(
      area, wanted, Math.max(0, coarse - COARSE), Math.min(2 * reach, coarse + COARSE), coarse,
    ) - reach;
  }

  const input = buffer.read(from, 2 * hop);
  let samples = input.map((channel) => channel.slice(0, hop));
  if (spliced) {
    // After a change of source the two sides can have different layouts.
    const silence = () =>
      Array.from({ length: Math.max(input.length, tail?.length ?? 1) }, () => new Float32Array(hop));
    const before = silence();
    const after = silence();
    if (tail) mixInto(before, tail);
    mixInto(after, samples);
    after.forEach((channel, c) => {
      for (let i = 0; i < hop; i++) {
        const fade = 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / hop);
        channel[i] = before[c][i] + (channel[i] - before[c][i]) * fade;
      }
    });
    samples = after;
  }
  return {
    samples,
    from,
    spliced,
    next: { position: from + hop, tail: input.map((channel) => channel.slice(hop)) },
  };
}
