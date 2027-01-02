// ---------------------------------------------------------------------------
// Worker mock — must be set up before importing MKVPlayer
// ---------------------------------------------------------------------------

import { readFileSync } from 'fs';
import { join } from 'path';
import type { WorkerOutbound } from '../src/workers/ffmpeg-worker';

let mockWorkerInstance: {
  postMessage: jest.Mock;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate: jest.Mock;
};

import { MKVPlayer, CancellationError, canPlayNatively } from '../src/players/mkv-player';
import { parseStreamInfo } from '../src/parsers/stream-info';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFile(name = 'test.mkv'): File {
  return new File(['mkv-content'], name, { type: 'video/x-matroska' });
}

/** Simulate a message arriving from the worker */
function simulateWorkerMessage(msg: WorkerOutbound) {
  mockWorkerInstance.onmessage?.({ data: msg } as MessageEvent);
}

/** Default logs for a successful probe */
const DEFAULT_LOGS = [
  '  Stream #0:0: Video: h264 (High), yuv420p, 1920x1080',
  '  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo',
  '  Stream #0:2(jpn): Audio: ac3, 48000 Hz, 5.1',
  '  Stream #0:3(eng): Subtitle: subrip',
].join('\n');

/**
 * What the worker really returns for REMUX: the header probe, the remux input
 * and the remux output in one log. Captured from FFmpeg.wasm 5.1.4 for a file
 * with two chapters, one video, two audio and two subtitle tracks (interleaved),
 * minus the banner's configuration and library lines.
 */
const REMUX_LOG = readFileSync(join(__dirname, 'fixtures/mkv-remux-log.txt'), 'utf8').replace(/\r\n/g, '\n');
/** The header probe alone, which is what PROBE returns on the native path. */
const PROBE_LOG = REMUX_LOG.slice(0, REMUX_LOG.lastIndexOf('ffmpeg version'));

/** Everything that is ready to run has run. */
const nextTurn = () => new Promise((resolve) => setTimeout(resolve));

/**
 * Start initialize, then resolve it immediately with a successful REMUX_DONE.
 * Returns the resolved player file.
 */
async function initializeSuccess(
  player: MKVPlayer,
  videoEl: HTMLVideoElement,
  logs = DEFAULT_LOGS,
) {
  const initPromise = player.initialize(videoEl);
  // The browser and the media engine are tried first.
  await nextTurn();
  const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
  simulateWorkerMessage({
    id: msg.id,
    type: 'REMUX_DONE',
    data: new Uint8Array([0, 1, 2, 3]),
    logs,
  });
  return initPromise;
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
  jest.clearAllMocks();
  mockWorkerInstance = {
    postMessage: jest.fn(),
    onmessage: null,
    onerror: null,
    terminate: jest.fn(),
  };
  // Set the worker factory to return our mock
  MKVPlayer._workerFactory = () => mockWorkerInstance as unknown as Worker;
  // An app that does not serve the media engine. See mkv-engine.test.ts for the others.
  jest.spyOn(MKVPlayer, '_openMedia').mockRejectedValue(new Error('no engine'));
  // Default: the input needs remuxing and the output can present a frame.
  jest.spyOn(MKVPlayer, '_canPlayNatively').mockImplementation(
    async (_url, _timeout, _signal, confirmAudioOnly) => !confirmAudioOnly,
  );
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// parseStreamInfo
// ---------------------------------------------------------------------------

describe('parseStreamInfo', () => {
  it('reads the tracks of a transport stream, which have an ID', () => {
    const { audioTracks } = parseStreamInfo([
      '  Stream #0:0[0x100]: Video: h264 (High), yuv420p, 1920x1080',
      '  Stream #0:1[0x101](eng): Audio: aac (LC), 48000 Hz, stereo',
      '  Stream #0:2[0x102]: Audio: ac3, 48000 Hz, 5.1',
    ].join('\n'));
    expect(audioTracks.map(({ lang }) => lang)).toEqual(['eng', undefined]);
  });

  it('returns empty arrays for empty log', () => {
    const result = parseStreamInfo('');
    expect(result.videoTracks).toEqual([]);
    expect(result.audioTracks).toEqual([]);
    expect(result.subtitleTracks).toEqual([]);
  });

  it('parses video, audio and subtitle streams', () => {
    const logs = [
      '  Stream #0:0: Video: h264 (High), yuv420p, 1920x1080',
      '  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo',
      '  Stream #0:2(jpn): Audio: ac3, 48000 Hz, 5.1',
      '  Stream #0:3(eng): Subtitle: subrip',
    ].join('\n');

    const result = parseStreamInfo(logs);
    expect(result.videoTracks).toHaveLength(1);
    expect(result.audioTracks).toHaveLength(2);
    expect(result.subtitleTracks).toHaveLength(1);
  });

  it('assigns sequential indices to audio tracks', () => {
    const logs = [
      '  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo',
      '  Stream #0:2(jpn): Audio: ac3, 48000 Hz, 5.1',
    ].join('\n');

    const { audioTracks } = parseStreamInfo(logs);
    expect(audioTracks[0].index).toBe(0);
    expect(audioTracks[1].index).toBe(1);
  });

  it('captures language codes', () => {
    const logs = '  Stream #0:1(fre): Audio: aac, stereo';
    const { audioTracks } = parseStreamInfo(logs);
    expect(audioTracks[0].lang).toBe('fre');
  });

  it('handles missing language gracefully', () => {
    const logs = '  Stream #0:1: Audio: aac, stereo';
    const { audioTracks } = parseStreamInfo(logs);
    expect(audioTracks[0].lang).toBeUndefined();
  });

  it('captures the embedded title from the stream metadata block', () => {
    const logs = [
      '  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo',
      '    Metadata:',
      '      title           : Director Commentary',
      '  Stream #0:2(jpn): Audio: ac3, 5.1',
    ].join('\n');

    const { audioTracks } = parseStreamInfo(logs);
    expect(audioTracks[0].title).toBe('Director Commentary');
    // The next stream resets the current-track tracker — no title leaks across.
    expect(audioTracks[1].title).toBeUndefined();
  });

  it('keeps the full title including commas (no truncation)', () => {
    const logs = [
      '  Stream #0:2(eng): Subtitle: subrip',
      '    Metadata:',
      '      title           : Signs, Songs & Captions',
    ].join('\n');

    const { subtitleTracks } = parseStreamInfo(logs);
    expect(subtitleTracks[0].title).toBe('Signs, Songs & Captions');
  });

  it('parses forced and default dispositions', () => {
    const logs = [
      '  Stream #0:1(eng): Audio: aac, stereo (default)',
      '  Stream #0:2(eng): Subtitle: subrip (forced)',
      '  Stream #0:3(jpn): Subtitle: subrip',
    ].join('\n');

    const { audioTracks, subtitleTracks } = parseStreamInfo(logs);
    expect(audioTracks[0].default).toBe(true);
    expect(subtitleTracks[0].forced).toBe(true);
    expect(subtitleTracks[1].forced).toBe(false);
  });

  it('does not leak attachment-stream metadata onto the preceding track', () => {
    const logs = [
      '  Stream #0:2(eng): Subtitle: subrip',
      '  Stream #0:3: Attachment: ttf',
      '    Metadata:',
      '      filename        : font.ttf',
      '      title           : SomeFont',
    ].join('\n');

    const { subtitleTracks } = parseStreamInfo(logs);
    expect(subtitleTracks[0].title).toBeUndefined();
  });

  it('counts only the input streams of one run in a combined remux log', () => {
    expect(REMUX_LOG.match(/^Input #0/gm)).toHaveLength(2);
    expect(REMUX_LOG.match(/^Output #0/gm)).toHaveLength(1);

    const result = parseStreamInfo(REMUX_LOG);
    expect(result.videoTracks.map((t) => t.codec)).toEqual(['h264']);
    expect(result.audioTracks.map((t) => [t.index, t.codec, t.lang, t.title])).toEqual([
      [0, 'mp3', 'eng', 'Main'],
      [1, 'mp3', 'jpn', 'Commentary'],
    ]);
    // The container title of the second listing must not land on the last track.
    expect(result.subtitleTracks.map((t) => [t.index, t.codec, t.lang, t.title])).toEqual([
      [0, 'subrip', 'eng', undefined],
      [1, 'subrip', 'jpn', undefined],
    ]);
  });

  it('reads the same streams from a probe, a remux run, and both together', () => {
    const remuxOnly = REMUX_LOG.slice(PROBE_LOG.length);
    expect(parseStreamInfo(PROBE_LOG)).toEqual(parseStreamInfo(REMUX_LOG));
    expect(parseStreamInfo(remuxOnly)).toEqual(parseStreamInfo(REMUX_LOG));
  });

  it('does not attach chapter titles to the preceding stream', () => {
    const logs = [
      '  Stream #0:2(eng): Subtitle: subrip',
      '  Chapter #0:0: start 0.000000, end 60.000000',
      '    Metadata:',
      '      title           : Intro',
    ].join('\n');

    const { subtitleTracks } = parseStreamInfo(logs);
    expect(subtitleTracks[0].title).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// VLC-style track naming
// ---------------------------------------------------------------------------

describe('VLC-style track naming', () => {
  it('uses full language names instead of raw ISO codes', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);

    // DEFAULT_LOGS: eng aac, jpn ac3, eng subrip
    expect(player.getAudioTracks()[0].name).toBe('Track 1 - [English]');
    expect(player.getAudioTracks()[1].name).toBe('Track 2 - [Japanese]');
    expect(player.getSubtitles()[0].name).toBe('Track 1 - [English]');
  });

  it('prefers the embedded title and marks forced subtitles', async () => {
    const logs = [
      '  Stream #0:0: Video: h264, 1920x1080',
      '  Stream #0:1(eng): Audio: aac, stereo',
      '    Metadata:',
      '      title           : Commentary',
      '  Stream #0:2(eng): Subtitle: subrip (forced)',
    ].join('\n');

    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl, logs);

    expect(player.getAudioTracks()[0].name).toBe('Commentary - [English]');
    expect(player.getSubtitles()[0].name).toBe('Track 1 - [English] [Forced]');
  });

  it('omits the language suffix when the code is undetermined', async () => {
    const logs = [
      '  Stream #0:0: Video: h264, 1920x1080',
      '  Stream #0:1(und): Audio: aac, stereo',
    ].join('\n');

    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl, logs);

    expect(player.getAudioTracks()[0].name).toBe('Track 1');
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — static helpers
// ---------------------------------------------------------------------------

describe('MKVPlayer.isCompatible', () => {
  it('returns true for .mkv files', () => {
    expect(MKVPlayer.isCompatible(makeFile('movie.mkv'))).toBe(true);
  });

  it('returns false for non-mkv files', () => {
    expect(MKVPlayer.isCompatible(makeFile('movie.mp4'))).toBe(false);
    expect(MKVPlayer.isCompatible(makeFile('movie.avi'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// canPlayNatively()
// ---------------------------------------------------------------------------

describe('canPlayNatively()', () => {
  function probe({ width = 320, readyState = 2, modern = false } = {}) {
    const video = document.createElement('video');
    const request = jest.fn().mockReturnValue(1);
    const cancel = jest.fn();
    Object.defineProperties(video, {
      videoWidth: { value: width },
      videoHeight: { value: width ? 180 : 0 },
      readyState: { value: readyState },
      requestVideoFrameCallback: { value: modern ? request : undefined },
      cancelVideoFrameCallback: { value: cancel },
    });
    jest.spyOn(video, 'load').mockImplementation(() => {});
    jest.spyOn(document, 'createElement').mockReturnValue(video);
    return { video, request, cancel };
  }

  it('waits for a presented frame in browsers with frame callbacks', async () => {
    const { video, request } = probe({ modern: true });
    const revoke = jest.spyOn(URL, 'revokeObjectURL');
    const promise = canPlayNatively('blob:test-url', 1000);
    video.dispatchEvent(new Event('loadeddata'));
    video.dispatchEvent(new Event('canplay'));
    expect(video.src).toBe('blob:test-url');
    expect(video.paused).toBe(true);
    expect(video.preload).toBe('auto');
    request.mock.calls[0][0](0, { width: 320, height: 180 });
    await expect(promise).resolves.toBe(true);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('accepts current frame data with video dimensions on older browsers', async () => {
    const { video } = probe();
    const promise = canPlayNatively('blob:test-url', 1000);
    video.dispatchEvent(new Event('loadeddata'));
    await expect(promise).resolves.toBe(true);
  });

  it.each([{ width: 0 }, { readyState: 1 }])('rejects insufficient frame evidence %o', async options => {
    jest.useFakeTimers();
    try {
      const { video } = probe(options);
      const promise = canPlayNatively('blob:test-url', 500);
      video.dispatchEvent(new Event('loadeddata'));
      video.dispatchEvent(new Event('canplay'));
      jest.advanceTimersByTime(500);
      await expect(promise).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('accepts playable audio after confirming that the file is audio-only', async () => {
    const { video } = probe({ width: 0, modern: true });
    const confirm = jest.fn().mockResolvedValue(true);
    const promise = canPlayNatively('blob:test-url', 1000, undefined, confirm);
    video.dispatchEvent(new Event('canplay'));
    await expect(promise).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('waits for audio-only confirmation after the video frame deadline', async () => {
    jest.useFakeTimers();
    try {
      const { video } = probe({ width: 0, modern: true });
      let confirm!: (audioOnly: boolean) => void;
      const promise = canPlayNatively('blob:test-url', 500, undefined,
        () => new Promise(resolve => { confirm = resolve; }));
      video.dispatchEvent(new Event('canplay'));
      jest.advanceTimersByTime(1000);
      expect(video.hasAttribute('src')).toBe(true);
      confirm(true);
      await expect(promise).resolves.toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([0, 320])('handles canplay after the frame deadline with width %i', async width => {
    jest.useFakeTimers();
    try {
      const { video, request } = probe({ width, modern: true });
      const confirm = jest.fn().mockResolvedValue(true);
      const promise = canPlayNatively('blob:test-url', 500, undefined, confirm);
      jest.advanceTimersByTime(501);
      request.mock.calls[0][0](0, { width: 320, height: 180 });
      video.dispatchEvent(new Event('canplay'));
      await expect(promise).resolves.toBe(width === 0);
      expect(confirm).toHaveBeenCalledTimes(width === 0 ? 1 : 0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops if the audio-only metadata wait expires', async () => {
    jest.useFakeTimers();
    try {
      const { video } = probe({ width: 0, modern: true });
      const promise = canPlayNatively('blob:test-url', 500, undefined, () => new Promise(() => {}));
      const failure = expect(promise).rejects.toThrow('Timed out reading MKV tracks');
      video.dispatchEvent(new Event('canplay'));
      jest.advanceTimersByTime(15_000);
      await failure;
      expect(video.hasAttribute('src')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('cleans up the probe immediately on abort', async () => {
    const { video, request, cancel } = probe({ modern: true });
    const controller = new AbortController();
    const promise = canPlayNatively('blob:test-url', 1000, controller.signal);
    controller.abort();
    expect(video.hasAttribute('src')).toBe(false);
    expect(cancel).toHaveBeenCalledWith(1);
    request.mock.calls[0][0](0, { width: 320, height: 180 });
    await expect(promise).resolves.toBe(false);
  });

  it('resolves false when the browser reports a media error', async () => {
    const { video } = probe();
    const promise = canPlayNatively('blob:test-url', 1000);
    video.dispatchEvent(new Event('error'));
    await expect(promise).resolves.toBe(false);
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — worker integration
// ---------------------------------------------------------------------------

describe('MKVPlayer worker integration', () => {
  it('posts a REMUX message to the worker on initialize', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    // Flush the _canPlayNatively microtask before checking postMessage
    await nextTurn();

    expect(mockWorkerInstance.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'REMUX' }),
    );

    // Resolve initialize
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({
      id: msg.id,
      type: 'REMUX_DONE',
      data: new Uint8Array([0, 1, 2]),
      logs: '  Stream #0:0: Video: h264\n  Stream #0:1(eng): Audio: aac, stereo',
    });

    await initPromise;
    expect(player.getAudioTracks()).toHaveLength(1);
  });

  it('forwards progress for live operations and ignores late worker events', async () => {
    const onProgress = jest.fn();
    const player = new MKVPlayer(makeFile(), onProgress);

    const load = player.initialize(document.createElement('video'));
    await nextTurn();
    const [{ id }] = mockWorkerInstance.postMessage.mock.calls[0];
    simulateWorkerMessage({ id, type: 'PROGRESS', progress: 0.5 });
    player.destroy();
    simulateWorkerMessage({ id, type: 'PROGRESS', progress: 0.8 });

    await expect(load).rejects.toBeInstanceOf(CancellationError);
    expect(mockWorkerInstance.terminate).toHaveBeenCalledTimes(1);
    expect(onProgress.mock.calls).toEqual([[0.5]]);
  });

  it('calls worker.terminate() on destroy()', () => {
    const player = new MKVPlayer(makeFile());
    // Trigger lazy worker creation
    player['getWorker']();
    player.destroy();

    expect(mockWorkerInstance.terminate).toHaveBeenCalledTimes(1);
  });

  it('calls onProgress(1) after successful initialize', async () => {
    const onProgress = jest.fn();
    const player = new MKVPlayer(makeFile(), onProgress);
    const videoEl = document.createElement('video');

    await initializeSuccess(player, videoEl);

    expect(onProgress).toHaveBeenCalledWith(1);
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — fallback path
// ---------------------------------------------------------------------------

describe('MKVPlayer rejected input', () => {
  it('reports a safe worker error when no remux is produced', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    const initPromise = player.initialize(videoEl);
    const failure = expect(initPromise).rejects.toMatchObject({
      name: 'PlaybackError', detail: { code: 'worker_asset', stage: 'worker', backend: 'mkv' },
    });
    await nextTurn();
    const { id } = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id, type: 'ERROR', code: 'worker_asset', error: 'FFmpeg failed at https://private.example/key' });
    await failure;
    expect(videoEl.hasAttribute('src')).toBe(false);
  });

  it('passes on which FFmpeg file is missing', async () => {
    const initPromise = new MKVPlayer(makeFile()).initialize(document.createElement('video'));
    const asset = { file: 'ffmpeg-core.wasm', problem: 'missing', message: 'No ffmpeg-core.wasm.' };
    const failure = expect(initPromise).rejects.toMatchObject({ message: asset.message, detail: { code: 'worker_asset', asset } });
    await nextTurn();
    const { id, baseURL } = mockWorkerInstance.postMessage.mock.calls[0][0];
    expect(baseURL).toBe('http://localhost/ffmpeg');
    simulateWorkerMessage({ id, type: 'ERROR', code: 'worker_asset', error: asset.message, asset });
    await failure;
  });

  it('does not accept an MKV as audio-only when a video header has a regional language tag', async () => {
    const probe = jest.spyOn(MKVPlayer, '_canPlayNatively');
    probe.mockImplementationOnce(async (_url, _timeout, _signal, confirmAudioOnly) => confirmAudioOnly!());
    probe.mockResolvedValueOnce(false);
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    const init = player.initialize(videoEl);
    const failure = expect(init).rejects.toMatchObject({ name: 'PlaybackError', detail: { code: 'video_codec' } });
    const logs = '  Stream #0:0(en-US): Video: mpeg4\n  Stream #0:1(eng): Audio: aac';
    await new Promise(resolve => setTimeout(resolve, 0));
    simulateWorkerMessage({ id: mockWorkerInstance.postMessage.mock.calls[0][0].id, type: 'PROBE_DONE', logs });
    await new Promise(resolve => setTimeout(resolve, 0));
    const remux = mockWorkerInstance.postMessage.mock.calls[1][0];
    expect(remux.type).toBe('REMUX');
    simulateWorkerMessage({ id: remux.id, type: 'REMUX_DONE', data: new Uint8Array([0]), logs });
    await failure;
    expect(videoEl.hasAttribute('src')).toBe(false);
  });

  it('revokes a remux URL that cannot present a frame', async () => {
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(false);
    const revoke = jest.spyOn(URL, 'revokeObjectURL');
    jest.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:input').mockReturnValueOnce('blob:remux');
    const videoEl = document.createElement('video');
    const onProgress = jest.fn();
    const player = new MKVPlayer(makeFile(), onProgress);
    await expect(initializeSuccess(player, videoEl)).rejects.toMatchObject({ name: 'PlaybackError', detail: { code: 'video_codec' } });
    expect(revoke).toHaveBeenCalledWith('blob:input');
    expect(revoke).toHaveBeenCalledWith('blob:remux');
    expect(videoEl.hasAttribute('src')).toBe(false);
    expect(onProgress).not.toHaveBeenCalledWith(1);
  });

  it('does not attach a verified remux after replacement', async () => {
    let finishRemux!: (ready: boolean) => void;
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValueOnce(false).mockImplementationOnce(
      () => new Promise(resolve => { finishRemux = resolve; }),
    );
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    const init = initializeSuccess(player, videoEl);
    await nextTurn();
    await nextTurn();
    const failure = expect(init).rejects.toBeInstanceOf(CancellationError);
    player.destroy();
    videoEl.src = 'blob:replacement';
    finishRemux(true);
    await failure;
    expect(videoEl.src).toBe('blob:replacement');
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — successful probe and remux
// ---------------------------------------------------------------------------

describe('MKVPlayer with successful REMUX_DONE', () => {
  it('populates audio tracks from logs', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);

    const tracks = player.getAudioTracks();
    expect(tracks.length).toBeGreaterThanOrEqual(1);
  });

  it('exposes embedded subtitle track metadata', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);

    const subs = player.getSubtitles();
    expect(subs).toHaveLength(1);
    expect(subs[0].type).toBe('embedded');
    expect(subs[0].lang).toBe('eng');
  });

  it('lists each track and chapter of a real remux log once', async () => {
    const player = new MKVPlayer(makeFile());
    await initializeSuccess(player, document.createElement('video'), REMUX_LOG);

    expect(player.getAudioTracks().map((t) => t.name)).toEqual([
      'Main - [English]',
      'Commentary - [Japanese]',
    ]);
    expect(player.getSubtitles().map((t) => t.name)).toEqual([
      'Track 1 - [English]',
      'Track 2 - [Japanese]',
    ]);
    expect(player.getChapters()).toEqual([
      { index: 0, title: 'Intro', startTime: 0, endTime: 2 },
      { index: 1, title: 'End', startTime: 2, endTime: 4 },
    ]);
  });

  it('does not end the last chapter at the duration of the video that was open', async () => {
    const videoEl = document.createElement('video');
    Object.defineProperty(videoEl, 'duration', { value: 1 });
    const player = new MKVPlayer(makeFile());
    await initializeSuccess(player, videoEl, REMUX_LOG);

    expect(player.getChapters()[1]).toMatchObject({ startTime: 2, endTime: 4 });
  });

  it('clears the audio selection for a video-only remux and rejects explicit track 0', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    const revoke = jest.spyOn(URL, 'revokeObjectURL');
    jest.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:input').mockReturnValueOnce('blob:video-only');
    await initializeSuccess(player, videoEl, '  Stream #0:0: Video: h264');

    expect(player.getAudioTracks()).toEqual([]);
    expect(player.getActiveAudioTrack()).toBe('-1');
    expect(videoEl.src).toBe('blob:video-only');
    const switched = player.switchAudioTrack('0');
    const request = mockWorkerInstance.postMessage.mock.calls.at(-1)[0];
    expect(request).toMatchObject({ type: 'REMUX', payload: { audioTrackIndex: 0, requireAudio: true } });
    simulateWorkerMessage({ id: request.id, type: 'ERROR', error: 'No audio track 0', code: 'INVALID_AUDIO_TRACK' });
    await expect(switched).rejects.toBeInstanceOf(RangeError);
    expect(videoEl.src).toBe('blob:video-only');
    expect(player.getActiveAudioTrack()).toBe('-1');

    player.destroy();
    expect(revoke).toHaveBeenCalledWith('blob:input');
    expect(revoke).toHaveBeenCalledWith('blob:video-only');
    expect(mockWorkerInstance.terminate).toHaveBeenCalledTimes(1);
  });

  it('keeps the previous audio selection after an invalid track switch', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl, REMUX_LOG);
    const previousSource = videoEl.src;

    await expect(player.switchAudioTrack('1x')).rejects.toBeInstanceOf(RangeError);
    expect(mockWorkerInstance.postMessage).toHaveBeenCalledTimes(1);

    const switched = player.switchAudioTrack('2');
    const request = mockWorkerInstance.postMessage.mock.calls.at(-1)[0];
    simulateWorkerMessage({ id: request.id, type: 'ERROR', error: 'No audio track 2', code: 'INVALID_AUDIO_TRACK' });
    await expect(switched).rejects.toBeInstanceOf(RangeError);
    expect(player.getActiveAudioTrack()).toBe('0');
    expect(videoEl.src).toBe(previousSource);
  });

  it('keeps the newest track when an earlier audio remux finishes late', async () => {
    const player = new MKVPlayer(makeFile());
    const video = document.createElement('video');
    await initializeSuccess(player, video, REMUX_LOG);
    const oldSwitch = player.switchAudioTrack('1');
    const [{ id }] = mockWorkerInstance.postMessage.mock.calls.at(-1);
    await player.switchAudioTrack('0');
    const currentSource = video.src;
    simulateWorkerMessage({ id, type: 'REMUX_DONE', data: new Uint8Array(), logs: '' });
    await oldSwitch;
    expect(video.src).toBe(currentSource);
    expect(player.getActiveAudioTrack()).toBe('0');
  });

  it('asks FFmpeg for the stream of the listed track when switching', async () => {
    const player = new MKVPlayer(makeFile());
    await initializeSuccess(player, document.createElement('video'), REMUX_LOG);
    const lastRequest = () => mockWorkerInstance.postMessage.mock.calls.at(-1)[0];

    // Track 0 is the initial remux, which must be the stream listed first.
    expect(lastRequest()).toMatchObject({ type: 'REMUX', payload: { audioTrackIndex: 0 } });

    const switched = player.switchAudioTrack(player.getAudioTracks()[1].id);
    expect(lastRequest()).toMatchObject({ type: 'REMUX', payload: { audioTrackIndex: 1, requireAudio: true } });
    simulateWorkerMessage({ id: lastRequest().id, type: 'REMUX_DONE', data: new Uint8Array(), logs: '' });
    await switched;

    for (const [index, { id }] of player.getSubtitles().entries()) {
      const extracted = player.switchSubtitle(id);
      expect(lastRequest()).toMatchObject({ type: 'EXTRACT_SUBTITLE', payload: { trackIndex: index } });
      simulateWorkerMessage({ id: lastRequest().id, type: 'EXTRACT_SUBTITLE_DONE', srtText: '' });
      await extracted;
    }
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — native path (canPlayNatively returns true)
// ---------------------------------------------------------------------------

describe('MKVPlayer.initialize() native path', () => {
  it('clears the provisional track when the native source probes as video-only', async () => {
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);
    const player = new MKVPlayer(makeFile());
    const result = await player.initialize(document.createElement('video'));
    const [{ id }] = mockWorkerInstance.postMessage.mock.calls[0];
    simulateWorkerMessage({ id, type: 'PROBE_DONE', logs: '  Stream #0:0: Video: h264' });
    await player.tracksReady;

    expect(result.audioTracks).toEqual([]);
    expect(result.activeAudioTrack).toBe('-1');
  });

  it('returns immediately and discovers tracks via background PROBE', async () => {
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);
    jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:probe-url');
    const revoke = jest.spyOn(URL, 'revokeObjectURL');

    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    // initialize() must resolve without waiting for the probe
    const initPromise = player.initialize(videoEl);
    await nextTurn(); // flush canPlayNatively
    const result = await initPromise; // resolves before probe completes

    expect(videoEl.src).toContain('blob:probe-url');
    expect(revoke).not.toHaveBeenCalledWith('blob:probe-url');
    // Defaults while probe is still in flight
    expect(result.audioTracks).toHaveLength(1);
    expect(result.subtitleTracks).toHaveLength(0);

    // Resolve the background probe — tracksReady fulfils with real track data
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    expect(msg.type).toBe('PROBE');
    simulateWorkerMessage({ id: msg.id, type: 'PROBE_DONE', logs: DEFAULT_LOGS });
    await player.tracksReady;

    expect(player.getAudioTracks()).toHaveLength(2); // eng aac + jpn ac3
    expect(player.getSubtitles()).toHaveLength(1);
  });

  it('fills the chapters from the background PROBE', async () => {
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);

    const player = new MKVPlayer(makeFile());
    await player.initialize(document.createElement('video'));
    expect(player.getChapters()).toEqual([]);

    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id: msg.id, type: 'PROBE_DONE', logs: PROBE_LOG });
    await player.tracksReady;

    expect(player.getChapters()).toEqual([
      { index: 0, title: 'Intro', startTime: 0, endTime: 2 },
      { index: 1, title: 'End', startTime: 2, endTime: 4 },
    ]);
  });

  it('calls onProgress(1) before probe completes (playback starts immediately)', async () => {
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);
    const onProgress = jest.fn();
    const player = new MKVPlayer(makeFile(), onProgress);
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    await nextTurn(); // flush canPlayNatively
    await initPromise;

    // onProgress(1) fires immediately, not waiting for the probe
    expect(onProgress).toHaveBeenCalledWith(1);
    expect(onProgress).toHaveBeenCalledTimes(1);

    // Clean up: resolve probe so no pending operation is left
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id: msg.id, type: 'PROBE_DONE', logs: DEFAULT_LOGS });
    await player.tracksReady;
  });

  it('falls back to default audio track when native-path probe fails', async () => {
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);
    jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:probe-url');

    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    await nextTurn(); // flush canPlayNatively
    const result = await initPromise; // returns immediately

    expect(videoEl.src).toContain('blob:probe-url');

    // Simulate probe failure
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id: msg.id, type: 'ERROR', error: 'probe failed' });
    await player.tracksReady;

    // result is a live reference to playerFile — fallback is applied in-place
    expect(result.audioTracks).toEqual([{ id: '0', name: 'Default Audio', lang: 'unknown' }]);
    expect(result.subtitleTracks).toHaveLength(0);
  });

  it('revokes probeUrl and proceeds to FFmpeg when canPlayNatively returns false', async () => {
    // _canPlayNatively is already mocked to false in beforeEach
    const probeUrl = 'blob:probe-url';
    jest.spyOn(URL, 'createObjectURL').mockReturnValue(probeUrl);
    const revoke = jest.spyOn(URL, 'revokeObjectURL');

    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    // Start but don't await — check state after native check resolves
    player.initialize(videoEl).catch(() => {});
    await nextTurn(); // flush microtask

    expect(revoke).toHaveBeenCalledWith(probeUrl);
    expect(mockWorkerInstance.postMessage).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — lifecycle edge cases
// ---------------------------------------------------------------------------

describe('MKVPlayer lifecycle', () => {
  it('destroy does not throw when called before initialize', () => {
    const player = new MKVPlayer(makeFile());
    expect(() => player.destroy()).not.toThrow();
  });

  it('destroy does not throw when called multiple times', () => {
    const player = new MKVPlayer(makeFile());
    player['getWorker']();
    expect(() => {
      player.destroy();
      player.destroy();
    }).not.toThrow();
  });

  it('switchAudioTrack is a no-op if videoElement is not set', async () => {
    const player = new MKVPlayer(makeFile());
    await expect(player.switchAudioTrack('1')).resolves.toBeUndefined();
  });

  it('switchSubtitle with "-1" does nothing', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);
    await expect(player.switchSubtitle('-1')).resolves.toBeUndefined();
  });

  it('switchSubtitle with unknown id (not in track map) does nothing', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl, '  Stream #0:0: Video: h264');
    await expect(player.switchSubtitle('99')).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — cancellation
// ---------------------------------------------------------------------------

describe('MKVPlayer cancellation', () => {
  it('rejects with CancellationError when cancel() is called during native check phase', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    // Start initialize (don't await — cancel before native check resolves)
    const initPromise = player.initialize(videoEl);

    player.cancel();

    await expect(initPromise).rejects.toBeInstanceOf(CancellationError);
    // Worker was never created because cancel was called before the FFmpeg phase
    expect(mockWorkerInstance.terminate).not.toHaveBeenCalled();
  });

  it('terminates worker and rejects with CancellationError on cancel() during FFmpeg phase', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    await nextTurn(); // flush native check microtask → FFmpeg phase begins

    // Worker should now exist
    expect(mockWorkerInstance.postMessage).toHaveBeenCalled();

    player.cancel();

    await expect(initPromise).rejects.toBeInstanceOf(CancellationError);
    expect(mockWorkerInstance.terminate).toHaveBeenCalledTimes(1);
  });

  it('clears pendingOperations after cancel() during FFmpeg phase', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    player.initialize(videoEl).catch(() => {});
    await nextTurn(); // flush native check → pendingOperations now populated

    expect(player['pendingOperations'].size).toBe(1);

    player.cancel();

    expect(player['pendingOperations'].size).toBe(0);
  });

  it('is a no-op when called before worker is created', () => {
    const player = new MKVPlayer(makeFile());
    expect(() => player.cancel()).not.toThrow();
  });

});

// ---------------------------------------------------------------------------
// MKVPlayer — remux cache
// ---------------------------------------------------------------------------

describe('MKVPlayer remux cache', () => {
  it('does not call FFmpeg again when switching back to a cached track', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);

    // inject a pre-cached URL for track 1
    player['remuxCache'].set(1, 'blob:cached-track-1');
    mockWorkerInstance.postMessage.mockClear();

    // switchAudioTrack should return the cached URL without hitting the worker
    await player.switchAudioTrack('1');

    expect(mockWorkerInstance.postMessage).not.toHaveBeenCalled();
    expect(videoEl.src).toBe('blob:cached-track-1');
  });

  it('does not move the next video when it replaces a track that was still loading', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);
    player['remuxCache'].set(1, 'blob:cached-track-1');
    videoEl.currentTime = 42;
    await player.switchAudioTrack('1');

    player.destroy();
    videoEl.src = 'blob:next-video';
    videoEl.currentTime = 0;
    videoEl.dispatchEvent(new Event('loadedmetadata'));

    expect(videoEl.currentTime).toBe(0);
  });

  it('returns to the position once the switched track has loaded', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);
    player['remuxCache'].set(1, 'blob:cached-track-1');
    videoEl.currentTime = 42;
    await player.switchAudioTrack('1');

    videoEl.currentTime = 0;
    videoEl.dispatchEvent(new Event('loadedmetadata'));

    expect(videoEl.currentTime).toBe(42);
  });

  it('stores result in remuxCache after a fresh FFmpeg remux', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);

    jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fresh-track-2');
    const cacheSpy = jest.spyOn(player['remuxCache'], 'set');

    const remuxPromise = player['remux'](2, new AbortController().signal);

    const msg = mockWorkerInstance.postMessage.mock.calls[mockWorkerInstance.postMessage.mock.calls.length - 1][0];
    simulateWorkerMessage({
      id: msg.id,
      type: 'REMUX_DONE',
      data: new Uint8Array([0]),
      logs: '',
    });

    await remuxPromise;

    expect(cacheSpy).toHaveBeenCalledWith(2, 'blob:fresh-track-2');
    cacheSpy.mockRestore();
  });

  it('does not call FFmpeg for track 0 when switching back after initialize', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');
    await initializeSuccess(player, videoEl);

    // initialize() should have stored track 0 in the cache
    expect(player['remuxCache'].has(0)).toBe(true);

    mockWorkerInstance.postMessage.mockClear();
    await player.switchAudioTrack('0');

    // No new worker message — served from cache
    expect(mockWorkerInstance.postMessage).not.toHaveBeenCalled();
  });

  it('revokes all cached URLs on destroy()', () => {
    const revoke = jest.spyOn(URL, 'revokeObjectURL');
    const player = new MKVPlayer(makeFile());
    player['remuxCache'].set(0, 'blob:track-0');
    player['remuxCache'].set(1, 'blob:track-1');

    player.destroy();

    expect(revoke).toHaveBeenCalledWith('blob:track-0');
    expect(revoke).toHaveBeenCalledWith('blob:track-1');
  });
});

// ---------------------------------------------------------------------------
// MKVPlayer — subtitle blob URL cleanup
// ---------------------------------------------------------------------------

describe('subtitle blob URL cleanup', () => {
  const revokeObjectURL = jest.fn();
  let originalRevoke: typeof URL.revokeObjectURL;

  beforeAll(() => {
    originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, writable: true });
  });

  afterAll(() => {
    Object.defineProperty(URL, 'revokeObjectURL', { value: originalRevoke, writable: true });
  });

  beforeEach(() => {
    revokeObjectURL.mockClear();
  });

  it('tracks and revokes subtitle blob URLs on destroy', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    // Initialize with a subtitle track in the logs
    const logsWithSub = [
      '  Stream #0:0: Video: h264, 1920x1080',
      '  Stream #0:1(eng): Audio: aac, stereo',
      '  Stream #0:2(eng): Subtitle: subrip',
    ].join('\n');
    await initializeSuccess(player, videoEl, logsWithSub);

    // Mock createObjectURL for the subtitle blob
    jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:subtitle-url');

    // Patch _extractSubtitle to avoid a second worker round-trip
    (player as unknown as { _extractSubtitle: jest.Mock })._extractSubtitle =
      jest.fn().mockResolvedValue('1\n00:00:00,000 --> 00:00:01,000\nHello\n');

    await player.switchSubtitle('0');
    player.destroy();

    expect(revokeObjectURL).toHaveBeenCalledWith('blob:subtitle-url');
  });
});
