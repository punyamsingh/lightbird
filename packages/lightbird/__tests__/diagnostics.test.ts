import { PlaybackDiagnostics, type DiagnosticsEvent, type PlaybackPath } from '../src/diagnostics';
import { PlaybackError, type PlaybackErrorDetail } from '../src/utils/playback-error';

type Frame = { width: number; height: number };

/** A video element whose media state the test sets, because jsdom plays nothing. */
function fakeVideo({ frames = true, quality = true } = {}) {
  const video = document.createElement('video');
  const state = {
    currentTime: 0, paused: false, seeking: false, videoWidth: 320, videoHeight: 180,
    buffered: [] as Array<[number, number]>, error: null as { code: number } | null,
    frames: { totalVideoFrames: 0, droppedVideoFrames: 0 },
  };
  for (const key of ['currentTime', 'paused', 'seeking', 'videoWidth', 'videoHeight', 'error'] as const) {
    Object.defineProperty(video, key, { get: () => state[key] });
  }
  Object.defineProperty(video, 'buffered', { get: () => ({
    length: state.buffered.length,
    start: (i: number) => state.buffered[i][0],
    end: (i: number) => state.buffered[i][1],
  }) });
  let callback: ((now: number, frame: Frame) => void) | undefined;
  const cancel = jest.fn();
  Object.assign(video, {
    getVideoPlaybackQuality: quality ? () => state.frames : undefined,
    requestVideoFrameCallback: frames ? (next: typeof callback) => { callback = next; return 7; } : undefined,
    cancelVideoFrameCallback: cancel,
  });
  return {
    video, state, cancel,
    fire: (...types: string[]) => types.forEach(type => video.dispatchEvent(new Event(type))),
    present: () => { const now = callback; callback = undefined; now?.(0, { width: 320, height: 180 }); },
  };
}

const wait = (ms: number) => jest.advanceTimersByTime(ms);
const types = (events: DiagnosticsEvent[]) => events.map(({ type }) => type);
let hidden = false;

beforeEach(() => {
  jest.useFakeTimers();
  hidden = false;
  jest.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** A session that plays, with the events so far forgotten. */
function playing(options: Parameters<PlaybackDiagnostics['start']>[1] = {}, video = fakeVideo()) {
  const onEvent = jest.fn<void, [DiagnosticsEvent]>();
  const diagnostics = new PlaybackDiagnostics({ instanceId: 'one', onEvent });
  diagnostics.start(video.video, options);
  video.fire('loadstart', 'loadedmetadata');
  video.present();
  video.fire('playing');
  onEvent.mockClear();
  return { ...video, diagnostics, onEvent, events: () => onEvent.mock.calls.map(([event]) => event) };
}

it('records start, seek, stall, quality switch and close in order, with their times', () => {
  const { video, state, fire, present } = fakeVideo();
  let level = 0;
  let changed = () => {};
  const path: PlaybackPath = { engine: 'hls.js', audioDecoder: 'browser' };
  const diagnostics = new PlaybackDiagnostics({ instanceId: 'one' });
  diagnostics.start(video, {
    backend: 'hls', network: true,
    player: {
      getPlaybackPath: () => path,
      getQualityLevels: () => [
        { index: 0, height: 360, bitrate: 800_000, name: 'private-low' },
        { index: 1, height: 720, bitrate: 2_500_000, name: 'private-high' },
      ],
      getCurrentLevel: () => level,
      getRequestedLevel: () => -1,
      onMetadataChange: callback => { changed = callback; return () => {}; },
    },
  });
  wait(20);
  fire('loadstart', 'loadedmetadata');
  wait(100);
  present();
  fire('playing');

  state.seeking = true;
  fire('seeking', 'waiting');
  wait(80);
  state.seeking = false;
  state.currentTime = 4;
  fire('seeked');

  fire('waiting');
  wait(300);
  fire('playing');

  level = 1;
  changed();
  changed();
  wait(50);
  diagnostics.end();

  const { events, metrics, active, durationMs } = diagnostics.getSession()!;
  expect(events.map(({ type, at }) => [type, at])).toEqual([
    ['session_start', 0],
    ['path_change', 20],
    ['quality_change', 20],
    ['first_frame', 120],
    ['playing', 120],
    ['seek_start', 120],
    ['seek_end', 200],
    ['stall_start', 200],
    ['stall_end', 500],
    ['playing', 500],
    ['quality_change', 500],
    ['session_end', 550],
  ]);
  expect(events.map(({ sequence }) => sequence)).toEqual(events.map((_, index) => index));
  expect(new Set(events.map(({ sessionId }) => sessionId))).toEqual(new Set(['one-1']));
  expect(events.at(-2)).toMatchObject({
    from: { height: 360, bitrate: 800_000, automatic: true },
    to: { height: 720, bitrate: 2_500_000, automatic: true },
  });
  expect(events.at(-1)).toMatchObject({ reason: 'closed', mediaTime: 4 });
  expect({ active, durationMs }).toEqual({ active: false, durationMs: 550 });
  expect(metrics).toMatchObject({
    startupMs: 120, stallCount: 1, stallMs: 300, seekCount: 1, seekP50Ms: 80, seekP95Ms: 80,
  });
});

describe('session boundaries', () => {
  it('ends the session before it as replaced, and then hears nothing more from it', () => {
    const { diagnostics, fire, cancel, events } = playing();
    const next = fakeVideo();
    diagnostics.start(next.video);
    fire('pause', 'seeking');
    expect(events().map(({ sessionId, type }) => [sessionId, type])).toEqual([
      ['one-1', 'session_end'], ['one-2', 'session_start'],
    ]);
    diagnostics.end('failed');
    diagnostics.end('closed');
    expect(events().slice(2)).toMatchObject([{ type: 'session_end', reason: 'failed' }]);
    expect(cancel).toHaveBeenCalledWith(7);
  });

  it('leaves events and frames of the source before it out', () => {
    const { video, state, fire, present } = fakeVideo();
    state.frames = { totalVideoFrames: 900, droppedVideoFrames: 30 };
    state.buffered = [[0, 60]];
    state.currentTime = 42;
    const diagnostics = new PlaybackDiagnostics();
    diagnostics.start(video);
    // The video that is being replaced pauses, and may still draw.
    fire('pause', 'timeupdate', 'emptied');
    present();
    expect(diagnostics.getSession()).toMatchObject({
      buffered: [], width: null, metrics: { startupMs: null, totalFrames: null },
      events: [{ type: 'session_start', mediaTime: 0 }],
    });
    state.frames = { totalVideoFrames: 0, droppedVideoFrames: 0 };
    state.currentTime = 0;
    wait(40);
    fire('loadstart');
    present();
    expect(diagnostics.getSession()!.metrics).toMatchObject({ startupMs: 40, totalFrames: 0 });
  });

  it('closes what is still open when it ends', () => {
    const { diagnostics, fire, events } = playing();
    fire('waiting');
    wait(250);
    expect(diagnostics.getSession()!.metrics).toMatchObject({ stallCount: 1, stallMs: 250 });
    diagnostics.end();
    expect(events()).toMatchObject([
      { type: 'stall_start' }, { type: 'stall_end', durationMs: 250, recovered: false }, { type: 'session_end' },
    ]);
    wait(1000);
    expect(diagnostics.getSession()!.metrics.stallMs).toBe(250);
  });

  it('keeps the players on a page apart', () => {
    const first = playing();
    const second = fakeVideo();
    const other = new PlaybackDiagnostics();
    other.start(second.video);
    first.fire('pause');
    expect(other.instanceId).not.toBe('one');
    expect(types(other.getSession()!.events)).toEqual(['session_start']);
    expect(types(first.events())).toEqual(['pause']);
  });

  it('limits the sessions and events that it keeps, and still counts them', () => {
    const { video, fire } = fakeVideo();
    const diagnostics = new PlaybackDiagnostics({ maxEvents: 3, maxSessions: 2 });
    for (let i = 0; i < 3; i++) diagnostics.start(video);
    fire('loadstart', 'playing');
    for (let i = 0; i < 4; i++) fire('waiting', 'playing');
    const { sessions } = diagnostics.export();
    expect(sessions.map(({ sessionId }) => sessionId.split('-').at(-1))).toEqual(['2', '3']);
    expect(types(sessions[1].events)).toEqual(['stall_start', 'stall_end', 'playing']);
    expect(sessions[1].events.at(-1)!.sequence).toBe(sessions[1].omittedEvents + 2);
    expect(sessions[1].metrics.stallCount).toBe(4);
  });
});

describe('stalls', () => {
  it.each([
    [true, [], 'network'],
    [false, [], 'unknown'],
    [true, [[0, 8]], 'decoder'],
    [false, [[0, 8]], 'decoder'],
  ] as const)('with network %s and buffered %j blames %s', (network, buffered, cause) => {
    const { state, fire, events } = playing({ network });
    state.buffered = buffered.map(([start, end]) => [start, end]);
    fire('waiting');
    expect(events()).toMatchObject([{ type: 'stall_start', cause }]);
  });

  it('goes on while the engine nudges the position, and ends when the viewer seeks away', () => {
    const { state, fire, events } = playing({ network: true });
    state.currentTime = 5.8;
    fire('waiting');
    wait(10);
    state.currentTime = 5.9;
    state.seeking = true;
    fire('seeking', 'waiting');
    wait(700);
    state.seeking = false;
    fire('seeked', 'playing');
    expect(events()).toMatchObject([
      { type: 'stall_start' }, { type: 'stall_end', durationMs: 710, recovered: true }, { type: 'playing' },
    ]);

    fire('waiting');
    state.currentTime = 1;
    fire('seeking');
    expect(types(events().slice(3))).toEqual(['stall_start', 'stall_end', 'seek_start']);
  });

  it('does not count the wait for the first frames, for a seek, or while paused', () => {
    const { video, fire } = fakeVideo();
    const starting = new PlaybackDiagnostics();
    starting.start(video);
    fire('loadstart', 'waiting');
    expect(starting.getSession()!.metrics.stallCount).toBe(0);

    const running = playing();
    running.state.seeking = true;
    running.fire('waiting');
    running.state.seeking = false;
    running.state.paused = true;
    running.fire('waiting');
    expect(running.events()).toEqual([]);
  });
});

describe('seeks', () => {
  it('times the last of several quick seeks and leaves seeks before playback out of the metric', () => {
    const { video, fire } = fakeVideo();
    const diagnostics = new PlaybackDiagnostics();
    diagnostics.start(video);
    fire('loadstart', 'loadedmetadata', 'seeking');
    wait(500);
    fire('seeked');
    expect(diagnostics.getSession()).toMatchObject({
      metrics: { seekCount: 0, seekP50Ms: null }, unavailable: { seekP50Ms: 'not_observed' },
    });
    fire('playing', 'timeupdate', 'seeking');
    wait(30);
    fire('seeking');
    wait(20);
    fire('seeked');
    const { events, metrics } = diagnostics.getSession()!;
    expect(events.filter(({ type }) => type === 'seek_end')).toMatchObject([
      { startup: true, completed: true, durationMs: 500 },
      { startup: false, completed: false, durationMs: 30 },
      { startup: false, completed: true, durationMs: 20 },
    ]);
    expect(metrics).toMatchObject({ seekCount: 1, seekP50Ms: 20 });
  });

  it('does not take the way back from a picture for a seek of the viewer', () => {
    const { video, fire } = fakeVideo();
    const diagnostics = new PlaybackDiagnostics();
    diagnostics.start(video);
    // The viewer presses Play while the player still takes the picture.
    fire('loadstart', 'loadedmetadata', 'seeking', 'playing', 'seeked', 'seeking', 'seeked');
    expect(diagnostics.getSession()!.metrics.seekCount).toBe(0);
    fire('timeupdate', 'seeking', 'seeked');
    expect(diagnostics.getSession()!.metrics.seekCount).toBe(1);
  });

  it.each([9.5, 5.5])('counts a seek of the viewer to %s right after the way back from a picture at 5', (target) => {
    const { video, state, fire } = fakeVideo();
    const seekTo = (position: number) => {
      state.currentTime = position;
      fire('seeking');
      wait(20);
      fire('seeked');
    };
    const diagnostics = new PlaybackDiagnostics();
    diagnostics.start(video);
    fire('loadstart', 'loadedmetadata');
    seekTo(5);
    seekTo(0);
    fire('playing');
    seekTo(target);
    const { events, metrics } = diagnostics.getSession()!;
    expect(events.filter(({ type }) => type === 'seek_end').map((event) => 'startup' in event && event.startup))
      .toEqual([true, true, false]);
    expect(metrics.seekCount).toBe(1);
  });

  it('reports the median and the 95th percentile', () => {
    const { diagnostics, fire } = playing();
    for (let ms = 1; ms <= 20; ms++) {
      fire('seeking');
      wait(ms * 10);
      fire('seeked');
    }
    expect(diagnostics.getSession()!.metrics).toMatchObject({ seekCount: 20, seekP50Ms: 100, seekP95Ms: 190 });
  });
});

describe('metrics that cannot be measured', () => {
  it('names the browser when it has no frame callback and no frame counter', () => {
    const { diagnostics } = playing({}, fakeVideo({ frames: false, quality: false }));
    expect(diagnostics.getSession()).toMatchObject({
      metrics: { startupMs: null, totalFrames: null, droppedFrames: null },
      unavailable: { startupMs: 'browser', totalFrames: 'browser', droppedFrames: 'browser' },
    });
  });

  it('does not time the start of a page that was in the background', () => {
    const { video, fire, present } = fakeVideo();
    const diagnostics = new PlaybackDiagnostics();
    diagnostics.start(video);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    hidden = false;
    fire('loadstart');
    present();
    expect(diagnostics.getSession()).toMatchObject({
      metrics: { startupMs: null }, unavailable: { startupMs: 'page_hidden' },
    });
  });

  it('expects no frames of sound without a picture', () => {
    const { video, state, fire } = fakeVideo();
    state.videoWidth = state.videoHeight = 0;
    const diagnostics = new PlaybackDiagnostics();
    diagnostics.start(video);
    fire('loadstart', 'loadedmetadata', 'playing');
    expect(diagnostics.getSession()).toMatchObject({
      metrics: { startupMs: null, totalFrames: null },
      unavailable: { startupMs: 'no_video', totalFrames: 'no_video' },
    });
  });

  it('tells a player that does not report its audio decoder from a plain element', () => {
    expect(playing().diagnostics.getSession()!.path).toEqual({ engine: 'native', audioDecoder: 'browser' });
    expect(playing({ player: {} }).diagnostics.getSession()).toMatchObject({
      path: { engine: 'native', audioDecoder: null }, unavailable: { audioDecoder: 'player', quality: 'player' },
    });
    expect(playing({ player: { getPlaybackPath: () => null } }).diagnostics.getSession()).toMatchObject({
      path: null, unavailable: { audioDecoder: 'not_observed' },
    });
  });
});

it('follows a change of engine and audio decoder, and adds the frames of both sources up', () => {
  let path: PlaybackPath = { engine: 'native', audioDecoder: 'browser' };
  const { diagnostics, state, fire, events } = playing({ backend: 'mkv', player: { getPlaybackPath: () => path } });
  path = { engine: 'native', audioDecoder: 'media-engine' };
  state.frames = { totalVideoFrames: 100, droppedVideoFrames: 4 };
  fire('timeupdate', 'timeupdate');
  path = { engine: 'ffmpeg-remux', audioDecoder: 'browser' };
  state.frames = { totalVideoFrames: 10, droppedVideoFrames: 1 };
  // The new source restores the position, which is not a seek of the viewer.
  fire('emptied', 'loadstart', 'loadedmetadata', 'seeking', 'seeked', 'playing');
  const session = diagnostics.getSession()!;
  expect(events().filter(({ type }) => type === 'path_change')).toMatchObject([
    { from: { engine: 'native', audioDecoder: 'browser' }, to: { audioDecoder: 'media-engine' } },
    { from: { audioDecoder: 'media-engine' }, to: path },
  ]);
  expect(session.metrics).toMatchObject({ totalFrames: 110, droppedFrames: 5, seekCount: 0 });
});

it('notices a change while the video is paused, and the choice of the quality that already plays', () => {
  let path: PlaybackPath = { engine: 'native', audioDecoder: 'browser' };
  let requested = -1;
  const { diagnostics, events } = playing({ player: {
    getPlaybackPath: () => path,
    getQualityLevels: () => [{ index: 0, height: 720, bitrate: 1, name: '' }],
    getCurrentLevel: () => 0,
    getRequestedLevel: () => requested,
  } });
  path = { engine: 'native', audioDecoder: 'media-engine' };
  expect(diagnostics.getSession()!.path).toEqual(path);
  requested = 0;
  diagnostics.end();
  expect(events()).toMatchObject([
    { type: 'path_change', to: path },
    { type: 'quality_change', from: { automatic: true }, to: { height: 720, automatic: false } },
    { type: 'session_end' },
  ]);
});

describe('errors and warnings', () => {
  it('records an error once when the player and the page both report it', () => {
    let fail: (error: PlaybackErrorDetail) => void = () => {};
    const stop = jest.fn();
    const { diagnostics, events } = playing({
      backend: 'hls', player: { onPlaybackError: callback => { fail = callback; return stop; } },
    });
    const { detail } = new PlaybackError('unavailable', 'manifest', 'hls', 503);
    fail(detail);
    diagnostics.recordError(detail);
    diagnostics.recordError(new PlaybackError('aborted', 'source', 'hls').detail);
    expect(events()).toMatchObject([
      { type: 'error', code: 'unavailable', stage: 'manifest', backend: 'hls', httpStatus: 503 },
    ]);
    diagnostics.end('failed');
    expect(stop).toHaveBeenCalled();
  });

  it('records errors of the element, except for HLS, where the player recovers from them', () => {
    const native = playing();
    native.state.error = { code: 3 };
    native.fire('error');
    expect(native.events()).toMatchObject([{ type: 'error', code: 'decode', httpStatus: null }]);
    const hls = playing({ backend: 'hls' });
    hls.state.error = { code: 3 };
    hls.fire('error');
    expect(hls.events()).toEqual([]);
  });

  it('records warnings and their end, without the text', () => {
    let warn: (warning: { code: 'decoder_slow'; message: string } | null) => void = () => {};
    const { events } = playing({ player: { onPlaybackWarning: callback => { warn = callback; return () => {}; } } });
    warn({ code: 'decoder_slow', message: 'private' });
    warn(null);
    expect(events()).toMatchObject([{ type: 'warning', code: 'decoder_slow' }, { type: 'warning', code: null }]);
    expect(JSON.stringify(events())).not.toContain('private');
  });

  it('keeps recording when the host throws', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { video } = fakeVideo();
    const diagnostics = new PlaybackDiagnostics({ onEvent: () => { throw new Error('host'); } });
    expect(() => diagnostics.start(video)).not.toThrow();
    diagnostics.end();
    expect(types(diagnostics.getSession()!.events)).toEqual(['session_start', 'session_end']);
  });
});

it('exports plain data without addresses, names or error text', () => {
  const { diagnostics, video, state, fire } = playing({
    backend: 'mkv', network: true,
    player: {
      getQualityLevels: () => [{ index: 0, height: 720, bitrate: 1, name: 'secret-rendition' }],
      getCurrentLevel: () => 0,
    },
  });
  video.src = 'https://user:secret-password@example.com/secret-path.mkv?token=secret-token';
  video.title = 'secret-title';
  state.buffered = [[0, 2.00049], [5, 9]];
  state.error = { code: 2, message: 'secret-message' } as { code: number };
  fire('timeupdate', 'error');
  diagnostics.recordError({
    ...new PlaybackError('unknown', 'decode', 'mkv').detail, message: 'C:\\Users\\secret-user\\film.mkv',
  });
  const report = diagnostics.export();
  const text = JSON.stringify(report);
  expect(text).not.toMatch(/secret|example\.com|https?:|film/i);
  expect(JSON.parse(text)).toEqual(report);
  expect(report).toMatchObject({ schema: 'lightbird.playback-diagnostics', version: 1, instanceId: 'one' });
  expect(report.sessions[0].buffered).toEqual([[0, 2], [5, 9]]);

  // What a host does with a report does not change the recording.
  report.sessions[0].events.length = 0;
  expect(diagnostics.getSession()!.events.length).toBeGreaterThan(0);
});

it('has nothing to show before the first session', () => {
  const diagnostics = new PlaybackDiagnostics();
  expect(diagnostics.getSession()).toBeNull();
  expect(diagnostics.export().sessions).toEqual([]);
  expect(() => diagnostics.end()).not.toThrow();
});
