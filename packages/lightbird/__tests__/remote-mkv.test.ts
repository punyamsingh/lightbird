import { runInThisContext } from 'node:vm';
import type { EmbeddedMedia, EmbeddedMediaOptions } from '../src/engine/embedded-media';
import { MKVPlayer } from '../src/players/mkv-player';
import type { ByteSource } from '../src/source/byte-source';
import { HttpSource } from '../src/source/http-source';
import { watchPlayback } from '../src/support/watch-playback';
import { PlaybackError } from '../src/utils/playback-error';
import { prepareVideoPlayer, type VideoPlayer } from '../src/video-processor';

jest.mock('../src/support/watch-playback', () => ({ watchPlayback: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@ffmpeg/ffmpeg', () => ({ FFmpeg: jest.fn() }));
jest.mock('@ffmpeg/util', () => ({ fetchFile: jest.fn() }));
// jsdom lacks the fetch classes. These are Node's.
Object.assign(global, runInThisContext('({ Headers, Response, ReadableStream })'));
// jsdom's File does not know Node's Blob.
Response.prototype.blob = async function () { return new Blob([await this.arrayBuffer()], { type: this.headers.get('Content-Type') ?? '' }); };

const URL_ = 'https://media.test/films/Film.mkv?token=old';
const NEW = 'https://media.test/films/Film.mkv?token=new';
const SIZE = 3 * 1024 * 1024;
const FIRST = 'bytes=0-524287';
const originalFetch = global.fetch;
const turn = () => new Promise((resolve) => setTimeout(resolve));

let fetchMock: jest.Mock;
const ranges = () => fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get('Range'));

/** A server that answers ranges, unless `change` says something else. */
function serve({ size = SIZE, change }: { size?: number; change?: (range: string | null, call: number) => Response | Promise<Response> | undefined } = {}) {
  let calls = 0;
  fetchMock = jest.fn(async (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range');
    const changed = await change?.(range, calls++);
    if (changed) return changed;
    if (!range) return new Response(new Uint8Array(size), { headers: { 'Content-Type': 'video/x-matroska' } });
    const [start, last] = range.match(/\d+/g)!.map(Number);
    const end = Math.min(last + 1, size);
    return new Response(new Uint8Array(end - start), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end - 1}/${size}` } });
  });
  global.fetch = fetchMock as unknown as typeof fetch;
}

let media: { source: ByteSource; options: EmbeddedMediaOptions; isStreaming: boolean; stream: jest.Mock; close: jest.Mock };
let converts: jest.Mock;
let video: HTMLVideoElement;
let player: VideoPlayer | undefined;

/** The engine reads the whole source, and plays it unless `stream` says something else. */
function engine(stream: () => Promise<number | undefined> = async () => 0) {
  jest.spyOn(MKVPlayer, '_openMedia').mockImplementation(async (element, source, options) => {
    const opened = {
      source: source as ByteSource, options, isStreaming: false, isPlaying: false, hasVideo: true, descriptions: [],
      audio: [{ index: 1, language: 'eng' }, { index: 2, language: 'spa' }], subtitles: [], chapters: [{ title: 'Intro' }],
      stream: jest.fn(async () => {
        const track = await stream();
        opened.isStreaming = track !== undefined;
        if (opened.isStreaming) element.src = 'blob:stream';
        if (opened.isStreaming) options.onStream?.('blob:stream');
        return track;
      }),
      limitProbe: jest.fn(), stop: jest.fn(), stopStream: jest.fn(() => { opened.isStreaming = false; }), setSubtitleCanvas: jest.fn(),
      browserSupport: async () => ['supported'], preferredTrack: 0,
      close: jest.fn(() => (source as Partial<ByteSource>).close?.()),
    };
    media = opened as unknown as typeof media;
    return opened as unknown as EmbeddedMedia;
  });
}

beforeEach(() => {
  serve();
  engine();
  video = document.createElement('video');
  // FFmpeg, for a file that is here.
  converts = jest.fn();
  MKVPlayer._workerFactory = () => {
    const worker = {
      onmessage: null as ((event: unknown) => void) | null, terminate: jest.fn(),
      postMessage: ({ id, payload }: { id: string; payload: { file: File } }) => {
        converts(payload.file);
        queueMicrotask(() => worker.onmessage?.({ data: { id, type: 'REMUX_DONE', data: new Uint8Array(1), logs: '' } }));
      },
    };
    return worker as unknown as Worker;
  };
  jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);
});
afterEach(() => {
  player?.destroy();
  player = undefined;
  MKVPlayer._workerFactory = null;
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

const open = async (options = {}) => (player = await prepareVideoPlayer(URL_, options));

describe('a server that answers ranges', () => {
  it('sends only what playback reads, and is asked for nothing else', async () => {
    await open();
    expect(player).toBeInstanceOf(MKVPlayer);
    expect(player!.renew).toBeDefined();
    expect(ranges()).toEqual([FIRST]);
    const file = await player!.initialize(video);
    expect(media.source).toBeInstanceOf(HttpSource);
    expect(media.source.size).toBe(SIZE);
    expect(file).toMatchObject({ name: 'Film.mkv', videoUrl: 'blob:stream', activeAudioTrack: '0' });
    expect([player!.getAudioTracks().length, player!.getChapters!().length]).toEqual([2, 1]);
    expect(player!.getPlaybackPath!()).toEqual({ engine: 'incremental', audioDecoder: 'browser' });
    // Not even a HEAD request, and the browser does not load it by itself.
    expect(ranges()).toEqual([FIRST]);
    expect(MKVPlayer._canPlayNatively).not.toHaveBeenCalled();
  });

  it('is asked with the headers of the policy every time', async () => {
    await open({ requests: { rules: [{ origins: ['https://media.test'], kinds: ['media'], headers: { Authorization: 'Bearer 1' } }] } });
    await player!.initialize(video);
    await media.source.read(2 * 1024 * 1024, 10);
    expect(fetchMock.mock.calls.map(([, init]) => new Headers(init.headers).get('Authorization'))).toEqual(['Bearer 1', 'Bearer 1']);
  });

  it('gives the whole of a small file with the first answer', async () => {
    serve({ size: 1000 });
    await open();
    expect(player!.renew).toBeUndefined();
    expect((await player!.initialize(video) as { file: File }).file).toMatchObject({ name: 'Film.mkv', size: 1000 });
    expect(ranges()).toEqual([FIRST]);
  });

  it('can be too slow, which a file that was downloaded first cannot', async () => {
    const watched = jest.mocked(watchPlayback);
    const options = async () => {
      await open();
      player!.onPlaybackWarning!(jest.fn());
      await player!.initialize(video);
      await player!.tracksReady;
      watched.mockClear();
      video.dispatchEvent(new Event('timeupdate'));
      await turn();
      return watched.mock.lastCall![1];
    };
    expect(await options()).toEqual({ network: true, software: false, streams: [] });
    serve({ size: 1000 });
    expect((await options()).network).toBeFalsy();
  });

  it('can still be too slow while the file loads for a track that was then not wanted', async () => {
    const answers = [0, undefined, 0];
    engine(async () => answers.shift());
    serve({ change: (range) => range ? undefined : new Promise<Response>(() => {}) });
    await open();
    player!.onPlaybackWarning!(jest.fn());
    await player!.initialize(video);
    void player!.switchAudioTrack('1');
    await turn();
    expect(ranges().at(-1)).toBeNull();
    // The stream goes on with the old track until the converted file is there.
    media.isStreaming = true;
    await player!.switchAudioTrack('0');
    const watched = jest.mocked(watchPlayback);
    watched.mockClear();
    video.dispatchEvent(new Event('timeupdate'));
    await turn();
    expect(watched.mock.lastCall![1].network).toBe(true);
  });

  it('stops everything when the player is destroyed', async () => {
    await open();
    await player!.initialize(video);
    player!.destroy();
    expect(media.options.signal.aborted).toBe(true);
    await expect(media.source.read(0, 1)).rejects.toMatchObject({ name: 'InvalidStateError' });
  });
});

describe('the whole file is downloaded', () => {
  const size = async () => (await player!.initialize(video) as { file: File }).file.size;

  it('with the answer of a server that ignores ranges', async () => {
    serve({ change: () => new Response(new Uint8Array(700)) });
    await open();
    await expect(size()).resolves.toBe(700);
    expect(ranges()).toEqual([FIRST]);
  });

  it.each([
    ['hides the range from the page', () => new Response('x', { status: 206 })],
    ['does not say how long the file is', () => new Response('x', { status: 206, headers: { 'Content-Range': 'bytes 0-0/*' } })],
    ['says that there is no such range', () => new Response('', { status: 416 })],
    ['does not allow the header', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('when the server %s', async (_, answer) => {
    serve({ change: (range) => (range ? answer() : undefined) });
    await open();
    await expect(size()).resolves.toBe(SIZE);
    expect(ranges()).toEqual([FIRST, null]);
  });

  it('but not a live channel, which has no end', async () => {
    const cancel = jest.fn();
    const endless = () => new Response(new ReadableStream({ cancel }), { headers: { 'Content-Type': 'video/mp2t' } });
    serve({ change: endless });
    await expect(prepareVideoPlayer('https://media.test/live/7.ts')).rejects.toMatchObject({ detail: { code: 'unsupported' } });
    await expect(prepareVideoPlayer('https://media.test/live/7', { type: 'mkv' })).rejects.toMatchObject({ detail: { code: 'unsupported' } });
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('when it cannot be played in pieces', async () => {
    engine(async () => undefined);
    await open();
    await expect(size()).resolves.toBe(SIZE);
    expect(ranges()).toEqual([FIRST, null]);
    expect(player!.getPlaybackPath!()).toMatchObject({ engine: 'native' });
  });

  it('when the app does not serve the engine', async () => {
    jest.mocked(MKVPlayer._openMedia).mockRejectedValue(new Error('no engine'));
    await open();
    await expect(size()).resolves.toBe(SIZE);
  });

  it('once, for an audio track that only FFmpeg can convert', async () => {
    let calls = 0;
    engine(async () => (calls++ ? undefined : 0));
    await open();
    await player!.initialize(video);
    await player!.switchAudioTrack('1');
    await player!.switchAudioTrack('0');
    expect(converts.mock.calls.map(([file]) => file.size)).toEqual([SIZE, SIZE]);
    expect(ranges()).toEqual([FIRST, null]);
    expect(player!.getPlaybackPath!()).toMatchObject({ engine: 'ffmpeg-remux' });
  });

  it('until the player is destroyed', async () => {
    engine(async () => undefined);
    let signal!: AbortSignal;
    await open();
    global.fetch = jest.fn((_url, init) => new Promise((_, reject) => {
      signal = init!.signal!;
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    const loading = player!.initialize(video);
    const failure = expect(loading).rejects.toMatchObject({ name: 'CancellationError' });
    await turn();
    player!.destroy();
    await failure;
    expect(signal.aborted).toBe(true);
    expect(media.close).toHaveBeenCalled();
  });
});

describe('errors', () => {
  it('are those of the server when it refuses the file', async () => {
    serve({ change: () => new Response('', { status: 404 }) });
    await expect(prepareVideoPlayer(URL_)).rejects.toMatchObject({ detail: { code: 'unavailable', httpStatus: 404 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    serve({ change: () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(prepareVideoPlayer(URL_)).rejects.toMatchObject({ detail: { code: 'unavailable', httpStatus: undefined } });
  });

  it('about the picture come before the rest of the file', async () => {
    engine(async () => { throw new PlaybackError('video_codec', 'decode', 'mkv'); });
    await open();
    await expect(player!.initialize(video)).rejects.toMatchObject({ detail: { code: 'video_codec' } });
    expect(ranges()).toEqual([FIRST]);
    expect(media.close).toHaveBeenCalled();
  });

  it('do not lead to a download that would fail as well', async () => {
    serve({ change: (_, call) => (call ? new Response('', { status: 403 }) : undefined) });
    engine(async () => { await media.source.read(2 * 1024 * 1024, 10).catch(() => {}); return undefined; });
    await open();
    await expect(player!.initialize(video)).rejects.toMatchObject({ detail: { code: 'authorization', httpStatus: 403 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(media.close).toHaveBeenCalled();
  });

  it('during playback say what the server said, in place of the error of the element', async () => {
    serve({ change: (_, call) => (call ? new Response('', { status: 403 }) : undefined) });
    await open();
    const report = jest.fn();
    const heard = jest.fn();
    player!.onPlaybackError!(report);
    await player!.initialize(video);
    video.addEventListener('error', heard);
    Object.defineProperty(video, 'error', { configurable: true, value: { code: 3 } });
    // The picture is at fault.
    video.dispatchEvent(new Event('error'));
    expect([heard.mock.calls.length, report.mock.calls.length]).toEqual([1, 0]);
    await media.source.read(2 * 1024 * 1024, 10).catch(() => {});
    video.dispatchEvent(new Event('error'));
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ code: 'authorization', httpStatus: 403 }));
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('a new address', () => {
  it('is asked for while the file plays', async () => {
    serve({ change: (_, call) => (call === 1 ? new Response('', { status: 403 }) : undefined) });
    const renewSource = jest.fn(async () => NEW);
    await open({ mediaId: 'film', renewSource });
    await player!.initialize(video);
    await expect(media.source.read(2 * 1024 * 1024, 10)).resolves.toHaveLength(10);
    expect(renewSource).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 'film', url: URL_ }));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([URL_, URL_, NEW]);
  });

  it('from the host is used from then on, also before playback and for a download', async () => {
    engine(async () => undefined);
    await open();
    await player!.renew!(NEW);
    await player!.initialize(video);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([URL_, NEW]);
  });
});

