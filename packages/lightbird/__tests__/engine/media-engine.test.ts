import { configureLightBird } from '../../src/config';
import { serveEngine, type HostPort } from '../../src/engine/engine-host';
import { MediaEngine } from '../../src/engine/media-engine';
import type { CreateEngine, EngineModule, ReadBytes } from '../../src/engine/engine-module';
import type { PcmChunk } from '../../src/engine/pcm';
import type { EmbeddedCue, EngineResponse } from '../../src/engine/protocol';
import { abortError } from '../../src/source/byte-source';
import { BlobSource } from '../../src/source/blob-source';
import type { ByteSource } from '../../src/source/byte-source';
import { TorrentSource } from '../../src/source/torrent-source';
import { fileError } from '../../src/utils/fetch-asset';
import { createEngineWorker } from '../../src/workers/create-engine-worker';

jest.mock('../../src/workers/create-engine-worker', () => ({ createEngineWorker: jest.fn() }));

/**
 * Stands in for wasm/engine.c. Throws when the code under test breaks the rules of the
 * real one: a second call while one waits, or the use of an aborted or destroyed engine.
 *
 * The media has a key frame every 2 s and an audio packet of 1000 samples every 0.1 s.
 * Each sample has the value of its position, so a wrong or missing one shows.
 */
const RATE = 10_000;
const STRIDE = 20_000;
const HEADER = 1000;
const ABORTED = -1414092869;
const EOF_CODE = -541478725;

interface FakePacket {
  stream: number;
  time: number;
  duration?: number;
  /** Channels of the decoded samples, before mixing. */
  channels?: number;
  damaged?: boolean;
  /** What the decoder says instead of the time. */
  says?: number;
  text?: string;
  /** Of a picture subtitle: when it ends, and the left edge of each picture. 0 pictures clear the screen. */
  screen?: { end?: number; pictures: number[] };
}

interface FakeMedia {
  description: { format: string; duration?: number; start?: number; streams: object[]; chapters: object[] };
  /** What the memory of the engine has at address 2048. */
  header?: string;
  packets: FakePacket[];
  /** What picture subtitles are made for. 0 when the file does not say. */
  screenSize?: [number, number];
  corrupt?: boolean;
}

const VIDEO = { index: 0, type: 'video', codec: 'h264', width: 160, height: 90, default: true, forced: false, attachedPicture: false };
const audioStream = (index: number, more: object = {}) => ({
  index, type: 'audio', codec: 'ac3', channels: 2, layout: 'stereo', sampleRate: RATE, decodable: true,
  default: false, forced: false, attachedPicture: false, ...more,
});

function audioPackets(stream: number, more: (time: number) => Partial<FakePacket> = () => ({}), seconds = 10): FakePacket[] {
  return Array.from({ length: seconds * 10 }, (_, i) => ({ stream, time: i / 10, duration: 0.1, channels: 2, ...more(i / 10) }));
}

function fakeMedia(streams: object[], packets: FakePacket[], more: Partial<FakeMedia> = {}): FakeMedia {
  const video = Array.from({ length: 5 }, (_, i) => ({ stream: 0, time: i * 2 }));
  return {
    description: { format: 'matroska,webm', duration: 10, start: 0, streams: [VIDEO, ...streams], chapters: [] },
    packets: [...video, ...packets].sort((a, b) => a.time - b.time || a.stream - b.stream),
    ...more,
  };
}

const mediaFile = (media: FakeMedia) => new Blob([new Uint8Array(HEADER + media.packets.length * STRIDE)]);

interface Engine { position: number; aborted: boolean; on: Set<number>; open: boolean }
interface Decoder { max: number; queue: FakePacket[]; pending?: FakePacket; ended: boolean }

class FakeEngines {
  created = 0;
  opened = 0;
  packetsRead = 0;
  audioDecoded = 0;
  liveEngines = 0;
  liveDecoders = 0;
  /** Holds back new instances. */
  hold: Promise<void> | undefined;
  /** Makes the next call end like a crash of the instance. */
  crash = false;
  /** What an add-on decodes, and what was asked of it. */
  addon: string[] = [];
  addonCalls: string[] = [];
  addonError: Error | undefined;

  constructor(private readonly media: FakeMedia) {}

  /** The add-on is another instance, so that nothing in the memory of the first one helps it. */
  get load(): CreateEngine {
    return Object.assign((onRead: ReadBytes) => this.create(onRead), {
      addons: {
        has: (codec: string) => this.addon.includes(codec),
        load: async (codec: string) => { this.addonCalls.push(`load ${codec}`); },
        open: async (codec: string, params: Uint8Array) => {
          this.addonCalls.push(`open ${codec}`);
          if (this.addonError) throw this.addonError;
          const module = await this.create(async () => { throw new Error('An add-on does not read.'); });
          const engine = module._lb_create(0);
          module.HEAP32[(engine + 32) >> 2] = new Int32Array(params.buffer)[2];
          return { module, engine };
        },
      },
    });
  }

  create = async (onRead: ReadBytes): Promise<EngineModule> => {
    this.created++;
    await this.hold;
    const { media } = this;
    const { packets } = media;
    const memory = new ArrayBuffer(1 << 20);
    const HEAPU8 = new Uint8Array(memory);
    const HEAP32 = new Int32Array(memory);
    const HEAPF32 = new Float32Array(memory);
    const HEAPF64 = new Float64Array(memory);
    const PACKET_DATA = 4096;
    const DECODER_DATA = 8192;
    HEAPU8.set(new TextEncoder().encode(media.header ?? ''), 2048);
    const PLANES = 65536;
    const engines = new Map<number, Engine>();
    const decoders = new Map<number, Decoder>();
    let next = 64;
    let waiting = false;

    const engineAt = (pointer: number) => {
      const engine = engines.get(pointer);
      if (!engine) throw new Error('use after destroy');
      return engine;
    };
    const decoderAt = (pointer: number) => {
      const decoder = decoders.get(pointer);
      if (!decoder) throw new Error('use after close');
      return decoder;
    };
    const load = async (engine: Engine, offset: number, length: number) => {
      const bytes = await onRead(0, offset, length).catch(() => null);
      return engine.aborted ? ABORTED : bytes ? bytes.length : -5;
    };

    const waits = {
      lb_open: async (engine: Engine) => {
        this.opened++;
        const code = await load(engine, 0, HEADER);
        if (code < 0) return code;
        if (media.corrupt) return -1094995529;
        engine.open = true;
        engine.on = new Set(media.description.streams.map((_, i) => i));
        return 0;
      },
      lb_seek: async (engine: Engine, stream: number, time: number) => {
        let index = -1;
        packets.forEach((packet, i) => { if (packet.stream === stream && packet.time <= time) index = i; });
        if (index < 0 || !engine.on.has(stream)) return -1;
        const code = await load(engine, HEADER + index * STRIDE, 10);
        if (code >= 0) engine.position = index;
        return Math.min(code, 0);
      },
      lb_read_packet: async (engine: Engine, pointer: number) => {
        for (;;) {
          const packet = packets[engine.position];
          if (!packet) return 0;
          const code = await load(engine, HEADER + engine.position * STRIDE, STRIDE);
          if (code < 0) return code;
          engine.position++;
          this.packetsRead++;
          if (!engine.on.has(packet.stream)) continue;
          const text = new TextEncoder().encode(packet.text ?? 'x');
          HEAPU8.set(text, PACKET_DATA);
          HEAPF64[pointer >> 3] = packet.time;
          HEAPF64[(pointer + 16) >> 3] = packet.duration ?? NaN;
          HEAP32.set([PACKET_DATA, text.length, packet.stream, 1], (pointer + 24) >> 2);
          return 1;
        }
      },
    };

    const module = {
      HEAPU8, HEAP32, HEAPF32, HEAPF64,
      ccall: async (name: keyof typeof waits, _returns: string, _types: string[], [pointer, ...args]: number[]) => {
        if (waiting) throw new Error('two calls wait at once');
        const engine = engineAt(pointer);
        if (engine.aborted) throw new Error('use after abort');
        if (this.crash) {
          this.crash = false;
          throw new WebAssembly.RuntimeError('unreachable');
        }
        waiting = true;
        try {
          if (name === 'lb_open') return await waits.lb_open(engine);
          if (name === 'lb_seek') return await waits.lb_seek(engine, args[0], args[1]);
          return await waits.lb_read_packet(engine, pointer);
        } finally {
          waiting = false;
        }
      },
      UTF8ToString: () => JSON.stringify(media.description),
      _lb_create: () => {
        const pointer = next;
        next += 64;
        engines.set(pointer, { position: 0, aborted: false, on: new Set(), open: false });
        this.liveEngines++;
        return pointer;
      },
      _lb_destroy: (pointer: number) => {
        engineAt(pointer);
        if (waiting) throw new Error('destroyed while a call waits');
        engines.delete(pointer);
        this.liveEngines--;
      },
      _lb_abort: (pointer: number) => { engineAt(pointer).aborted = true; },
      _lb_describe: () => 1,
      _lb_params: (pointer: number, stream: number) => {
        engineAt(pointer);
        HEAP32.set([12, 62, stream], 32);
        return 128;
      },
      _lb_select: (pointer: number, stream: number, on: number) => {
        if (on) engineAt(pointer).on.add(stream);
        else engineAt(pointer).on.delete(stream);
        return 0;
      },
      _lb_subtitle_open: (pointer: number, stream: number) => {
        engineAt(pointer);
        if (!(media.description.streams[stream] as { decodable?: boolean }).decodable) return 0;
        const decoder = next;
        next += 64;
        decoders.set(decoder, { max: 0, queue: [], ended: false });
        this.liveDecoders++;
        return decoder;
      },
      _lb_subtitle_buffer: () => DECODER_DATA,
      _lb_subtitle_send: (pointer: number, time: number) => {
        const packet = packets.find((p) => p.screen && p.time === time)!;
        if (packet.damaged) return -1094995529;
        decoderAt(pointer).pending = packet;
        HEAPF64.set([time, packet.screen!.end ?? NaN], pointer >> 3);
        HEAP32.set([...(media.screenSize ?? [1920, 1080]), packet.screen!.pictures.length], (pointer + 16) >> 2);
        return 1;
      },
      // Two lines of three pixels, with one more byte after each. Colour 1 is a half clear orange.
      _lb_subtitle_picture: (pointer: number, index: number) => {
        HEAPU8.set([1, 0, 1, 9, 0, 1, 0, 9], PLANES);
        HEAPU8.set([0, 128, 255, 127], PLANES + 16 + 4);
        HEAP32.set([decoderAt(pointer).pending!.screen!.pictures[index], 20, 3, 2, 4, PLANES, PLANES + 16], (pointer + 32) >> 2);
        return pointer + 32;
      },
      _lb_subtitle_close: (pointer: number) => {
        decoderAt(pointer);
        decoders.delete(pointer);
        this.liveDecoders--;
      },
      _lb_audio_open: (pointer: number, stream: number, max: number) => {
        engineAt(pointer);
        const { codec, decodable } = media.description.streams[stream] as { codec: string; decodable: boolean };
        if (!decodable && !this.addon.includes(codec)) return 0;
        const decoder = next;
        next += 64;
        decoders.set(decoder, { max, queue: [], ended: false });
        this.liveDecoders++;
        return decoder;
      },
      _lb_audio_buffer: () => DECODER_DATA,
      _lb_audio_send: (pointer: number, time: number) => {
        // The decoder only knows the time, which is unique per stream here. It can count from the start.
        const { start = 0 } = media.description;
        const stream = HEAP32[([...engines.keys()][0] + 32) >> 2];
        const packet = packets.find((p) => p.stream === stream && (p.time === time || p.time - start === time))!;
        if (packet.damaged) return -1094995529;
        if (HEAPU8[DECODER_DATA] !== 'x'.charCodeAt(0)) throw new Error('the packet was not copied');
        decoderAt(pointer).queue.push({ ...packet, time });
        return 0;
      },
      _lb_audio_receive: (pointer: number) => {
        const decoder = decoderAt(pointer);
        const packet = decoder.queue.shift();
        if (!packet) return decoder.ended ? EOF_CODE : 0;
        this.audioDecoded++;
        const channels = Math.min(packet.channels!, decoder.max);
        HEAPF64[pointer >> 3] = packet.says ?? packet.time;
        HEAP32.set([1000, channels, RATE], (pointer + 8) >> 2);
        for (let channel = 0; channel < channels; channel++) {
          const plane = PLANES + channel * 4000;
          HEAP32[(pointer + 20 + channel * 4) >> 2] = plane;
          for (let i = 0; i < 1000; i++) HEAPF32[(plane >> 2) + i] = Math.round(packet.time * RATE) + i + channel / 10;
        }
        return 1000;
      },
      _lb_audio_end: (pointer: number) => { decoderAt(pointer).ended = true; return 0; },
      _lb_audio_close: (pointer: number) => {
        if (pointer === 0) return;
        decoderAt(pointer);
        decoders.delete(pointer);
        this.liveDecoders--;
      },
    };
    return module as unknown as EngineModule;
  };
}

/** Runs the real host in this thread. Messages arrive in order and later, as between threads. */
class LocalWorker {
  onmessage: ((event: { data: EngineResponse }) => void) | null = null;
  onerror: ((event: Partial<ErrorEvent>) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  sent: string[] = [];
  private readonly port: HostPort;

  constructor(load: Parameters<typeof serveEngine>[1]) {
    this.port = {
      onmessage: null,
      postMessage: (data) => { setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }); },
    };
    serveEngine(this.port, load);
  }

  postMessage(data: never): void {
    this.sent.push((data as { type: string }).type);
    setTimeout(() => { if (!this.terminated) this.port.onmessage?.({ data } as MessageEvent); });
  }

  terminate(): void { this.terminated = true; }
}

let worker: LocalWorker;
let engines: FakeEngines;
let baseURL: string | undefined;
const opened: MediaEngine[] = [];
const never = () => new AbortController().signal;
const pause = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
/** For what the worker does later. A fixed pause is too short on a busy machine. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await pause(10);
}

function serve(media: FakeMedia, load?: () => Promise<never>) {
  engines = new FakeEngines(media);
  jest.mocked(createEngineWorker).mockImplementation(() => {
    worker = new LocalWorker(load ?? (async (url) => { baseURL = url; return engines.load; }));
    return worker as unknown as Worker;
  });
  return mediaFile(media);
}

async function open(media: FakeMedia, options?: Parameters<typeof MediaEngine.open>[1]) {
  const engine = await MediaEngine.open(serve(media), options);
  opened.push(engine);
  return engine;
}

async function collect<T>(items: AsyncIterable<T>, most = Infinity): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) if (all.push(item) >= most) break;
  return all;
}

/** Holds file reads until they are aborted. */
function holdReads() {
  const state = { open: 0, aborted: 0 };
  jest.spyOn(BlobSource.prototype, 'read').mockImplementation((_offset, _length, signal) => new Promise((_, reject) => {
    state.open++;
    signal!.addEventListener('abort', () => { state.open--; state.aborted++; reject(abortError()); }, { once: true });
  }));
  return state;
}

/** Fails unless the samples run on without a gap, and returns the first and last time. */
function expectWhole(chunks: PcmChunk[], channels = 2): [number, number] {
  let position = Math.round(chunks[0].time * RATE);
  const start = position;
  for (const chunk of chunks) {
    expect(chunk.sampleRate).toBe(RATE);
    expect(chunk.channels).toHaveLength(channels);
    expect(chunk.time).toBeCloseTo(position / RATE, 6);
    const [first] = chunk.channels;
    const wrong = first.findIndex((value, i) => value !== position + i);
    expect(wrong).toBe(-1);
    position += first.length;
  }
  return [start / RATE, position / RATE];
}

const stereo = () => fakeMedia([audioStream(1)], audioPackets(1));

afterEach(() => {
  for (const engine of opened.splice(0)) engine.close();
  jest.restoreAllMocks();
});

describe('opening', () => {
  it('describes the media', async () => {
    const media = stereo();
    media.description.streams.push(
      audioStream(2, { codec: 'dts', layout: '5.1(side)', channels: 6, language: 'hin', title: 'Dub', default: true, profileName: 'DTS-HD MA' }),
      { index: 3, type: 'subtitle', codec: 'ass', forced: true, default: false },
      { index: 4, type: 'subtitle', codec: 'hdmv_pgs_subtitle', forced: false, default: false },
      { index: 5, type: 'attachment', codec: 'ttf', forced: false, default: false },
    );
    media.description.chapters = [{ start: 0, end: 4, title: 'One' }, { start: 4 }];
    const { info } = await open(media);
    expect(info).toMatchObject({ format: 'matroska,webm', duration: 10, startTime: 0 });
    expect(info.streams.map(({ type }) => type)).toEqual(['video', 'audio', 'audio', 'subtitle', 'subtitle', 'other']);
    expect(info.streams[2]).toMatchObject({
      codec: 'dts', profile: 'DTS-HD MA', language: 'hin', title: 'Dub', default: true, forced: false, channels: 6, decodable: true,
    });
    expect(info.streams[3]).toMatchObject({ text: true, forced: true });
    expect(info.streams[4]).toMatchObject({ text: false });
    expect(info.chapters).toEqual([
      { index: 0, title: 'One', startTime: 0, endTime: 4 },
      { index: 1, title: 'Chapter 2', startTime: 4, endTime: 10 },
    ]);
  });

  it('looks for the engine in /ffmpeg, or in the configured folder', async () => {
    await open(stereo());
    expect(baseURL).toBe('http://localhost/ffmpeg');
    configureLightBird({ assetBase: 'https://cdn.example/engine/' });
    await open(stereo());
    configureLightBird({ assetBase: undefined });
    expect(baseURL).toBe('https://cdn.example/engine');
  });

  it.each([
    ['a missing engine file', () => serve(stereo(), () => Promise.reject(new Error('HTTP 404'))), 'worker_asset'],
    ['corrupt media', () => serve({ ...stereo(), corrupt: true }), 'corrupt'],
    ['a file that cannot be read', () => {
      const file = serve(stereo());
      jest.spyOn(BlobSource.prototype, 'read').mockRejectedValue(new Error('gone'));
      return file;
    }, 'unavailable'],
  ])('reports %s', async (_, prepare, code) => {
    await expect(MediaEngine.open(prepare())).rejects.toMatchObject({ name: 'PlaybackError', detail: { code } });
    expect(worker.terminated).toBe(true);
  });

  it('names the file that is missing or does not fit', async () => {
    const error = fileError('engine.wasm', 'mismatched');
    await expect(MediaEngine.open(serve(stereo(), () => Promise.reject(error)))).rejects.toMatchObject({
      message: expect.stringContaining('engine.wasm'),
      detail: { code: 'worker_asset', asset: { file: 'engine.wasm', problem: 'mismatched' } },
    });
  });

  it('reports a worker that does not start', async () => {
    const file = serve(stereo(), () => new Promise(() => {}));
    const opening = MediaEngine.open(file);
    worker.onerror?.({});
    await expect(opening).rejects.toMatchObject({ detail: { code: 'worker_asset' } });
    jest.mocked(createEngineWorker).mockImplementation(() => { throw new Error('blocked'); });
    await expect(MediaEngine.open(file)).rejects.toMatchObject({ detail: { code: 'worker_asset' } });
  });

  it('stops when aborted', async () => {
    const file = serve(stereo(), () => new Promise(() => {}));
    const controller = new AbortController();
    const opening = MediaEngine.open(file, { signal: controller.signal });
    controller.abort();
    await expect(opening).rejects.toMatchObject({ name: 'AbortError', detail: { code: 'aborted' } });
    expect(worker.terminated).toBe(true);
    await expect(MediaEngine.open(file, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('a source that only this thread can read', () => {
  function sourceOf(blob: Blob, read?: ByteSource['read']) {
    const bytes = new BlobSource(blob);
    return { id: 'test', size: blob.size, seekable: true, read: jest.fn(read ?? ((...args) => bytes.read(...args))), close: jest.fn() };
  }

  it('is read in this thread and closed with the engine', async () => {
    const source = sourceOf(serve(stereo()));
    const engine = await MediaEngine.open(source);
    opened.push(engine);
    expect(expectWhole(await collect(engine.audio(1).read(0, never())))).toEqual([0, 10]);
    expect(source.read).toHaveBeenCalled();
    expect(source.close).not.toHaveBeenCalled();
    engine.close();
    expect(source.close).toHaveBeenCalledTimes(1);
  });

  it('reports a source that fails', async () => {
    const source = sourceOf(serve(stereo()), () => Promise.reject(new Error('gone')));
    await expect(MediaEngine.open(source)).rejects.toMatchObject({ detail: { code: 'unavailable' } });
    expect(source.close).toHaveBeenCalled();
  });

  it('stops a read that is no longer wanted', async () => {
    const blob = serve(stereo());
    const bytes = new BlobSource(blob);
    const signals: AbortSignal[] = [];
    // The start is there, the rest has not been downloaded.
    const source = sourceOf(blob, (offset, length, signal) => {
      if (offset === 0) return bytes.read(offset, length, signal);
      signals.push(signal!);
      return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(abortError())));
    });
    const engine = await MediaEngine.open(source);
    opened.push(engine);
    const controller = new AbortController();
    const reading = collect(engine.audio(1).read(9, controller.signal));
    await until(() => signals.length > 0);
    controller.abort();
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    await until(() => signals[0].aborted);
    expect(signals[0].aborted).toBe(true);
  });
});

it.each([['mpegts', 0], ['flv', 0], ['matroska,webm', 5000]])('counts the time of %s from %d', async (format, start) => {
  const packets = audioPackets(1).map((packet) => ({ ...packet, time: packet.time + 5000 }));
  const media = fakeMedia([audioStream(1)], packets);
  media.packets.forEach((packet) => { if (!packet.stream) packet.time += 5000; });
  media.description = { ...media.description, format, start: 5000 };
  const engine = await open(media);
  expect(engine.info.startTime).toBe(start);
  const [first] = await collect(engine.audio(1).read(start + 4, never()), 1);
  expect(first.time).toBeCloseTo(start + 4, 1);
});

describe('audio', () => {
  it('decodes a whole stream without a gap', async () => {
    const engine = await open(stereo());
    expect(expectWhole(await collect(engine.audio(1).read(0, never())))).toEqual([0, 10]);
    expect([engines.created, engines.opened, engines.liveDecoders]).toEqual([1, 1, 0]);
  });

  it.each([[0.05, 0], [5.05, 5], [5, 5], [2.0999, 2], [9.99, 9.9]])('starts at %s with the frame that contains it', async (from, start) => {
    const engine = await open(stereo());
    const chunks = await collect(engine.audio(1).read(from, never()));
    expect(expectWhole(chunks)).toEqual([start, 10]);
    // It enters at the key frame before, and decodes only what the codec needs to settle.
    expect(engines.audioDecoded).toBeLessThanOrEqual(Math.round((10 - start) * 10) + 4);
  });

  it('starts with the last chunk before a gap', async () => {
    const engine = await open(fakeMedia([audioStream(1)], audioPackets(1).filter(({ time }) => time < 5 || time >= 6)));
    const [before, after] = await collect(engine.audio(1).read(5.5, never()), 2);
    expect(before.time).toBeCloseTo(4.9, 6);
    expect(after.time).toBe(6);
    expect(before.channels[0]).toHaveLength(1000);
  });

  it('gives the last chunk of a stream that has ended', async () => {
    const engine = await open(fakeMedia([audioStream(1)], audioPackets(1, undefined, 4)));
    const chunks = await collect(engine.audio(1).read(9, never()));
    expect(expectWhole(chunks)).toEqual([3.9, 4]);
  });

  it('goes further back when the audio lies after its video', async () => {
    const media = stereo();
    // As if the audio of each moment were stored 1.5 s of video later.
    const order = (p: FakePacket) => p.time + (p.stream === 1 ? -1.5 : 0);
    media.packets.sort((a, b) => order(a) - order(b));
    const engine = await open(media);
    expect(expectWhole(await collect(engine.audio(1).read(4.1, never())))[0]).toBe(4.1);
  });

  it('ignores rounded times, but not real gaps', async () => {
    const engine = await open(fakeMedia([audioStream(1)], audioPackets(1, (time) => ({
      time: time + (time >= 3 ? 0.05 : 0) + (Math.round(time * 10) % 2 ? 0.004 : 0),
    }))));
    const chunks = await collect(engine.audio(1).read(0, never()));
    const steps = chunks.slice(1).map((chunk, i) => chunk.time - chunks[i].time - chunks[i].channels[0].length / RATE);
    expect(steps.filter((step) => Math.abs(step) > 1e-6)).toEqual([expect.closeTo(0.05, 6)]);
  });

  it.each([
    ['mono', 1, 1], ['stereo', 2, 2], ['quad', 4, 4], ['5.1(side)', 6, 6], ['7.1', 8, 6],
    ['3.0', 3, 2], ['4.0', 4, 2], ['5.0(side)', 5, 6], ['hexagonal', 6, 2],
  ])('gives %s in a layout that Web Audio has', async (layout, channels, expected) => {
    const engine = await open(fakeMedia([audioStream(1, { layout, channels })], audioPackets(1, () => ({ channels }))));
    const chunks = await collect(engine.audio(1).read(0, never()));
    expectWhole(chunks, expected);
    if (channels !== 5) return;
    const heard = chunks[0].channels.map((channel) => Math.round(channel[0] * 10));
    expect(heard).toEqual([0, 1, 2, 0, 3, 4]);
  });

  it('mixes down when the layout changes to one that Web Audio does not have', async () => {
    const engine = await open(fakeMedia([audioStream(1, { layout: '5.1', channels: 6 })],
      audioPackets(1, (time) => ({ channels: time < 5 ? 6 : 3 }))));
    const chunks = await collect(engine.audio(1).read(0, never()));
    const wide = chunks.filter(({ channels }) => channels.length === 6);
    expect(expectWhole(wide, 6)).toEqual([0, 5]);
    expect(expectWhole(chunks.slice(wide.length), 2)).toEqual([5, 10]);
    expect(engines.liveDecoders).toBe(0);
  });

  it('decodes ahead only as chunks are taken', async () => {
    const engine = await open(stereo());
    const chunks = engine.audio(1).read(0, never())[Symbol.asyncIterator]();
    await pause();
    expect(engines.audioDecoded).toBe(0);
    await chunks.next();
    // One chunk taken and four waiting, of four frames each, and the frame that did not fit.
    const ahead = 5 * 4 + 1;
    await until(() => engines.audioDecoded >= ahead);
    await pause(50);
    expect(engines.audioDecoded).toBe(ahead);
    await chunks.next();
    await until(() => engines.audioDecoded >= ahead + 4);
    await pause(50);
    expect(engines.audioDecoded).toBe(ahead + 4);
    await chunks.return!();
  });

  it('passes over damaged packets, but not over a damaged track', async () => {
    const some = await open(fakeMedia([audioStream(1)], audioPackets(1, (time) => ({ damaged: time === 3 }))));
    const chunks = await collect(some.audio(1).read(0, never()));
    expect(chunks.reduce((sum, { channels }) => sum + channels[0].length, 0)).toBe(99 * 1000);
    for (const seconds of [10, 2]) {
      const all = await open(fakeMedia([audioStream(1)], audioPackets(1, () => ({ damaged: true }), seconds)));
      await expect(collect(all.audio(1).read(0, never()))).rejects.toMatchObject({ detail: { code: 'decode' } });
    }
  });

  it('reports a codec that the engine does not have', async () => {
    const engine = await open(fakeMedia([audioStream(1, { decodable: false })], audioPackets(1)));
    await expect(collect(engine.audio(1).read(0, never()))).rejects.toMatchObject({ detail: { code: 'audio_codec' } });
  });

  it('refuses other streams and times', async () => {
    const engine = await open(stereo());
    expect(() => engine.audio(0)).toThrow(RangeError);
    expect(() => engine.audio(9)).toThrow(RangeError);
    expect(() => engine.subtitles(1)).toThrow(RangeError);
    await expect(collect(engine.audio(1).read(NaN, never()))).rejects.toThrow(RangeError);
  });

  it('reports a file that can no longer be read, after what it still had', async () => {
    const engine = await open(stereo());
    const read = BlobSource.prototype.read;
    jest.spyOn(BlobSource.prototype, 'read').mockImplementation(function (this: BlobSource, offset, length, signal) {
      return offset < 1_000_000 ? read.call(this, offset, length, signal) : Promise.reject(new Error('gone'));
    });
    const chunks: PcmChunk[] = [];
    const reading = (async () => { for await (const chunk of engine.audio(1).read(0, never())) chunks.push(chunk); })();
    await expect(reading).rejects.toMatchObject({ detail: { code: 'unavailable' } });
    expect(expectWhole(chunks)[1]).toBeGreaterThan(3);
  });
});

describe('a stream that an add-on decodes', () => {
  const windowsMedia = (video = {}) => {
    const media = fakeMedia([audioStream(1, { codec: 'wmav2', decodable: false })], audioPackets(1));
    Object.assign(media.description.streams[0], video);
    return media;
  };
  const openWith = (media: FakeMedia) => {
    const file = serve(media);
    engines.addon = ['wmav2', 'wmv3'];
    return MediaEngine.open(file).then((engine) => { opened.push(engine); return engine; });
  };

  it('asks for it at the first read, and keeps it for the next', async () => {
    const engine = await openWith(windowsMedia());
    expect(engine.info.streams[1]).toMatchObject({ codec: 'wmav2', decodable: true });
    await pause();
    expect(engines.addonCalls).toEqual([]);
    const samples = (await collect(engine.audio(1).read(0, never()))).reduce((sum, { channels }) => sum + channels[0].length, 0);
    expect(samples).toBe(10 * RATE);
    const [{ time, channels }] = await collect(engine.audio(1).read(5, never()), 1);
    expect(channels[0][0]).toBeCloseTo(time * RATE, 0);
    expect(engines.addonCalls).toEqual(['open wmav2']);
    await until(() => engines.liveDecoders === 0);
    expect(engines.liveDecoders).toBe(0);
  });

  it('asks for it after opening when the picture needs it', async () => {
    const engine = await openWith({ ...windowsMedia(), description: {
      ...windowsMedia().description, format: 'asf', streams: [{ ...VIDEO, codec: 'wmv3' }, audioStream(1, { codec: 'wmav2', decodable: false })] } });
    expect(engine.info.streams[0]).toHaveProperty('decoded');
    await until(() => engines.addonCalls.length > 0);
    expect(engines.addonCalls).toEqual(['load wmv3']);
  });

  it('says what kept the add-on from loading, and tries again', async () => {
    const engine = await openWith(windowsMedia());
    engines.addonError = fileError('wmv.wasm', 'missing');
    await expect(collect(engine.audio(1).read(0, never())))
      .rejects.toMatchObject({ message: expect.stringContaining('wmv.wasm'), detail: { code: 'worker_asset', asset: { file: 'wmv.wasm', problem: 'missing' } } });
    engines.addonError = undefined;
    expect(await collect(engine.audio(1).read(0, never()), 1)).toHaveLength(1);
  });
});

describe('Windows Media Audio', () => {
  /** Where the chunks follow each other, each with the time that its samples say. */
  const expectExact = (chunks: PcmChunk[]) => {
    for (const { time, channels } of chunks) expect(channels[0][0] / RATE).toBeCloseTo(time, 4);
    chunks.slice(1).forEach(({ time }, i) => expect(time).toBeCloseTo(chunks[i].time + chunks[i].channels[0].length / RATE, 4));
  };
  const openSound = (codec: string, says: (time: number) => number) =>
    open(fakeMedia([audioStream(1, { codec })], audioPackets(1, (time) => ({ says: says(time) }))));

  it.each([
    // The silence at the start, and after that the rest of a frame and what the encoder rounds.
    ['counts silence, and then names later times', 'wmav2', (time: number) => time + (time ? 0.06 : 0.085)],
    ['names no times', 'wmapro', () => NaN],
  ])('that %s is on time', async (_what, codec, says) => {
    const engine = await openSound(codec, says);
    const all = await collect(engine.audio(1).read(0, never()));
    expect(all[0].time).toBe(0);
    expectExact(all);
  });

  it('that names no times is on time after a seek', async () => {
    const engine = await openSound('wmapro', () => NaN);
    const chunks = await collect(engine.audio(1).read(5, never()));
    expect(chunks[0].time).toBeCloseTo(5, 1);
    expectExact(chunks);
  });
});

describe('reads at the same time', () => {
  it('keeps streams apart', async () => {
    const cues = Array.from({ length: 9 }, (_, i) => ({ stream: 3, time: i + 0.5, duration: 1, text: `cue ${i}` }));
    const engine = await open(fakeMedia(
      [audioStream(1), audioStream(2), { index: 3, type: 'subtitle', codec: 'subrip', default: false, forced: false }],
      [...audioPackets(1), ...audioPackets(2), ...cues],
    ));
    const [first, second, text] = await Promise.all([
      collect(engine.audio(1).read(0, never())),
      collect(engine.audio(2).read(4, never())),
      collect(engine.subtitles(3).read(0, never())),
    ]);
    expect(expectWhole(first)).toEqual([0, 10]);
    expect(expectWhole(second)).toEqual([4, 10]);
    expect(text.map((cue) => cue.text)).toEqual(cues.map((cue) => cue.text));
    expect(engines.created).toBe(3);
  });

  it('ends a read when a newer one of the stream starts', async () => {
    const engine = await open(stereo());
    const ends: string[] = [];
    const reads = Array.from({ length: 50 }, async (_, i) => {
      await pause(i);
      return collect(engine.audio(1).read((i * 37 % 90) / 10, never())).catch((error: Error) => { ends.push(error.name); });
    });
    const results = await Promise.all(reads);
    expect(expectWhole(results[49]!)).toEqual([49 * 37 % 90 / 10, 10]);
    expect(new Set(ends)).toEqual(new Set(['AbortError']));
    // One after the other in the same instance, however fast they come.
    expect(engines.created).toBe(1);
  });

  it('does not wait for the file read of the one before', async () => {
    const engine = await open(stereo());
    const held = holdReads();
    const old = collect(engine.audio(1).read(8, never())).catch((error: Error) => error.name);
    await pause(50);
    expect(held.open).toBe(1);
    jest.restoreAllMocks();
    expect(expectWhole(await collect(engine.audio(1).read(6, never())))).toEqual([6, 10]);
    expect(await old).toBe('AbortError');
    expect(held).toEqual({ open: 0, aborted: 1 });
  });
});

describe('abort and close', () => {
  it('ends at once, also with chunks waiting', async () => {
    const engine = await open(stereo());
    const controller = new AbortController();
    const chunks = engine.audio(1).read(0, controller.signal)[Symbol.asyncIterator]();
    await chunks.next();
    await pause(50);
    controller.abort();
    await expect(chunks.next()).rejects.toMatchObject({ name: 'AbortError', detail: { code: 'aborted' } });
    await until(() => engines.liveDecoders === 0);
    expect(engines.liveDecoders).toBe(0);
    // Also once everything has been decoded and only waits here.
    const again = new AbortController();
    const rest = engine.audio(1).read(9, again.signal)[Symbol.asyncIterator]();
    await rest.next();
    await pause(50);
    again.abort();
    await expect(rest.next()).rejects.toMatchObject({ name: 'AbortError' });
    await expect(collect(engine.audio(1).read(0, again.signal))).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('reads on after a read that was cancelled while its engine started', async () => {
    const engine = await open(fakeMedia([audioStream(1), audioStream(2)], [...audioPackets(1), ...audioPackets(2)]));
    const busy = engine.audio(1).read(0, never())[Symbol.asyncIterator]();
    await busy.next();
    let start!: () => void;
    engines.hold = new Promise((resolve) => { start = resolve; });
    const controller = new AbortController();
    const cancelled = collect(engine.audio(2).read(0, controller.signal));
    await until(() => engines.created === 2);
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    await pause(); // The worker hears of it.
    start();
    await pause();
    expect(expectWhole(await collect(engine.audio(2).read(0, never())))).toEqual([0, 10]);
  });

  it('stops the worker when the caller stops taking', async () => {
    const engine = await open(stereo());
    await collect(engine.audio(1).read(0, never()), 1);
    await until(() => engines.liveDecoders === 0);
    expect(engines.liveDecoders).toBe(0);
  });

  it.each([0, 1, 3, 10, 40])('close after %s ms ends every read', async (ms) => {
    const engine = await open(fakeMedia([audioStream(1), audioStream(2)], [...audioPackets(1), ...audioPackets(2)]));
    const reads = [1, 2].map((stream) => (async () => {
      for await (const _ of engine.audio(stream).read(5, never())) await pause(5);
    })().then(() => 'end', (error: Error) => error.name));
    await pause(ms);
    engine.close();
    engine.close();
    expect(await Promise.all(reads)).toEqual(['AbortError', 'AbortError']);
    expect(worker.terminated).toBe(true);
    await expect(collect(engine.audio(1).read(0, never()))).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('a crash of the worker ends every read', async () => {
    const engine = await open(stereo());
    holdReads();
    const reading = collect(engine.audio(1).read(8, never()));
    await pause();
    worker.onerror?.({});
    await expect(reading).rejects.toMatchObject({ name: 'PlaybackError', detail: { code: 'unknown', stage: 'worker' } });
    await expect(collect(engine.audio(1).read(0, never()))).rejects.toMatchObject({ detail: { code: 'unknown' } });
    expect(worker.terminated).toBe(true);
  });

  it('a crash of the engine only ends the read it was working for', async () => {
    const engine = await open(stereo());
    engines.crash = true;
    await expect(collect(engine.audio(1).read(5, never()))).rejects.toMatchObject({ detail: { code: 'unknown' } });
    expect(expectWhole(await collect(engine.audio(1).read(5, never())))).toEqual([5, 10]);
    expect(engines.created).toBe(2);
  });
});

describe('subtitles', () => {
  const subtitle = (codec: string, packets: Array<Omit<FakePacket, 'stream'>>) => fakeMedia(
    [{ index: 1, type: 'subtitle', codec, default: false, forced: false }],
    packets.map((packet) => ({ stream: 1, ...packet })),
  );

  it('returns the cues shown at a time or later', async () => {
    const engine = await open(subtitle('subrip', [
      { time: 1, duration: 1, text: 'past' }, { time: 2, duration: 4, text: 'shown' }, { time: 7, text: 'later' },
    ]));
    expect(await collect(engine.subtitles(1).read(5, never()))).toEqual([
      { startTime: 2, endTime: 6, text: 'shown' }, { startTime: 7, endTime: 12, text: 'later' },
    ]);
  });

  it.each([
    ['subrip', '{\\an8}<i>One</i>\r\nTwo\r\n\r\nThree\n', '<i>One</i>\nTwo\nThree'],
    ['ass', '0,0,Default,,0,0,0,,{\\i1}One, two{\\i0}\\NThree{note}', 'One, two\nThree'],
    ['ass', '0,0,Default,,0,0,0,,{\\p1}m 0 0 l 10 0{\\p0}', undefined],
    ['mov_text', '\0\x03Onestyl', 'One'],
    ['mov_text', '\0\0', undefined],
  ])('reads %s text', async (codec, text, expected) => {
    const engine = await open(subtitle(codec, [{ time: 1, duration: 1, text }]));
    const cues = (await collect(engine.subtitles(1).read(0, never()))).filter((cue) => cue.text);
    expect(cues.map((cue) => cue.text)).toEqual(expected === undefined ? [] : [expected]);
  });

  it('keeps the styles of ASS tracks', async () => {
    const event = '3,1,Sign,,0,0,0,,{\\pos(1,2)}Exit';
    const media = subtitle('ass', [{ time: 1, duration: 1, text: event }]);
    media.header = '[Script Info]\nTitle: Ünï';
    Object.assign(media.description.streams[1], { extradata: 2048, extradataSize: new TextEncoder().encode(media.header).length });
    const engine = await open(media);
    expect(engine.info.streams[1]).toMatchObject({ type: 'subtitle', text: true, header: media.header });
    expect(await collect(engine.subtitles(1).read(0, never()), 1)).toEqual([{ startTime: 1, endTime: 2, text: 'Exit', event }]);
  });

  it('refuses pictures that the engine cannot read', async () => {
    const engine = await open(subtitle('hdmv_pgs_subtitle', []));
    await expect(collect(engine.subtitles(1).read(0, never()))).rejects.toMatchObject({ detail: { code: 'unsupported' } });
  });

  describe('that are pictures', () => {
    const pictures = (packets: Array<Omit<FakePacket, 'stream'>>) => {
      const media = subtitle('hdmv_pgs_subtitle', packets);
      Object.assign(media.description.streams[1], { decodable: true });
      return media;
    };
    /** When each screen shows, and the left edges of its pictures. */
    const shown = (cues: EmbeddedCue[]) => cues.filter(({ screen }) => screen)
      .map(({ startTime, endTime, screen }) => [startTime, endTime, screen!.pictures.map(({ x }) => x)]);

    it('returns what is on each screen', async () => {
      const engine = await open(pictures([{ time: 1, screen: { end: 2, pictures: [10] } }]));
      expect(engine.info.streams[1]).toMatchObject({ text: false, decodable: true });
      const [cue] = (await collect(engine.subtitles(1).read(0, never()))).filter(({ screen }) => screen);
      expect(cue).toMatchObject({ startTime: 1, endTime: 2, text: '', screen: { width: 1920, height: 1080 } });
      const [{ pixels, colours, ...place }] = cue.screen!.pictures;
      expect(place).toEqual({ x: 10, y: 20, width: 3, height: 2 });
      expect([...pixels]).toEqual([1, 0, 1, 0, 1, 0]);
      expect([...colours.slice(4, 8)]).toEqual([255, 128, 0, 127]);
      await until(() => engines.liveDecoders === 0);
      expect(engines.liveDecoders).toBe(0);
    });

    it('shows a screen without an end until the next one', async () => {
      const engine = await open(pictures([
        { time: 1, screen: { pictures: [10, 20] } }, { time: 2, screen: { pictures: [30] } },
        { time: 3, screen: { pictures: [] } }, { time: 7, screen: { end: 30, pictures: [40] } }, { time: 7.5, screen: { end: 8, pictures: [50] } },
      ]));
      expect(shown(await collect(engine.subtitles(1).read(0, never())))).toEqual([
        [1, 2, [10, 20]], [2, 3, [30]], [7, 7.5, [40]], [7.5, 8, [50]],
      ]);
    });

    it('begins with the screen that is already there', async () => {
      const engine = await open(pictures([
        { time: 1, screen: { pictures: [10] } }, { time: 2, screen: { pictures: [20] } }, { time: 9, screen: { pictures: [] } },
      ]));
      const [first] = shown(await collect(engine.subtitles(1).read(5, never())));
      expect(first).toEqual([2, expect.any(Number), [20]]);
    });

    it('does not wait for the end of one that stays', async () => {
      const engine = await open(pictures([{ time: 1, screen: { pictures: [10] } }]));
      const cues = shown(await collect(engine.subtitles(1).read(0, never())));
      // In parts that follow each other, to the end of the film.
      expect(cues.length).toBeGreaterThan(1);
      expect(cues[0][0]).toBe(1);
      cues.slice(1).forEach(([start], i) => expect(start).toBe(cues[i][1]));
      expect(cues[cues.length - 1][1]).toBeGreaterThanOrEqual(10);
    });

    it('leaves out a damaged packet, and takes the size of the video when there is none', async () => {
      const media = pictures([{ time: 1, damaged: true, screen: { pictures: [10] } }, { time: 2, screen: { end: 3, pictures: [20] } }]);
      media.screenSize = [0, 0];
      const engine = await open(media);
      const cues = await collect(engine.subtitles(1).read(0, never()));
      expect(shown(cues)).toEqual([[2, 3, [20]]]);
      expect(cues.find(({ screen }) => screen)!.screen).toMatchObject({ width: 160, height: 90 });
    });
  });

  describe('of a long file', () => {
    /** 300 s with a picture every second. */
    function long(times: number[], format = 'matroska,webm') {
      const media = subtitle('subrip', []);
      media.description.format = format;
      media.packets = [
        ...Array.from({ length: 300 }, (_, time) => ({ stream: 0, time })),
        ...times.map((time, i) => ({ stream: 1, time, duration: 1, text: `${i}` })),
      ].sort((a, b) => a.time - b.time || a.stream - b.stream);
      return media;
    }
    const regular = () => long(Array.from({ length: 100 }, (_, i) => i * 3));
    const spoken = <T extends { text: string }>(cues: T[]) => cues.filter(({ text }) => text);
    /** Waits until the worker has stopped reading. */
    async function rest() {
      for (let before = -1; before !== engines.packetsRead;) {
        before = engines.packetsRead;
        await pause(50);
      }
    }

    it('reads only some seconds further than cues are taken', async () => {
      const engine = await open(regular());
      const cues = engine.subtitles(1).read(0, never())[Symbol.asyncIterator]();
      expect((await cues.next()).value).toMatchObject({ startTime: 0 });
      await rest();
      // 4 packets are 3 seconds.
      expect(engines.packetsRead).toBeLessThan(20);
      for (let i = 1; i <= 20; i++) expect((await cues.next()).value).toMatchObject({ startTime: i * 3 });
      await rest();
      expect(engines.packetsRead).toBeGreaterThan(80);
      expect(engines.packetsRead).toBeLessThan(100);
      await cues.return!();
    });

    it('does not read on to a cue that is far away', async () => {
      const engine = await open(long([1, 280]));
      const cues = engine.subtitles(1).read(0, never())[Symbol.asyncIterator]();
      expect((await cues.next()).value).toMatchObject({ startTime: 1, text: '0' });
      expect((await cues.next()).value).toEqual({ startTime: 6, endTime: 6, text: '' });
      await rest();
      expect(engines.packetsRead).toBeLessThan(20);
      await cues.return!();
      expect(spoken(await collect(engine.subtitles(1).read(0, never()))).map((cue) => cue.startTime)).toEqual([1, 280]);
    });

    it('returns every cue of a busy moment, and sends many of them at once', async () => {
      const engine = await open(long([...Array.from({ length: 200 }, () => 4), 5]));
      const cues = engine.subtitles(1).read(0, never())[Symbol.asyncIterator]();
      const first = await cues.next();
      await rest();
      expect(engines.packetsRead).toBeGreaterThan(60);
      expect(engines.packetsRead).toBeLessThan(80);
      const rested = [first.value!];
      while (rested.length < 201) rested.push((await cues.next()).value!);
      expect(rested.map(({ text }) => text)).toEqual(Array.from({ length: 201 }, (_, i) => `${i}`));
      await cues.return!();
    });

    it('reads from a new time while the read before waits', async () => {
      const engine = await open(regular());
      const before = engine.subtitles(1).read(0, never())[Symbol.asyncIterator]();
      await before.next();
      await rest();
      const read = engines.packetsRead;
      const [cue] = await collect(engine.subtitles(1).read(200.5, never()), 1);
      expect(cue).toMatchObject({ startTime: 201 });
      expect(engines.packetsRead - read).toBeLessThan(40);
      await expect(before.next()).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('leaves the picture out where a search does not have to read it', async () => {
      const engine = await open(long([1, 280], 'mov,mp4,m4a,3gp,3g2,mj2'));
      expect((await collect(engine.subtitles(1).read(0, never()))).map((cue) => cue.startTime)).toEqual([1, 280]);
    });

    it('asks a torrent only for what it reads', async () => {
      const file = serve(regular());
      const asked: number[] = [];
      const torrent = new TorrentSource({
        length: file.size,
        async *[Symbol.asyncIterator]({ start, end }) {
          asked.push(end);
          yield new Uint8Array(end + 1 - start);
        },
      });
      const engine = await MediaEngine.open(torrent);
      opened.push(engine);
      const cues = engine.subtitles(1).read(0, never())[Symbol.asyncIterator]();
      await cues.next();
      await rest();
      expect(Math.max(...asked)).toBeLessThan(file.size / 4);
      await cues.return!();
    });
  });
});

describe('fragments', () => {
  const PICTURE = { ...VIDEO, codec: 'vp9', profileName: 'Profile 0' };
  const film = () => {
    const media = fakeMedia([], Array.from({ length: 100 }, (_, i) => ({ stream: 0, time: i / 10 + 0.05 })));
    media.description.streams = [PICTURE];
    return media;
  };

  it('come from the last packet to start with before a time, in order', async () => {
    const engine = await open(film());
    const fragments = await collect(engine.fragments(0).read(5, new AbortController().signal));
    expect(fragments[0].start).toBe(4.95);
    expect(new TextDecoder().decode(fragments[0].data.subarray(4, 8))).toBe('ftyp');
    fragments.slice(1).forEach(({ start }, i) => expect(start).toBeCloseTo(fragments[i].end));
    expect(fragments[fragments.length - 1].end).toBeGreaterThan(9.9);
  });

  it('are read ahead only as they are taken, next to those of a preview', async () => {
    const engine = await open(film());
    const reading = engine.fragments(0).read(0, new AbortController().signal)[Symbol.asyncIterator]();
    await reading.next();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(engines.packetsRead).toBeLessThan(70);
    const [preview] = await collect(engine.preview(0).read(8, new AbortController().signal), 1);
    expect(preview.start).toBe(8);
    expect((await reading.next()).value.start).toBeGreaterThan(0);
  });

  it('are refused for other streams', async () => {
    const engine = await open(stereo());
    expect(() => engine.fragments(1)).toThrow(RangeError);
    expect(() => engine.fragments(0, 0)).toThrow(RangeError);
    expect(() => engine.preview(1)).toThrow(RangeError);
  });
});

it('seeks by the audio itself in audio files', async () => {
  const media = fakeMedia([], audioPackets(0));
  media.description.streams = [audioStream(0), { ...VIDEO, index: 1, attachedPicture: true }];
  media.packets = audioPackets(0);
  const engine = await open(media);
  expect(expectWhole(await collect(engine.audio(0).read(7, never())))).toEqual([7, 10]);
  expect(engines.packetsRead).toBeLessThan(50);
});
