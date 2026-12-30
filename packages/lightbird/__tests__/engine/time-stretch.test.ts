import { PcmBuffer } from '../../src/engine/pcm-buffer';
import { stretch, type Cursor } from '../../src/engine/time-stretch';

const RATE = 48000;
const HOP = 480;
const REACH = 720;

function tone(frequency: number, seconds = 3, channels = 1): PcmBuffer {
  const buffer = new PcmBuffer(RATE, 0);
  const samples = Float32Array.from({ length: seconds * RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * frequency * i) / RATE));
  buffer.append({ time: 0, sampleRate: RATE, channels: Array.from({ length: channels }, () => samples) });
  return buffer;
}

function play(buffer: PcmBuffer, hops: number, target: (frame: number) => number, reach = REACH) {
  let cursor: Cursor = { position: NaN, tail: null };
  const output: number[] = [];
  let splices = 0;
  for (let i = 0; i < hops; i++) {
    const hop = stretch(buffer, cursor, Math.round(target(i * HOP)), HOP, reach)!;
    output.push(...hop.samples[0]);
    expect(Math.abs(hop.from - target(i * HOP))).toBeLessThanOrEqual(reach + 1);
    if (hop.spliced) splices++;
    cursor = hop.next;
  }
  return { output, splices };
}

const crossings = (samples: number[]) => samples.filter((s, i) => i > 0 && samples[i - 1] < 0 && s >= 0).length;
const roughest = (samples: number[]) =>
  samples.reduce((most, s, i) => (i < 2 ? most : Math.max(most, Math.abs(s - 2 * samples[i - 1] + samples[i - 2]))), 0);

describe('stretch', () => {
  test('is an exact copy at normal speed after the first fade-in', () => {
    const buffer = tone(440);
    const { output, splices } = play(buffer, 50, (frame) => 1000 + frame);
    expect(splices).toBe(1);
    expect(output.slice(HOP)).toEqual([...buffer.read(1000 + HOP, 49 * HOP)[0]]);
  });

  test.each([0.5, 0.75, 1.25, 1.5, 2, 4])('keeps the pitch at %sx without clicks', (speed) => {
    const { output } = play(tone(440, 5), 100, (frame) => 1000 + frame * speed);
    expect(crossings(output)).toBeGreaterThanOrEqual(436);
    expect(crossings(output)).toBeLessThanOrEqual(444);
    const smooth = 0.5 * ((2 * Math.PI * 440) / RATE) ** 2;
    expect(roughest(output.slice(HOP))).toBeLessThan(smooth * 1.5);
  });

  test('closes a small gap without a click', () => {
    const { output, splices } = play(tone(440), 50, (frame) => 1000 + frame + (frame > 9600 ? 480 : 0), 240);
    expect(splices).toBe(2);
    expect(roughest(output.slice(HOP))).toBeLessThan(0.5 * ((2 * Math.PI * 440) / RATE) ** 2 * 2);
  });

  test('waits for data, and pads the end of the media with silence', () => {
    const buffer = tone(440, 0.02);
    const start: Cursor = { position: NaN, tail: null };
    expect(stretch(buffer, start, 480, HOP, 240)).toBeNull();
    buffer.complete = true;
    const hop = stretch(buffer, start, 480, HOP, 240)!;
    expect(hop.samples[0]).toHaveLength(HOP);
    expect(Math.max(...hop.next.tail![0])).toBe(0);
  });

  test('crosses between sources with different layouts', () => {
    const wide = stretch(tone(440, 1, 6), { position: NaN, tail: null }, 480, HOP, 240)!;
    const hop = stretch(tone(440, 1, 2), { position: NaN, tail: wide.next.tail }, 960, HOP, 240)!;
    expect(hop.samples).toHaveLength(6);
    expect(hop.next.tail).toHaveLength(2);
  });
});
