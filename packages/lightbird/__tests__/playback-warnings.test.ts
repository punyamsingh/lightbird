import { MKVPlayer } from '../src/players/mkv-player';
import { watchPlayback } from '../src/support/watch-playback';
import { watchPlaybackWarnings, type PlaybackWarning } from '../src/utils/playback-warnings';
import { createVideoPlayer } from '../src/video-processor';
import type { WorkerOutbound } from '../src/workers/ffmpeg-worker';

jest.mock('../src/support/watch-playback', () => ({ watchPlayback: jest.fn().mockResolvedValue(undefined) }));

const LOGS = ['  Stream #0:0: Video: h264 (High), yuv420p, 1920x1080', '  Stream #0:1: Audio: ac3, 48000 Hz, 5.1'].join('\n');
const WARNING: PlaybackWarning = { code: 'audio_unsupported', message: 'No sound.', codec: 'ac3' };

let worker: { postMessage: jest.Mock; terminate: jest.Mock; onmessage?: (event: { data: WorkerOutbound }) => void };
let video: HTMLVideoElement;
let nextUrl = 0;

const watched = jest.mocked(watchPlayback);
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const requests = () => worker.postMessage.mock.calls.map(([message]) => message);
const reply = (message: Record<string, unknown>) =>
  worker.onmessage!({ data: { id: requests().at(-1).id, ...message } as WorkerOutbound });
/** The checks start with the first progress of playback. */
const progress = async () => {
  video.dispatchEvent(new Event('timeupdate'));
  await flush();
};

async function openNative(file = new File(['mkv'], 'film.mkv'), onWarning: jest.Mock | null = jest.fn()) {
  jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);
  const player = new MKVPlayer(file);
  if (onWarning) player.onPlaybackWarning(onWarning);
  await player.initialize(video);
  return { player, onWarning: onWarning! };
}

beforeEach(() => {
  watched.mockClear();
  worker = { postMessage: jest.fn(), terminate: jest.fn() };
  MKVPlayer._workerFactory = () => worker as unknown as Worker;
  // An app that does not serve the media engine. See mkv-engine.test.ts for the others.
  jest.spyOn(MKVPlayer, '_openMedia').mockRejectedValue(new Error('no engine'));
  URL.createObjectURL = jest.fn(() => `blob:${++nextUrl}`);
  URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  video = document.createElement('video');
});
afterEach(() => { jest.restoreAllMocks(); });

describe('MKVPlayer warnings', () => {
  it('checks a native file with its track description, once it plays', async () => {
    const { onWarning } = await openNative();
    reply({ type: 'PROBE_DONE', logs: LOGS });
    await flush();
    expect(watched).not.toHaveBeenCalled();

    await progress();
    expect(watched).toHaveBeenCalledTimes(1);
    expect(watched).toHaveBeenCalledWith(video, { logs: LOGS }, expect.any(AbortSignal), expect.any(Function));
    watched.mock.lastCall![3](WARNING);
    expect(onWarning.mock.calls).toEqual([[WARNING]]);
  });

  it('checks nothing when nobody listens', async () => {
    await openNative(undefined, null);
    reply({ type: 'PROBE_DONE', logs: LOGS });
    await flush();
    await progress();
    expect(watched).not.toHaveBeenCalled();
  });

  it('keeps monitoring playback if the mounted file cannot be read', async () => {
    const file = new File(['mkv'], 'film.mkv');
    const slice = jest.spyOn(file, 'slice');
    const { player } = await openNative(file);
    reply({ type: 'ERROR', error: 'failed' });
    await flush();
    await progress();

    expect(requests()).toEqual([{ id: expect.any(String), type: 'PROBE', payload: { file }, baseURL: 'http://localhost/ffmpeg' }]);
    expect(slice).not.toHaveBeenCalled();
    expect(watched).toHaveBeenCalledWith(video, { logs: undefined }, expect.anything(), expect.anything());
    expect(player.getAudioTracks()).toEqual([{ id: '0', name: 'Default Audio', lang: 'unknown' }]);
  });

  it('takes the warning back when another track replaces the audio', async () => {
    const { player, onWarning } = await openNative();
    reply({ type: 'PROBE_DONE', logs: LOGS });
    await flush();
    await progress();
    const [, , signal, report] = watched.mock.lastCall!;
    report(WARNING);

    const switched = player.switchAudioTrack('0');
    reply({ type: 'REMUX_DONE', data: new Uint8Array(), logs: LOGS });
    await switched;
    expect(onWarning).toHaveBeenLastCalledWith(null);
    expect(signal.aborted).toBe(true);
    await progress();
    expect(watched).toHaveBeenLastCalledWith(video, {}, expect.anything(), expect.anything());
  });

  it('does not judge the converted audio by the tracks of the original file', async () => {
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockImplementation(async (_url, _timeout, _signal, original) => !original);
    const player = new MKVPlayer(new File(['mkv'], 'film.mkv'));
    player.onPlaybackWarning(jest.fn());
    const ready = player.initialize(video);
    await flush();
    reply({ type: 'REMUX_DONE', data: new Uint8Array(), logs: LOGS });
    await ready;
    await progress();
    expect(watched).toHaveBeenCalledWith(video, {}, expect.anything(), expect.anything());
  });

  it('takes the warning back and stops when it is destroyed', async () => {
    const { player, onWarning } = await openNative();
    reply({ type: 'PROBE_DONE', logs: LOGS });
    await flush();
    await progress();
    const [, , signal, report] = watched.mock.lastCall!;
    report(WARNING);
    player.destroy();
    expect(signal.aborted).toBe(true);
    expect(onWarning.mock.calls).toEqual([[WARNING], [null]]);
  });

  it('starts no second probe for a file that is closed during the first', async () => {
    const { player } = await openNative();
    player.destroy();
    await flush();
    expect(requests()).toHaveLength(1);
    await progress();
    expect(watched).not.toHaveBeenCalled();
  });

  it('stops telling a listener that has unsubscribed', async () => {
    const { player } = await openNative();
    const late = jest.fn();
    player.onPlaybackWarning(late)();
    reply({ type: 'PROBE_DONE', logs: LOGS });
    await flush();
    await progress();
    watched.mock.lastCall![3](WARNING);
    expect(late).not.toHaveBeenCalled();
  });
});

describe('warnings of an address that the browser plays', () => {
  const warning: PlaybackWarning = { code: 'network_slow', message: 'Slow.' };

  it('reports a slow connection, and nothing any more once it is closed', async () => {
    const player = createVideoPlayer('https://example.com/film.mp4');
    const report = jest.fn();
    player.onPlaybackWarning!(report);
    await player.initialize(video);
    expect(video.src).toBe('https://example.com/film.mp4');
    await progress();
    expect(watched).toHaveBeenCalledWith(video, { network: true }, expect.any(AbortSignal), expect.any(Function));
    watched.mock.lastCall![3](warning);
    player.destroy();
    expect(report.mock.calls).toEqual([[warning], [null]]);
    expect(watched.mock.lastCall![2].aborted).toBe(true);
  });

  it('does not load the checks when nobody listens, or when it is closed before it plays', async () => {
    await createVideoPlayer('https://example.com/film.mp4').initialize(video);
    await progress();
    const player = createVideoPlayer('https://example.com/film.mp4', [], undefined, { requests: { rules: [] } });
    player.onPlaybackWarning!(jest.fn());
    const opening = player.initialize(video);
    player.destroy();
    await opening;
    await progress();
    expect(watched).not.toHaveBeenCalled();
  });
});

describe('watchPlaybackWarnings', () => {
  it('watches a video that was opened elsewhere, until it is told to stop', async () => {
    const controller = new AbortController();
    const report = jest.fn();
    watchPlaybackWarnings(video, report, { signal: controller.signal, network: true });
    await flush();
    expect(watched).not.toHaveBeenCalled();
    await progress();
    expect(watched).toHaveBeenCalledWith(video, { network: true, started: false }, expect.any(AbortSignal), expect.any(Function));
    watched.mock.lastCall![3]({ code: 'network_slow', message: 'Slow.' });
    controller.abort();
    expect(report.mock.calls.map(([warning]) => warning?.code)).toEqual(['network_slow', undefined]);
    await progress();
    expect(watched).toHaveBeenCalledTimes(1);
  });

  it('starts at once for a video that has played, as one that waits makes no progress', async () => {
    Object.defineProperty(video, 'played', { value: { length: 1, start: () => 0, end: () => 5 } });
    watchPlaybackWarnings(video, jest.fn(), { signal: new AbortController().signal, network: true });
    await flush();
    expect(watched).toHaveBeenCalledWith(video, { network: true, started: true }, expect.any(AbortSignal), expect.any(Function));
  });

  it('does nothing with a signal that has aborted', async () => {
    watchPlaybackWarnings(video, jest.fn(), { signal: AbortSignal.abort(), network: true });
    await progress();
    expect(watched).not.toHaveBeenCalled();
  });
});
