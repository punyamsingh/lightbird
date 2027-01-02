// createFFmpegWorker is globally mocked via moduleNameMapper in jest.config.ts

// Prevent ESM parse error — @ffmpeg/* is transitively imported by mkv-player
jest.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: jest.fn().mockImplementation(() => ({
    load: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
    off: jest.fn(),
    exec: jest.fn().mockRejectedValue(new Error('ffmpeg not available in test')),
    writeFile: jest.fn().mockResolvedValue(undefined),
    readFile: jest.fn().mockResolvedValue(new Uint8Array()),
    deleteFile: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('@ffmpeg/util', () => ({
  toBlobURL: jest.fn().mockResolvedValue('blob:mock-url'),
  fetchFile: jest.fn().mockResolvedValue(new Uint8Array()),
}));

import { createVideoPlayer, prepareVideoPlayer } from '../src/video-processor';
import { MKVPlayer } from '../src/players/mkv-player';
import { HLSPlayer } from '../src/players/hls-player';

beforeEach(() => {
  // The MKV needs remuxing before the browser can present a frame.
  MKVPlayer._workerFactory = () => {
    const worker = {
      postMessage: jest.fn(({ id }) => {
        queueMicrotask(() => worker.onmessage?.(new MessageEvent('message', { data: {
          id,
          type: 'REMUX_DONE',
          data: new Uint8Array([0, 1, 2]),
          logs: '  Stream #0:0: Video: h264\n  Stream #0:1: Audio: aac',
        } })));
      }),
      onmessage: null as ((e: MessageEvent) => void) | null,
      onerror: null as ((e: ErrorEvent) => void) | null,
      terminate: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    return worker as unknown as Worker;
  };
  jest.spyOn(MKVPlayer, '_canPlayNatively').mockImplementation(
    async (_url, _timeout, _signal, confirmAudioOnly) => !confirmAudioOnly,
  );
});

afterEach(() => {
  MKVPlayer._workerFactory = null;
  jest.restoreAllMocks();
});

function makeFile(name: string, type = 'video/mp4'): File {
  return new File(['video-content'], name, { type });
}

describe('createVideoPlayer', () => {
  it('returns a player for mp4 files', () => {
    const player = createVideoPlayer(makeFile('video.mp4'));
    expect(player).toBeDefined();
  });

  it('returns a player for mkv files', () => {
    const player = createVideoPlayer(makeFile('video.mkv', 'video/x-matroska'));
    expect(player).toBeDefined();
  });

  it('falls back to a player for files with unknown extensions', () => {
    const player = createVideoPlayer(makeFile('video.unknown'));
    expect(player).toBeDefined();
  });

  it('exposes the VideoPlayer interface for mp4', () => {
    const player = createVideoPlayer(makeFile('video.mp4'));
    expect(typeof player.initialize).toBe('function');
    expect(typeof player.getAudioTracks).toBe('function');
    expect(typeof player.getSubtitles).toBe('function');
    expect(typeof player.switchAudioTrack).toBe('function');
    expect(typeof player.switchSubtitle).toBe('function');
    expect(typeof player.destroy).toBe('function');
  });

  it('exposes the VideoPlayer interface for mkv', () => {
    const player = createVideoPlayer(makeFile('video.mkv'));
    expect(typeof player.initialize).toBe('function');
    expect(typeof player.getAudioTracks).toBe('function');
    expect(typeof player.getSubtitles).toBe('function');
    expect(typeof player.switchAudioTrack).toBe('function');
    expect(typeof player.switchSubtitle).toBe('function');
    expect(typeof player.destroy).toBe('function');
  });

  it('mp4 player returns empty audio tracks (browser handles natively)', () => {
    const player = createVideoPlayer(makeFile('video.mp4'));
    expect(player.getAudioTracks()).toEqual([]);
  });

  it('mp4 player returns an array of subtitles', () => {
    const player = createVideoPlayer(makeFile('video.mp4'));
    expect(Array.isArray(player.getSubtitles())).toBe(true);
  });

  it('mkv player routes to MKVPlayer (audio track available after initialize)', async () => {
    const player = createVideoPlayer(makeFile('video.mkv'));
    const videoEl = document.createElement('video');
    await player.initialize(videoEl);
    expect(player.getAudioTracks()).toHaveLength(1);
    expect(player.getAudioTracks()[0].id).toBe('0');
  });

  it('unknown extension falls back to SimplePlayer (empty audio tracks)', () => {
    const player = createVideoPlayer(makeFile('video.xyz'));
    expect(player.getAudioTracks()).toEqual([]);
  });
});

describe('tracksReady', () => {
  it('SimplePlayer (MP4) does not expose tracksReady — tracks are ready synchronously after initialize()', () => {
    const player = createVideoPlayer(makeFile('video.mp4'));
    // SimplePlayer has no tracksReady property.
    // Callers guard with optional chaining (player.tracksReady?.then(...)) safely.
    expect(player.tracksReady).toBeUndefined();
  });

  it('MKVPlayer (MKV) exposes tracksReady as a Promise even before initialize()', () => {
    const player = createVideoPlayer(makeFile('video.mkv', 'video/x-matroska'));
    // MKVPlayer initialises tracksReady to Promise.resolve() in the class field
    expect(player.tracksReady).toBeInstanceOf(Promise);
  });

  it('MKVPlayer tracksReady resolves after initialize()', async () => {
    const player = createVideoPlayer(makeFile('video.mkv', 'video/x-matroska'));
    const videoEl = document.createElement('video');
    await player.initialize(videoEl);
    // In the test environment the worker is unavailable so the REMUX path hits
    // the catch block; tracksReady stays as the initial Promise.resolve().
    await expect(player.tracksReady).resolves.toBeUndefined();
  });

  it('player.tracksReady?.then() is safe on MP4 (undefined) and resolves for MKV', async () => {
    const mp4Player = createVideoPlayer(makeFile('video.mp4'));
    const mkvPlayer = createVideoPlayer(makeFile('video.mkv', 'video/x-matroska'));
    const videoEl = document.createElement('video');
    await mkvPlayer.initialize(videoEl);

    // MP4: optional chain short-circuits on undefined — no throw, returns undefined
    const mp4Result = await mp4Player.tracksReady?.then(() => 'resolved');
    expect(mp4Result).toBeUndefined();

    // MKV: optional chain runs .then() — resolves to the mapped value
    const mkvResult = await mkvPlayer.tracksReady?.then(() => 'resolved');
    expect(mkvResult).toBe('resolved');
  });
});

describe('createVideoPlayer — native playback with a request policy', () => {
  const URL = 'https://example.com/clip.mp4';
  const rule = { origins: ['https://example.com'] };

  it.each([
    ['include', 'use-credentials'],
    ['omit', 'anonymous'],
  ] as const)('maps the credentials %s to the element, and restores it', async (credentials, expected) => {
    const video = document.createElement('video');
    video.load = jest.fn();
    video.setAttribute('crossorigin', 'anonymous');
    const player = createVideoPlayer(URL, [], undefined, { requests: { rules: [{ ...rule, credentials }] } });
    await player.initialize(video);
    expect(video).toHaveAttribute('crossorigin', expected);
    expect(video).toHaveAttribute('src', URL);
    player.destroy();
    expect(video).toHaveAttribute('crossorigin', 'anonymous');
  });

  it('refuses a rule with headers, and leaves other origins to the browser', async () => {
    const video = document.createElement('video');
    const requests = { rules: [{ ...rule, headers: { Authorization: 'x' } }] };
    await expect(createVideoPlayer(URL, [], undefined, { requests }).initialize(video))
      .rejects.toMatchObject({ detail: { code: 'headers_unsupported' } });
    expect(video).not.toHaveAttribute('src');
    await createVideoPlayer('https://cdn.example.net/clip.mp4', [], undefined, { requests }).initialize(video);
    expect(video).toHaveAttribute('src', 'https://cdn.example.net/clip.mp4');
    expect(video).not.toHaveAttribute('crossorigin');
  });

  it('leaves the element alone when it is closed before the policy has loaded', async () => {
    const video = document.createElement('video');
    const player = createVideoPlayer(URL, [], undefined, { requests: { rules: [{ ...rule, credentials: 'include' }] } });
    const loading = player.initialize(video);
    player.destroy();
    await loading;
    expect(video).not.toHaveAttribute('src');
    expect(video).not.toHaveAttribute('crossorigin');
  });
});

describe('createVideoPlayer — HLS URL routing', () => {
  it('routes .m3u8 URL strings to HLSPlayer', () => {
    const player = createVideoPlayer('https://example.com/stream.m3u8');
    expect(player).toBeInstanceOf(HLSPlayer);
  });

  it('routes .m3u8 URLs with a query string to HLSPlayer', () => {
    const player = createVideoPlayer('https://cdn.example.com/master.m3u8?token=xyz');
    expect(player).toBeInstanceOf(HLSPlayer);
  });

  it('attaches a progressive URL without a discovery request', async () => {
    const url = 'https://example.com/video.mp4';
    const video = document.createElement('video');
    const player = await prepareVideoPlayer(url);
    await player.initialize(video);
    expect(video.src).toBe(url);
  });

  it('supports an explicit HLS type for an extensionless URL', async () => {
    const url = 'https://example.com/live/channel';
    expect(createVideoPlayer(url, [], undefined, { type: 'hls' })).toBeInstanceOf(HLSPlayer);
    await expect(prepareVideoPlayer(url, { type: 'hls' })).resolves.toBeInstanceOf(HLSPlayer);
  });

  it('discovers HLS when the URL and response MIME omit the format', async () => {
    const fetchBefore = global.fetch;
    const url = 'https://example.com/live/channel';
    const read = jest.fn()
      .mockResolvedValueOnce({ value: new TextEncoder().encode('#EXTM3U\n'), done: false })
      .mockResolvedValueOnce({ done: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, url, headers: { get: () => 'text/plain' },
      body: { getReader: () => ({ read, cancel: jest.fn().mockResolvedValue(undefined), releaseLock: jest.fn() }) },
    });
    try {
      await expect(prepareVideoPlayer(url)).resolves.toBeInstanceOf(HLSPlayer);
    } finally {
      global.fetch = fetchBefore;
    }
  });

  it('still routes File inputs through format detection (not HLS)', () => {
    const player = createVideoPlayer(makeFile('video.mp4'));
    expect(player).not.toBeInstanceOf(HLSPlayer);
  });
});
