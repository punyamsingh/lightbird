import type { Demuxer, Packet } from '../../src/engine/demuxer';
import { parseMediaInfo } from '../../src/engine/media-info';
import type { Fragment } from '../../src/engine/protocol';
import { RawH264, type RawPicture } from '../../src/engine/raw-h264';
import { readPictures } from '../../src/engine/read-pictures';

/** Reads the parts of H.264 (ITU-T H.264, 7.3) that uncompressed pictures need. */
class Reader {
  private at = 0;
  private readonly bytes: number[] = [];

  constructor(unit: Uint8Array) {
    unit.forEach((byte, i) => {
      const marked = i >= 2 && !unit[i - 1] && !unit[i - 2];
      if (marked && byte < 3) throw new Error(`A marker inside the unit, at ${i}`);
      if (!(marked && byte === 3)) this.bytes.push(byte);
    });
  }

  u(length: number): number {
    let value = 0;
    for (let i = 0; i < length; i++, this.at++) value = value * 2 + ((this.bytes[this.at >> 3] >> (7 - (this.at & 7))) & 1);
    return value;
  }

  ue(): number {
    let zeros = 0;
    while (!this.u(1)) zeros++;
    return 2 ** zeros - 1 + this.u(zeros);
  }

  align(): void {
    while (this.at & 7) expect(this.u(1)).toBe(0);
  }

  /** What is left is the one that ends a unit, and zeros. */
  end(): void {
    expect(this.u(1)).toBe(1);
    this.align();
    expect(this.at >> 3).toBe(this.bytes.length);
  }
}

function readSettings(setup: Uint8Array) {
  expect([setup[0], setup[4], setup[5]]).toEqual([1, 0xff, 0xe1]);
  const length = setup[6] * 256 + setup[7];
  const r = new Reader(setup.subarray(8, 8 + length));
  expect([r.u(8), r.u(8), r.u(8), r.u(8)]).toEqual([0x67, ...setup.subarray(1, 4)]);
  const numbers = { id: r.ue(), frameNumberBits: r.ue() + 4, orderType: r.ue(), references: r.ue(), gaps: r.u(1) };
  const width = (r.ue() + 1) * 16;
  const height = (r.ue() + 1) * 16;
  const flags = { framesOnly: r.u(1), direct: r.u(1), cropped: r.u(1) };
  const [left, right, top, bottom] = [r.ue(), r.ue(), r.ue(), r.ue()].map((value) => value * 2);
  const display = { present: r.u(1), none: r.u(8), limits: r.u(1), motion: r.u(1) };
  const limits = [r.ue(), r.ue(), r.ue(), r.ue(), r.ue(), r.ue()];
  r.end();
  const picture = new Reader(setup.subarray(8 + length + 3));
  expect(setup[8 + length]).toBe(1);
  expect(picture.u(8)).toBe(0x68);
  const parameters = [picture.ue(), picture.ue(), picture.u(1), picture.u(1), picture.ue(), picture.ue(), picture.ue(), picture.u(1),
    picture.u(2), picture.ue(), picture.ue(), picture.ue(), picture.u(1), picture.u(1), picture.u(1)];
  picture.end();
  return { ...numbers, ...flags, display, limits, parameters, coded: [width, height], shown: [width - left - right, height - top - bottom] };
}

function readPicture(sample: Uint8Array, columns: number, rows: number) {
  expect(new DataView(sample.buffer, sample.byteOffset).getUint32(0)).toBe(sample.length - 4);
  const r = new Reader(sample.subarray(4));
  expect(r.u(8)).toBe(0x65);
  const header = { block: r.ue(), type: r.ue(), parameters: r.ue(), frame: r.u(4), id: r.ue(), marking: r.u(2), quality: r.ue(), filter: r.ue() };
  const planes = [new Uint8Array(columns * rows * 256), new Uint8Array(columns * rows * 64), new Uint8Array(columns * rows * 64)];
  for (let block = 0; block < columns * rows; block++) {
    expect(r.ue()).toBe(25);
    r.align();
    planes.forEach((plane, i) => {
      const side = i ? 8 : 16;
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        plane[((Math.floor(block / columns) * side + y) * columns + block % columns) * side + x] = r.u(8);
      }
    });
  }
  r.end();
  return { header, planes };
}

describe('pictures as H.264', () => {
  const columns = 3;
  const rows = 2;
  const width = 46;
  const height = 30;
  const stride = 64;
  const picture: RawPicture = {
    width, height, strides: [stride, stride, stride],
    // With zeros, which could look like a marker.
    planes: [height, height / 2, height / 2].map((lines, plane) =>
      Uint8Array.from({ length: lines * stride }, (_, i) => (i % 7 < 4 ? 0 : (i * 31 + plane * 50) % 256))),
  };
  const raw = new RawH264(width, height);

  it('describe their size and order', () => {
    expect(raw.name).toBe('avc1.42c01e');
    expect(readSettings(raw.setup)).toMatchObject({
      id: 0, frameNumberBits: 4, orderType: 2, references: 1, gaps: 0, framesOnly: 1, direct: 1, cropped: 1,
      coded: [48, 32], shown: [width, height],
      display: { present: 1, none: 0, limits: 1, motion: 0 }, limits: [0, 0, 16, 16, 0, 1],
      parameters: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0],
    });
  });

  it('keep every sample, and repeat the last ones beyond the edge', () => {
    const sample = raw.write(picture);
    expect(sample).toHaveLength(raw.size);
    const { header, planes } = readPicture(sample, columns, rows);
    expect(header).toMatchObject({ block: 0, type: 7, parameters: 0, frame: 0, marking: 0, quality: 0, filter: 1 });
    planes.forEach((plane, i) => {
      const [w, h, across] = i ? [width / 2, height / 2, columns * 8] : [width, height, columns * 16];
      const expected = plane.map((_, at) =>
        picture.planes[i][Math.min(Math.floor(at / across), h - 1) * stride + Math.min(at % across, w - 1)] || 1);
      expect(plane).toEqual(expected);
    });
    expect(readPicture(raw.write(picture), columns, rows).header.id).not.toBe(header.id);
  });

  it.each([[720, 576, '1e'], [1280, 720, '1f'], [1920, 1080, '28'], [3840, 2160, '33'], [1921, 1081, '32']])(
    'name a level for %s by %s', (w, h, level) => expect(new RawH264(w, h).name).toBe(`avc1.42c0${level}`));

  it('refuse another size', () => {
    expect(() => raw.write({ ...picture, width: 48 })).toThrow(RangeError);
  });
});

const stream = {
  index: 0, type: 'video', codec: 'mpeg4', width: 32, height: 16, frameRate: 25, decodable: true, default: true, forced: false,
  attachedPicture: false, pixelShape: [16, 11], extradata: 0, extradataSize: 0,
};
const describeStream = (more = {}, format = 'matroska,webm') =>
  parseMediaInfo(JSON.stringify({ format, streams: [{ ...stream, ...more }], chapters: [] }), new Uint8Array());

describe('a stream that no browser decodes', () => {
  it('is described in the form that the browser gets', () => {
    const [info] = describeStream().streams;
    expect(info).toMatchObject({ decoded: { name: 'avc1.42c01e', bytesPerSecond: new RawH264(32, 16).size * 25 } });
    expect(info.mp4).toBeUndefined();
    const entry = Buffer.from((info as { decoded: { entry: Uint8Array } }).decoded.entry);
    expect(entry.readUInt32BE(entry.indexOf('pasp') + 4)).toBe(16);
    expect(entry.readUInt32BE(entry.indexOf('pasp') + 8)).toBe(11);
  });

  it('is described the same when an add-on decodes it', () => {
    const describe = (codec: string) => parseMediaInfo(
      JSON.stringify({ format: 'asf', streams: [{ ...stream, codec, decodable: false }], chapters: [] }), new Uint8Array(), [], (name) => name === 'wmv3');
    expect(describe('wmv3').streams[0]).toHaveProperty('decoded');
    expect(describe('flv1').streams[0]).not.toHaveProperty('decoded');
  });

  it.each([['the engine does not decode it either', { decodable: false }], ['it is a cover image', { attachedPicture: true }],
    ['it has no size', { width: 0 }]])('is left alone when %s', (_what, more) => {
    expect(describeStream(more).streams[0]).not.toHaveProperty('decoded');
  });
});

interface FakePacket { time: number; decodeTime?: number; key?: boolean; damaged?: boolean }

/** A decoder that returns each picture with the packet after it. The samples of a picture are its number. */
function makeDemuxer(packets: FakePacket[], { width = 32, avi = false, waits = true, unlisted = false } = {}) {
  const memory = new ArrayBuffer(65536);
  const HEAPU8 = new Uint8Array(memory);
  const HEAP32 = new Int32Array(memory);
  const HEAPF64 = new Float64Array(memory);
  const DECODER = 64;
  const BUFFER = 1024;
  const PLANES = [4096, 8192, 12288];
  let next = 0;
  let held: number | undefined;
  let ready: number | undefined;
  let ended = false;
  let sent = 0;
  const module = {
    HEAPU8, HEAP32, HEAPF64,
    _lb_video_open: jest.fn(() => DECODER),
    _lb_video_buffer: () => BUFFER,
    _lb_video_send: () => {
      const index = HEAPU8[BUFFER];
      if (packets[index].damaged) return -1;
      [ready, held] = waits ? [held, index] : [index, undefined];
      sent = packets[index].time;
      return 0;
    },
    _lb_video_end: () => { [ready, held, ended] = [held, undefined, true]; return 0; },
    _lb_video_receive: () => {
      if (ready === undefined) return ended ? -541478725 : 0;
      HEAPF64[DECODER >> 3] = !avi ? packets[ready].time : ended ? NaN : sent;
      HEAP32.set([width, 16, 40, 24, 24, ...PLANES], (DECODER + 8) >> 2);
      for (const at of PLANES) HEAPU8.fill(ready + 1, at, at + 40 * 16);
      ready = undefined;
      return 1;
    },
    _lb_video_close: jest.fn(),
  };
  const moves: number[] = [];
  const demuxer = {
    async decodersOf() { return this; },
    info: describeStream({}, avi ? 'avi' : undefined), module, engine: 1,
    async moveTo(_stream: number, time: number) {
      moves.push(time);
      next = 0;
      // Without a list of the key frames, it only looks at the time.
      packets.forEach(({ key, time: at }, i) => { if ((key || unlisted) && at <= time) next = i; });
      return next === 0;
    },
    async next(): Promise<Packet | undefined> {
      if (next >= packets.length) return undefined;
      HEAPU8[0] = next;
      const { time, decodeTime = time, key = false } = packets[next++];
      return { stream: 0, time, decodeTime, duration: 0.04, key, data: 0, size: 1, memory: HEAPU8 };
    },
  };
  return { demuxer: demuxer as unknown as Demuxer, module, moves };
}

const film = (seconds: number): FakePacket[] =>
  Array.from({ length: seconds * 25 }, (_, i) => ({ time: i * 40 / 1000, key: i % 50 === 0 }));

async function collect(items: AsyncIterable<Fragment>) {
  const all: Fragment[] = [];
  for await (const item of items) all.push(item);
  return all;
}

/** Number, time and duration of each picture. */
function shownIn(fragments: Fragment[]) {
  const size = new RawH264(32, 16).size;
  return fragments.flatMap(({ data, keys }) => {
    const bytes = Buffer.from(data);
    const run = bytes.indexOf('trun') + 4;
    const media = bytes.indexOf('mdat') + 4;
    expect(bytes.readUInt32BE(run + 4)).toBe(keys.length);
    return keys.map((time, i) => {
      expect(bytes.readUInt32BE(run + 12 + i * 16 + 4)).toBe(size);
      // A sample of the second block, which starts with two bytes for its type.
      return [bytes[media + (i + 1) * size - 2] - 1, Math.round(time * 1000), Math.round(bytes.readUInt32BE(run + 12 + i * 16) / 90)];
    });
  });
}

describe('decoded pictures', () => {
  it('come in order and without a gap, the first of them soon', async () => {
    const { demuxer, module } = makeDemuxer(film(4));
    const fragments = await collect(readPictures(demuxer, 0, 0));
    expect(shownIn(fragments)).toEqual(Array.from({ length: 100 }, (_, i) => [i, i * 40, 40]));
    expect(fragments[0].end).toBeLessThan(0.5);
    fragments.slice(1).forEach(({ start }, i) => expect(start).toBe(fragments[i].end));
    expect(Buffer.from(fragments[0].data).includes('moov')).toBe(true);
    expect(Buffer.from(fragments[1].data).includes('moov')).toBe(false);
    expect(module._lb_video_close).toHaveBeenCalledTimes(1);
  });

  it.each([[2.5, 62, 2480], [2.48, 62, 2480], [3.999, 99, 3960], [60, 99, 3960]])(
    'start with the one that is shown at %s', async (from, index, time) => {
      const { demuxer, moves } = makeDemuxer(film(4));
      const [first] = shownIn(await collect(readPictures(demuxer, 0, from)));
      expect(first).toEqual([index, time, 40]);
      expect(moves).toEqual([from]);
    });

  it.each([[2.5, [2.5, 0.5], 62], [7.96, [7.96, 5.96], 199], [1, [1, -1], 25]])(
    'start with the one at %s in a file that does not list its key frames', async (from, expected, index) => {
      const { demuxer, moves } = makeDemuxer(film(8), { unlisted: true });
      const [first] = shownIn(await collect(readPictures(demuxer, 0, from)));
      expect(first[0]).toBe(index);
      expect(moves).toEqual(expected);
    });

  it('last until the next one when the rate varies', async () => {
    const times = [0, 0.1, 1.5, 1.6];
    const { demuxer } = makeDemuxer(times.map((time, i) => ({ time, key: i === 0 })));
    expect(shownIn(await collect(readPictures(demuxer, 0, 1)))).toEqual([[1, 100, 1400], [2, 1500, 100], [3, 1600, 40]]);
  });

  it.each([['that wait for later ones', true], ['that do not', false]])('are on time in AVI, with frames %s', async (_what, waits) => {
    const all = Array.from({ length: 100 }, (_, i) => [i, i * 40, 40]);
    const read = async (from: number) => shownIn(await collect(readPictures(makeDemuxer(film(4), { avi: true, waits }).demuxer, 0, from)));
    expect(await read(0)).toEqual(all);
    expect(await read(2.6)).toEqual(all.slice(65));
  });

  it('begin with a key frame, and pass over damage', async () => {
    const packets = film(1).map((packet, i) => ({ ...packet, key: i === 2, damaged: i === 10 }));
    const shown = shownIn(await collect(readPictures(makeDemuxer(packets).demuxer, 0, 0)));
    expect(shown.map(([index]) => index)).toEqual(Array.from({ length: 23 }, (_, i) => i + 2).filter((index) => index !== 10));
    expect(shown.find(([index]) => index === 9)).toEqual([9, 360, 80]);
  });

  it('report a stream that cannot be decoded', async () => {
    const damaged = (packets: FakePacket[]) => packets.map((packet) => ({ ...packet, damaged: true }));
    const expectFailure = async ({ demuxer, module }: ReturnType<typeof makeDemuxer>, code: string, closed = 1) => {
      await expect(collect(readPictures(demuxer, 0, 0))).rejects.toMatchObject({ detail: { code } });
      expect(module._lb_video_close).toHaveBeenCalledTimes(closed);
    };
    await expectFailure(makeDemuxer(damaged(film(1))), 'decode');
    await expectFailure(makeDemuxer([...film(1), ...damaged(film(9)).slice(25)]), 'decode');
    await expectFailure(makeDemuxer(film(1), { width: 48 }), 'decode');
    const closed = makeDemuxer(film(1));
    closed.module._lb_video_open.mockReturnValue(0);
    await expectFailure(closed, 'video_codec', 0);
  });

  it('stop the decoder when no more are wanted', async () => {
    const { demuxer, module } = makeDemuxer(film(4));
    for await (const _ of readPictures(demuxer, 0, 0)) break;
    expect(module._lb_video_close).toHaveBeenCalledTimes(1);
  });
});
