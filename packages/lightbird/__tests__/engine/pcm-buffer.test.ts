import { PcmBuffer } from '../../src/engine/pcm-buffer';

const chunk = (time: number, values: number[], channels = 1) => ({
  time, sampleRate: 1000, channels: Array.from({ length: channels }, (_, c) => Float32Array.from(values, (v) => v + c * 100)),
});
const values = (buffer: PcmBuffer, index: number, frames: number) => buffer.read(index, frames).map((c) => [...c]);

describe('PcmBuffer', () => {
  test('joins chunks whose times are rounded, and keeps their times', () => {
    const buffer = new PcmBuffer(1000, 0.002);
    buffer.append(chunk(0, [0, 1, 2, 3]));
    buffer.append(chunk(0.006, [4, 5, 6, 7]));
    expect(values(buffer, 0, 8)).toEqual([[0, 1, 2, 3, 4, 5, 6, 7]]);
    expect(buffer.indexOf(0.006)).toBe(4);
    expect(buffer.timeOf(5)).toBeCloseTo(0.007);
    expect([buffer.start, buffer.end]).toEqual([0, 8]);
  });

  test('reads real gaps, and what lies before the first chunk, as silence', () => {
    const buffer = new PcmBuffer(1000, 1);
    buffer.append(chunk(1.002, [1, 2]));
    buffer.append(chunk(1.104, [3, 4]));
    expect(buffer.start).toBe(1000);
    expect(values(buffer, 1000, 5)).toEqual([[0, 0, 1, 2, 0]]);
    expect(values(buffer, 1103, 3)).toEqual([[0, 3, 4]]);
  });

  test('drops what a chunk repeats', () => {
    const buffer = new PcmBuffer(1000, 0);
    buffer.append(chunk(0, Array.from({ length: 100 }, (_, i) => i)));
    buffer.append(chunk(0.02, Array.from({ length: 100 }, (_, i) => i + 20)));
    buffer.append(chunk(0, [9, 9]));
    expect(buffer.end).toBe(120);
    expect(values(buffer, 98, 4)).toEqual([[98, 99, 100, 101]]);
  });

  test('up-mixes smaller layouts when the channel count changes', () => {
    const buffer = new PcmBuffer(1000, 0);
    buffer.append(chunk(0, [1], 1));
    buffer.append(chunk(0.001, [2], 2));
    buffer.append(chunk(0.002, [3], 6));
    expect(values(buffer, 0, 3)).toEqual([[0, 2, 3], [0, 102, 103], [1, 0, 203], [0, 0, 303], [0, 0, 403], [0, 0, 503]]);
  });

  test('trims, and knows what it can answer', () => {
    const buffer = new PcmBuffer(1000, 0);
    buffer.append(chunk(0, [0, 1]));
    buffer.append(chunk(0.002, [2, 3]));
    buffer.trim(2);
    expect(buffer.start).toBe(2);
    expect(values(buffer, 0, 4)).toEqual([[0, 0, 2, 3]]);
    expect([buffer.has(4), buffer.has(5)]).toEqual([true, false]);
    buffer.trim(100);
    buffer.append(chunk(0.004, [4]));
    expect(values(buffer, 4, 1)).toEqual([[4]]);
    buffer.complete = true;
    expect(buffer.has(500)).toBe(true);
  });
});
