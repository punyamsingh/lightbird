import type { Packet } from '../../src/engine/demuxer';
import { DisplayOrder } from '../../src/engine/display-order';
import { mp4Codec, toMp4 } from '../../src/engine/mp4-codec';
import { aacHeader, h264Header, withLengths } from '../../src/engine/packet-form';
import { videoCodecError } from '../../src/engine/undecodable';

const SPS = [0x67, 0x64, 0, 0x1f, 0xac, 0, 0, 3, 1];
const PPS = [0x68, 0xeb, 0xe3];
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat());

describe('H.264 with start codes', () => {
  const setup = bytes([0, 0, 0, 1], SPS, [0, 0, 1], PPS);

  it('gets the header that MP4 needs', () => {
    expect(Array.from(h264Header(setup)!)).toEqual([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 9, ...SPS, 1, 0, 3, ...PPS]);
    const codec = mp4Codec({ codec: 'h264', width: 320, height: 180 }, setup)!;
    expect([codec.name, codec.form]).toEqual(['avc1.64001f', 'start codes']);
  });

  it.each([
    ['nothing', []],
    ['no picture parameters', [0, 0, 0, 1, ...SPS]],
    ['no stream parameters', [0, 0, 0, 1, ...PPS]],
    ['a cut header', [0, 0, 1, 0x67, 1, 0, 0, 1, ...PPS]],
  ])('has no header with %s', (_what, data) => expect(h264Header(Uint8Array.from(data))).toBeUndefined());

  it('gets lengths, without the zeros that fill up a packet', () => {
    const packet = bytes([0, 0, 0, 1, 9, 0xf0], [0, 0, 1, 0x65, 1, 0, 0, 3, 0, 5], [0, 0, 0, 0, 1, 0x41, 7, 0, 0, 0]);
    expect(Array.from(withLengths(packet))).toEqual([0, 0, 0, 2, 9, 0xf0, 0, 0, 0, 7, 0x65, 1, 0, 0, 3, 0, 5, 0, 0, 0, 2, 0x41, 7]);
    expect(withLengths(new Uint8Array(0))).toHaveLength(0);
    expect(withLengths(bytes([1, 2, 3, 4]))).toHaveLength(0);
  });

  it('is left alone where the packets have lengths already', () => {
    const codec = mp4Codec({ codec: 'h264' }, Uint8Array.from([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 0]))!;
    expect(codec.form).toBeUndefined();
    expect(Array.from(toMp4(codec, bytes([0, 0, 1, 9])))).toEqual([0, 0, 1, 9]);
  });
});

describe('AAC from a transport stream', () => {
  const stream = { codec: 'aac', profileName: 'LC', channels: 2, sampleRate: 48000 };
  const none = new Uint8Array(0);

  it('gets a header of its own, and loses that of each packet', () => {
    expect(Array.from(aacHeader(48000, 2)!)).toEqual([0x11, 0x90]);
    expect(Array.from(aacHeader(44100, 8)!)).toEqual([0x12, 0x38]);
    const codec = mp4Codec(stream, none)!;
    expect([codec.name, codec.form]).toEqual(['mp4a.40.2', 'headers']);
    const body = [1, 2, 3, 4];
    expect(Array.from(toMp4(codec, bytes([0xff, 0xf1, 0x4c, 0x80, 1, 0x7f, 0xfc], body)))).toEqual(body);
    expect(Array.from(toMp4(codec, bytes([0xff, 0xf0, 0x4c, 0x80, 1, 0x7f, 0xfc, 9, 9], body)))).toEqual(body);
    expect(Array.from(toMp4(codec, bytes(body)))).toEqual(body);
  });

  it.each([
    ['of a kind whose real rate is not stated', { profileName: 'HE-AAC' }],
    ['with an unusual rate', { sampleRate: 47000 }],
    ['with seven channels, which have no number', { channels: 7 }],
    ['without channels', { channels: 0 }],
  ])('is left to the engine %s', (_what, change) => expect(mp4Codec({ ...stream, ...change }, none)).toBeUndefined());
});

describe('the order of frames that are only counted', () => {
  /** Each frame is its place in the group, and `K` before it starts one. In decoding order. */
  const show = (frames: string, size = 1) => {
    const order = new DisplayOrder();
    const packets = frames.split(' ').map((frame, i) => ({
      stream: 0, time: NaN, decodeTime: i, duration: 1, key: frame.startsWith('K'), order: Number(frame.replace('K', '')),
      data: 0, size, memory: Uint8Array.of(i),
    }) as Packet);
    return [...packets.flatMap((packet) => order.add(packet)), ...order.end()];
  };

  it('gives each frame the time at which it is shown, and keeps the decoding order', () => {
    const shown = show('K0 8 4 2 6 K0 6 2 4');
    expect(shown.map(({ decodeTime }) => decodeTime)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(shown.map(({ time }) => time)).toEqual([0, 4, 2, 1, 3, 5, 8, 6, 7]);
    expect(shown.map(({ memory }) => memory[0])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('goes on at a key frame that does not start the numbers again', () => {
    expect(show('K0 4 2 K10 6 8').map(({ time }) => time)).toEqual([0, 2, 1, 5, 3, 4]);
  });

  it('copes with groups of one frame, and leaves out empty packets', () => {
    expect(show('K0 K0 K0').map(({ time }) => time)).toEqual([0, 1, 2]);
    expect(show('K0 2', 0)).toEqual([]);
  });

  it('needs no more than a few frames in advance', () => {
    const order = new DisplayOrder();
    const waits = Array.from({ length: 100 }, (_, i) => order.add({
      stream: 0, time: NaN, decodeTime: i, duration: 1, key: !i, order: i * 2, data: 0, size: 1, memory: new Uint8Array(1),
    }).length);
    expect(waits.indexOf(1)).toBe(16);
    expect(waits.slice(16).every((count) => count === 1)).toBe(true);
  });
});

it('names a codec that nothing here can play', () => {
  const error = videoCodecError('wmv3');
  expect(error.message).toBe('This video is encoded as Windows Media Video 9, which cannot be played here. Try a version encoded as H.264 MP4.');
  expect(error.detail).toMatchObject({ code: 'video_codec', message: error.message, retryable: false });
  expect(videoCodecError('hevc').message).toMatch(/^This video could not be displayed/);
});
