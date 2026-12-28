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

import { MKVPlayer, CancellationError, parseStreamInfo, canPlayNatively } from '../src/players/mkv-player';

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

/**
 * Start initialize, then resolve it immediately with a successful REMUX_DONE.
 * Returns the resolved player file.
 *
 * NOTE: We need to flush the canPlayNatively microtask (one await) before
 * postMessage is called, because initialize() awaits the native check first.
 */
async function initializeSuccess(
  player: MKVPlayer,
  videoEl: HTMLVideoElement,
  logs = DEFAULT_LOGS,
) {
  const initPromise = player.initialize(videoEl);
  // Flush the _canPlayNatively microtask so the FFmpeg path continues
  await Promise.resolve();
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
  // Default: native check always returns false so existing tests use the FFmpeg path
  jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(false);
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// parseStreamInfo
// ---------------------------------------------------------------------------

describe('parseStreamInfo', () => {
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
  // canPlayNatively receives a pre-created URL string — it does NOT call
  // URL.createObjectURL or URL.revokeObjectURL.

  it('resolves true when video fires canplay', async () => {
    const mockVideo = {
      oncanplay: null as (() => void) | null,
      onerror: null as (() => void) | null,
      src: '',
      preload: '',
      load: jest.fn(),
      removeAttribute: jest.fn(),
    };
    jest.spyOn(document, 'createElement').mockReturnValue(mockVideo as unknown as HTMLVideoElement);
    const revoke = jest.spyOn(URL, 'revokeObjectURL');

    const promise = canPlayNatively('blob:test-url', 1000);
    mockVideo.oncanplay?.();

    await expect(promise).resolves.toBe(true);
    // Must NOT revoke the URL (caller owns it)
    expect(revoke).not.toHaveBeenCalled();
  });

  it('resolves false when video fires error', async () => {
    const mockVideo = {
      oncanplay: null as (() => void) | null,
      onerror: null as (() => void) | null,
      src: '',
      preload: '',
      load: jest.fn(),
      removeAttribute: jest.fn(),
    };
    jest.spyOn(document, 'createElement').mockReturnValue(mockVideo as unknown as HTMLVideoElement);

    const promise = canPlayNatively('blob:test-url', 1000);
    mockVideo.onerror?.();

    await expect(promise).resolves.toBe(false);
  });

  it('resolves false after timeout', async () => {
    jest.useFakeTimers();
    const mockVideo = {
      oncanplay: null as (() => void) | null,
      onerror: null as (() => void) | null,
      src: '',
      preload: '',
      load: jest.fn(),
      removeAttribute: jest.fn(),
    };
    jest.spyOn(document, 'createElement').mockReturnValue(mockVideo as unknown as HTMLVideoElement);

    const promise = canPlayNatively('blob:test-url', 500);
    jest.advanceTimersByTime(600);

    await expect(promise).resolves.toBe(false);
    jest.useRealTimers();
  });

  it('sets preload to metadata and assigns src before load()', async () => {
    const mockVideo = {
      oncanplay: null as (() => void) | null,
      onerror: null as (() => void) | null,
      src: '',
      preload: '',
      load: jest.fn(),
      removeAttribute: jest.fn(),
    };
    jest.spyOn(document, 'createElement').mockReturnValue(mockVideo as unknown as HTMLVideoElement);

    const promise = canPlayNatively('blob:check-url', 1000);
    expect(mockVideo.preload).toBe('metadata');
    expect(mockVideo.src).toBe('blob:check-url');
    expect(mockVideo.load).toHaveBeenCalled();

    mockVideo.onerror?.();
    await promise;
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
    await Promise.resolve();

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

  it('forwards PROGRESS messages to the onProgress callback', () => {
    const onProgress = jest.fn();
    const player = new MKVPlayer(makeFile(), onProgress);

    // Trigger worker creation
    player['getWorker']();

    simulateWorkerMessage({ id: 'any', type: 'PROGRESS', progress: 0.5 });

    expect(onProgress).toHaveBeenCalledWith(0.5);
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

describe('MKVPlayer fallback (worker ERROR)', () => {
  it('falls back to native playback when the worker sends ERROR', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    await Promise.resolve(); // flush _canPlayNatively microtask
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id: msg.id, type: 'ERROR', error: 'FFmpeg failed' });

    await initPromise;

    expect(player.getAudioTracks()).toHaveLength(1);
    expect(player.getAudioTracks()[0].id).toBe('0');
    expect(player.getAudioTracks()[0].name).toBe('Default Audio');
  });

  it('getSubtitles returns empty array on fallback', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    await Promise.resolve(); // flush _canPlayNatively microtask
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id: msg.id, type: 'ERROR', error: 'fail' });

    await initPromise;
    expect(player.getSubtitles()).toEqual([]);
  });

  it('falls back to native playback when worker.onerror fires', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    await Promise.resolve(); // flush _canPlayNatively microtask — worker is now created

    // Simulate a fatal worker-level error (e.g. the Worker script failed to load)
    mockWorkerInstance.onerror?.(new ErrorEvent('error', { message: 'worker crashed' }));

    await initPromise; // should resolve via the catch/fallback path in initialize()

    expect(player.getAudioTracks()).toHaveLength(1);
    expect(player.getAudioTracks()[0].name).toBe('Default Audio');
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
    await Promise.resolve(); // flush canPlayNatively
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
    await Promise.resolve(); // flush canPlayNatively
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
    await Promise.resolve(); // flush canPlayNatively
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
    await Promise.resolve(); // flush microtask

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
    // Fallback path — subtitleTrackMap stays empty
    const initPromise = player.initialize(videoEl);
    await Promise.resolve(); // flush _canPlayNatively microtask
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id: msg.id, type: 'ERROR', error: 'fail' });
    await initPromise;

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
    await Promise.resolve(); // flush native check microtask → FFmpeg phase begins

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
    await Promise.resolve(); // flush native check → pendingOperations now populated

    expect(player['pendingOperations'].size).toBe(1);

    player.cancel();

    expect(player['pendingOperations'].size).toBe(0);
  });

  it('is a no-op when called before worker is created', () => {
    const player = new MKVPlayer(makeFile());
    expect(() => player.cancel()).not.toThrow();
  });

  it('does not reject with CancellationError when worker sends ERROR (fallback path)', async () => {
    const player = new MKVPlayer(makeFile());
    const videoEl = document.createElement('video');

    const initPromise = player.initialize(videoEl);
    await Promise.resolve(); // flush _canPlayNatively microtask
    const msg = mockWorkerInstance.postMessage.mock.calls[0][0];
    simulateWorkerMessage({ id: msg.id, type: 'ERROR', error: 'FFmpeg failed' });

    // Should resolve (fallback), not reject
    await expect(initPromise).resolves.toBeDefined();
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

    const remuxPromise = player['_remux'](2);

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
