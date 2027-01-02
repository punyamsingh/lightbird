import { mp4Codec } from '../../src/engine/mp4-codec';
import { readPixelShapes } from '../../src/engine/pixel-shape';
import { readFragments } from '../../src/engine/read-fragments';
import type { Demuxer, Packet } from '../../src/engine/demuxer';
import type { Fragment } from '../../src/engine/protocol';

const AVCC = Uint8Array.from([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 0]);
const ASC = Uint8Array.from([0x11, 0x90]);
const video = (codec: string, setup: number[] = [], extra = {}) =>
  mp4Codec({ codec, width: 320, height: 180, ...extra }, Uint8Array.from(setup));
const audio = (codec: string, setup: number[] = [], sampleRate = 48000) =>
  mp4Codec({ codec, channels: 2, sampleRate }, Uint8Array.from(setup));

describe('codec names', () => {
  it('come from the header of the codec', () => {
    expect(mp4Codec({ codec: 'h264' }, AVCC)?.name).toBe('avc1.64001f');
    const hevc = [1, 2, 0x20, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 153, ...new Array(10).fill(0)];
    expect(video('hevc', hevc)?.name).toBe('hvc1.2.4.L153.90');
    expect(video('av1', [0x81, 0x08, 0x4c, 0])?.name).toBe('av01.0.08M.10');
    expect(video('vp9', [], { profileName: 'Profile 2' })?.name).toBe('vp09.02.51.10');
    expect(audio('aac', [0x11, 0x90])?.name).toBe('mp4a.40.2');
    expect(audio('mp3')?.name).toBe('mp4a.6B');
    expect(audio('mp3', [], 22050)?.name).toBe('mp4a.69');
    expect(audio('opus', [...'OpusHead'].map((c) => c.charCodeAt(0)).concat(1, 2, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0))?.name).toBe('opus');
    expect(audio('flac', new Array(34).fill(0))?.name).toBe('flac');
  });

  it.each([
    ['H.264 with start codes', video('h264', [0, 0, 0, 1, 0x67, 0, 0, 0])],
    ['a missing header', video('hevc')],
    ['VP9 with more colour detail', video('vp9', [], { profileName: 'Profile 1' })],
    ['audio that the engine decodes', audio('ac3')],
    ['audio without a sample rate', audio('aac', [0x11, 0x90], 0)],
  ])('are not given for %s', (_what, codec) => expect(codec).toBeUndefined());
});

/** Boxes of an MP4 file by path, such as `moof/traf/trun`. */
function boxes(bytes: Uint8Array, path = '', found: Array<[string, DataView]> = []) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at < bytes.length;) {
    const size = view.getUint32(at);
    expect(size).toBeGreaterThanOrEqual(8);
    const name = path + String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const content = bytes.subarray(at + 8, at + size);
    found.push([name, new DataView(content.buffer, content.byteOffset, content.byteLength)]);
    if (/(^|\/)(moov|trak|mdia|minf|stbl|moof|traf)$/.test(name)) boxes(content, `${name}/`, found);
    at += size;
  }
  return found;
}

/** What a browser would read from the fragments: for each track, the time at which each sample is decoded and shown. */
function samples({ data }: Fragment) {
  const tracks: Record<number, Array<{ decode: number; show: number; duration: number; key: boolean; byte: number }>> = {};
  const all = boxes(data);
  let moof = 0;
  let id = 0;
  let time = 0;
  for (const [name, view] of all) {
    if (name === 'moof') moof = view.byteOffset - data.byteOffset - 8;
    if (name === 'moof/traf/tfhd') id = view.getUint32(4);
    if (name === 'moof/traf/tfdt') time = Number(view.getBigUint64(4));
    if (name !== 'moof/traf/trun') continue;
    let at = moof + view.getInt32(8);
    for (let i = 0; i < view.getUint32(4); i++) {
      const [duration, size, flags, offset] = [0, 4, 8, 12].map((place) => view.getInt32(12 + i * 16 + place));
      (tracks[id] ??= []).push({ decode: time, show: time + offset, duration, key: flags === 0x2000000, byte: data[at] });
      time += duration;
      at += size;
    }
  }
  return tracks;
}

type Item = { stream: 0 | 1; time: number; key?: boolean; duration?: number };

/** A file whose packets are `items`. Every byte of a packet is its number in the file. */
function open(items: Item[]) {
  const moves: number[] = [];
  let next = 0;
  const demuxer = {
    info: {
      streams: [
        { index: 0, type: 'video', width: 320, height: 180, mp4: mp4Codec({ codec: 'h264' }, AVCC) },
        { index: 1, type: 'audio', sampleRate: 48000, mp4: mp4Codec({ codec: 'aac', channels: 2, sampleRate: 48000 }, ASC) },
      ],
    },
    async moveTo(_stream: number, time: number) {
      moves.push(time);
      next = 0;
      if (time > 0) items.forEach((item, i) => { if (item.stream === 0 && item.key && item.time <= time) next = i; });
      return time <= 0;
    },
    async next(stream: number, guide?: number): Promise<Packet | undefined> {
      for (; next < items.length; next++) {
        const item = items[next];
        if (item.stream !== stream && item.stream !== guide) continue;
        const memory = new Uint8Array(3).fill(next++);
        return { key: item.stream === 1, duration: item.stream ? 0.021 : 0.04, ...item, data: 0, size: 3, memory } as Packet;
      }
      return undefined;
    },
  };
  return { demuxer: demuxer as unknown as Demuxer, moves };
}

const collect = async (items: AsyncIterable<Fragment>) => {
  const all: Fragment[] = [];
  for await (const item of items) all.push(item);
  return all;
};

/** 25 frames a second in groups of 50, decoded in the order I P B B. */
function pictures(seconds: number): Item[] {
  const items: Item[] = [];
  for (let group = 0; group < seconds / 2; group++) {
    const at = (frame: number) => Math.round((group * 50 + frame) * 40) / 1000;
    items.push({ stream: 0, time: at(0), key: true });
    for (let frame = 3; frame < 50; frame += 3) {
      for (const shown of [frame, frame - 2, frame - 1]) items.push({ stream: 0, time: at(shown) });
    }
    items.push({ stream: 0, time: at(49) });
  }
  return items;
}

const sounds = (from: number, to: number): Item[] =>
  Array.from({ length: Math.floor((to - from) * 48000 / 1024) }, (_, i) => ({ stream: 1, time: Math.round(from * 1000 + i * 1024 / 48) / 1000 }));

/** In the order of their times, as files are written. */
const mix = (picture: Item[], sound: Item[]) => {
  const rest = [...sound];
  return [...picture.flatMap((frame) => [...rest.splice(0, rest.findIndex(({ time }) => time > frame.time) >>> 0), frame]), ...rest];
};

describe('fragments', () => {
  it('start with a header that describes both tracks', async () => {
    const [first, second] = await collect(readFragments(open(mix(pictures(4), sounds(0, 4))).demuxer, 0, 0, 1));
    const names = boxes(first.data).map(([name]) => name);
    expect(names.slice(0, 3)).toEqual(['ftyp', 'moov', 'moov/mvhd']);
    expect(names.filter((name) => name === 'moov/trak')).toHaveLength(2);
    expect(names).toContain('moof/traf/trun');
    expect(boxes(second.data)[0][0]).toBe('moof');
  });

  it('decode every frame in file order and show it at its own time', async () => {
    const items = pictures(6);
    const all = await collect(readFragments(open(items).demuxer, 0, 0));
    const frames = all.flatMap((fragment) => samples(fragment)[1]);
    expect(frames.map(({ byte }) => byte)).toEqual(items.map((_, i) => i));
    expect(frames.map(({ show }) => show / 90000)).toEqual(items.map(({ time }) => time));
    frames.slice(1).forEach(({ decode }, i) => expect(decode).toBe(frames[i].decode + frames[i].duration));
    frames.forEach(({ duration }) => expect(duration).toBeGreaterThan(0));
    expect(frames.filter(({ key }) => key)).toHaveLength(3);
    expect(all.flatMap(({ keys }) => keys)).toEqual([0, 2, 4]);
    expect(all[all.length - 1].end).toBeCloseTo(6);
  });

  it('are short at first, and about a second long after that', async () => {
    const all = await collect(readFragments(open(pictures(10)).demuxer, 0, 0));
    expect(all[0].end - all[0].start).toBeLessThan(0.4);
    all.slice(1, -1).forEach(({ start, end }) => expect(end - start).toBeCloseTo(1, 0));
    all.slice(1).forEach(({ start }, i) => expect(start).toBeCloseTo(all[i].end));
  });

  it('count the samples of the sound instead of adding up rounded times', async () => {
    const all = await collect(readFragments(open(mix(pictures(8), sounds(0, 8))).demuxer, 0, 0, 1));
    const heard = all.flatMap((fragment) => samples(fragment)[2] ?? []);
    expect(heard).toHaveLength(375);
    heard.forEach(({ decode, duration }, i) => {
      expect(duration).toBe(1024);
      expect(decode).toBe(i * 1024);
    });
  });

  it('leave out frames that need what came before the first key frame', async () => {
    const items: Item[] = [
      { stream: 0, time: 2, key: true }, { stream: 0, time: 1.92 }, { stream: 0, time: 1.96 }, { stream: 0, time: 2.04 },
    ];
    const [only] = await collect(readFragments(open(items).demuxer, 0, 2));
    expect(samples(only)[1].map(({ byte }) => byte)).toEqual([0, 3]);
    expect(only.start).toBe(2);
  });

  it('look further back for sound that lies before the picture in the file', async () => {
    // Each piece of sound comes two seconds before the frame it belongs to.
    const late = mix(pictures(20), sounds(2, 20).map((item) => ({ ...item, time: item.time - 2 })))
      .map((item) => (item.stream ? { ...item, time: item.time + 2 } : item));
    const { demuxer, moves } = open(late);
    const [first] = await collect(readFragments(demuxer, 0, 10, 1));
    expect(moves).toEqual([10, 8]);
    expect(samples(first)[2][0].decode / 48000).toBeLessThanOrEqual(10.1);
  });

  it.each([
    ['starts late', sounds(3, 10)],
    ['has a hole', [...sounds(0, 4), ...sounds(6, 10)]],
    ['ends early', sounds(0, 2)],
    ['is missing', []],
  ])('fail when the sound %s, because the browser would stop there', async (_what, sound) => {
    const reading = collect(readFragments(open(mix(pictures(10), sound)).demuxer, 0, 0, 1));
    await expect(reading).rejects.toMatchObject({ detail: { code: 'audio_codec' } });
  });

  it('keep a short gap in the sound as it is', async () => {
    const all = await collect(readFragments(open(mix(pictures(4), [...sounds(0, 2), ...sounds(2.2, 4)])).demuxer, 0, 0, 1));
    const times = all.flatMap((fragment) => samples(fragment)[2] ?? []).map(({ decode }) => decode / 48000);
    expect(times.some((time, i) => i > 0 && time - times[i - 1] > 0.15)).toBe(true);
    expect(times[times.length - 1]).toBeCloseTo(3.96, 1);
  });
});

describe('the pixel shape', () => {
  const size = (length: number) => [0x40 | length >> 8, length & 255];
  const element = (id: number[], content: number[]) => [...id, ...size(content.length), ...content];
  const track = (...fields: number[][]) => element([0xae], element([0xe0], fields.flat()));
  const u16 = (id: number[], value: number) => element(id, [value >> 8, value & 255]);
  const WIDTH = [0xb0];
  const HEIGHT = [0xba];
  const SHOWN_WIDTH = [0x54, 0xb0];
  const SHOWN_HEIGHT = [0x54, 0xba];
  const read = (bytes: number[]) => readPixelShapes(async (at, length) => Uint8Array.from(bytes.slice(at, at + length)));
  const start = [...element([0x1a, 0x45, 0xdf, 0xa3], [1, 2, 3]), 0x18, 0x53, 0x80, 0x67, 0x01, 255, 255, 255, 255, 255, 255, 255];
  const CLUSTER = [0x1f, 0x43, 0xb6, 0x75, 0x81, 0];

  it('comes from the size at which Matroska shows each video track', async () => {
    const tracks = element([0x16, 0x54, 0xae, 0x6b], [
      ...track(u16(WIDTH, 720), u16(HEIGHT, 576), u16(SHOWN_WIDTH, 1024), u16(SHOWN_HEIGHT, 576)),
      ...element([0xae], [0x83, 0x81, 2]),
      ...track(u16(WIDTH, 1920), u16(HEIGHT, 1080)),
    ]);
    await expect(read([...start, ...element([0xec], [0, 0, 0]), ...tracks, ...CLUSTER])).resolves.toEqual([[64, 45], undefined]);
  });

  it('is not known without a description before the media, or in a broken file', async () => {
    await expect(read([...start, ...CLUSTER])).resolves.toEqual([]);
    await expect(read([0, 0, 0, 0])).resolves.toEqual([]);
    await expect(read([])).resolves.toEqual([]);
  });

  it('is written to the video track', () => {
    const shaped = mp4Codec({ codec: 'h264', width: 720, height: 576, pixelShape: [64, 45] }, AVCC)!;
    expect(Array.from(shaped.entry.slice(-16))).toEqual([0, 0, 0, 16, 0x70, 0x61, 0x73, 0x70, 0, 0, 0, 64, 0, 0, 0, 45]);
  });
});
