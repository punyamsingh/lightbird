/** How an HLS stream moves to another address. A real browser checks the rest: scripts/check-source-renewal.cjs. */
jest.mock('hls.js', () => {
  const Real = jest.requireActual('hls.js');
  class FakeHls {
    static isSupported = jest.fn(() => true);
    static instances: FakeHls[] = [];
    static Events = Real.Events;
    static ErrorTypes = Real.ErrorTypes;
    static ErrorDetails = Real.ErrorDetails;
    static DefaultConfig = Real.DefaultConfig;
    levels: unknown[] = [];
    audioTracks: unknown[] = [];
    subtitleTracks: unknown[] = [];
    audioTrack = -1;
    subtitleTrack = -1;
    subtitleDisplay = true;
    manualLevel = -1;
    loadLevel = -1;
    currentLevel = -1;
    loadingEnabled = true;
    latestLevelDetails: unknown = null;
    liveSyncPosition: number | null = null;
    playingDate: Date | null = null;
    attachMedia = jest.fn();
    stopLoad = jest.fn();
    destroy = jest.fn();
    /** As hls.js, a new manifest drops every list and choice. */
    loadSource = jest.fn(() => {
      Object.assign(this, { levels: [], audioTracks: [], subtitleTracks: [], audioTrack: -1, subtitleTrack: -1,
        manualLevel: -1, loadLevel: -1, latestLevelDetails: null, playingDate: null, liveSyncPosition: null });
    });
    private listeners = new Map<string, Set<(event: string, data: unknown) => void>>();
    constructor(readonly config: Record<string, unknown>) { FakeHls.instances.push(this); }
    on(event: string, callback: () => void) {
      this.listeners.set(event, (this.listeners.get(event) ?? new Set()).add(callback));
    }
    off(event: string, callback: () => void) { this.listeners.get(event)?.delete(callback); }
    emit(event: string, data?: unknown) { [...this.listeners.get(event) ?? []].forEach(callback => callback(event, data)); }
  }
  return { __esModule: true, default: FakeHls };
});
jest.mock('../src/support/watch-playback', () => ({ watchPlayback: jest.fn().mockResolvedValue(undefined) }));

import HlsImport from 'hls.js';
import { PlaybackDiagnostics } from '../src/diagnostics';
import { HLSPlayer } from '../src/players/hls-player';
import type { RenewMediaSource } from '../src/source';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const FakeHls = HlsImport as any;
const { Events, ErrorTypes, ErrorDetails } = FakeHls;
const OLD = 'https://media.example.com/master.m3u8?signature=private-old';
const NEW = 'https://media.example.com/master.m3u8?signature=private-new';
const LEVELS = [
  { height: 360, bitrate: 500_000, name: '' },
  { height: 720, bitrate: 2_000_000, name: '' },
  { height: 720, bitrate: 4_000_000, name: '' },
];
const AUDIO = [{ id: 0, name: 'English', lang: 'en' }, { id: 1, name: 'Deutsch', lang: 'de' }];
const SUBTITLES = [{ name: 'English', lang: 'en', forced: false }, { name: 'Français', lang: 'fr', forced: false }];
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  FakeHls.instances.length = 0;
  FakeHls.isSupported.mockReturnValue(true);
});

async function start(renewSource?: RenewMediaSource, mediaId?: string) {
  const video = document.createElement('video');
  const state = { paused: false, seekable: [0, 60] as [number, number], duration: 60, error: null as { code: number } | null };
  Object.defineProperties(video, {
    paused: { get: () => state.paused },
    played: { get: () => ({ length: 1 }) },
    duration: { get: () => state.duration },
    error: { get: () => state.error },
    seekable: { get: () => ({ length: 1, start: () => state.seekable[0], end: () => state.seekable[1] }) },
  });
  video.load = jest.fn();
  video.pause = jest.fn();
  video.play = jest.fn().mockResolvedValue(undefined);
  const player = new HLSPlayer(OLD, undefined, { mediaId, renewSource });
  const report = jest.fn();
  player.onPlaybackError(report);
  await player.initialize(video);
  const hls = FakeHls.instances.at(-1);
  const refuse = (code = 403, details = ErrorDetails.FRAG_LOAD_ERROR) => hls?.emit(Events.ERROR, {
    fatal: true, type: ErrorTypes.NETWORK_ERROR, details, response: { code }, url: OLD,
  });
  /** What the engine lists once the playlists of an address have loaded. */
  const load = (values: object = {}) => {
    Object.assign(hls, { levels: LEVELS, audioTracks: AUDIO, subtitleTracks: SUBTITLES, audioTrack: 0 }, values);
    hls.emit(Events.MANIFEST_PARSED);
    hls.emit(Events.SUBTITLE_TRACKS_UPDATED);
  };
  return { video, state, player, report, hls, refuse, load };
}

describe('a recorded stream', () => {
  it('goes on at the same place with the same session, tracks and quality', async () => {
    const renewSource = jest.fn().mockResolvedValue(NEW);
    const { video, hls, refuse, load, player, report } = await start(renewSource, 'film');
    load();
    hls.audioTrack = 1;
    hls.manualLevel = 2;
    hls.emit(Events.FRAG_LOADED, { frag: { type: 'main' } });
    // hls.js does this before it reports an error.
    hls.manualLevel = -1;
    hls.emit(Events.FRAG_LOADED, { frag: { type: 'audio' } });
    await player.switchSubtitle(player.getSubtitles()[1].id);
    hls.emit(Events.SUBTITLE_TRACK_SWITCH);
    const subtitle = player.getActiveSubtitleTrackId();
    video.currentTime = 31.5;
    video.playbackRate = 1.25;

    refuse();
    refuse();
    await flush();
    expect(renewSource).toHaveBeenCalledTimes(1);
    expect(renewSource).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 'film', url: OLD }));
    expect(FakeHls.instances).toHaveLength(1);
    expect(hls.loadSource.mock.calls).toEqual([[OLD], [NEW]]);
    expect(hls.config.startPosition).toBe(31.5);
    expect(hls.config.audioPreference).toEqual({ name: 'Deutsch', lang: 'de' });
    expect(video.playbackRate).toBe(1.25);
    expect(video.play).toHaveBeenCalledTimes(1);

    // The renditions come back in another order.
    load({ levels: [LEVELS[2], LEVELS[1], LEVELS[0]], subtitleTracks: [...SUBTITLES].reverse() });
    await flush();
    expect(hls.loadLevel).toBe(0);
    expect(player.getActiveSubtitleTrackId()).toBe(subtitle);
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(hls.config.startPosition).toBe(-1);
    expect(video.currentTime).toBe(31.5);
    expect(report).not.toHaveBeenCalled();
  });

  it('keeps automatic quality that was chosen after a picked one', async () => {
    const { player, hls, refuse, load } = await start(() => NEW);
    load();
    player.setQualityLevel(2);
    hls.manualLevel = 2;
    hls.emit(Events.FRAG_LOADED, { frag: { type: 'main' } });
    player.setQualityLevel(-1);
    hls.manualLevel = -1;
    refuse();
    await flush();
    load();
    expect(hls.loadLevel).toBe(-1);
  });

  it('keeps a subtitle that is chosen while the new address loads', async () => {
    const { player, video, refuse, load } = await start(() => NEW);
    load();
    await player.switchSubtitle(player.getSubtitles()[0].id);
    refuse();
    await flush();
    load();
    await player.switchSubtitle(player.getSubtitles()[1].id);
    await flush();
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(player.getActiveSubtitleTrackId()).toBe(player.getSubtitles()[1].id);
  });

  it('shows the subtitle file of the page again when hls.js turns on its default', async () => {
    const { hls, video, refuse, load } = await start(() => NEW);
    const track = { mode: 'showing', kind: 'subtitles' };
    const file = document.createElement('track');
    Object.defineProperty(file, 'track', { value: track });
    video.append(file);
    load();
    refuse();
    await flush();
    load();
    hls.subtitleTrack = 0;
    track.mode = 'disabled';
    await flush();
    expect(track.mode).toBe('showing');
    // A choice after that is newer.
    track.mode = 'disabled';
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(track.mode).toBe('disabled');
  });

  it('takes an address from within the hook before the answer of the hook', async () => {
    const stage = await start(() => {
      void stage.player.renew(NEW);
      return null;
    });
    stage.refuse();
    await flush();
    expect(stage.hls.loadSource).toHaveBeenLastCalledWith(NEW);
    expect(stage.report).not.toHaveBeenCalled();
  });

  it('leaves the quality automatic, and a paused stream paused', async () => {
    const { video, state, hls, refuse, load } = await start(() => NEW);
    load();
    video.currentTime = 5;
    video.autoplay = true;
    state.paused = true;
    refuse();
    await flush();
    load();
    expect(hls.loadLevel).toBe(-1);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).toHaveBeenCalled();
  });

  it('keeps subtitles off that the stream would turn on', async () => {
    const { refuse, load, player } = await start(() => NEW);
    load({ subtitleTrack: 0 });
    expect(player.getActiveSubtitleTrackId()).not.toBe('-1');
    await player.switchSubtitle('-1');
    refuse();
    await flush();
    load({ subtitleTrack: 0 });
    await flush();
    expect(player.getActiveSubtitleTrackId()).toBe('-1');
  });

  it('remembers the place through an address that fails at once', async () => {
    const addresses = [`${NEW}-1`, NEW];
    const { video, hls, refuse, load } = await start(() => addresses.shift()!);
    load();
    hls.manualLevel = 1;
    video.currentTime = 20;
    refuse();
    await flush();
    video.currentTime = 0;
    refuse(403, ErrorDetails.MANIFEST_LOAD_ERROR);
    await flush();
    expect(hls.loadSource).toHaveBeenLastCalledWith(NEW);
    expect(hls.config.startPosition).toBe(20);
    load();
    expect(hls.loadLevel).toBe(1);
  });

  it('reports the error when the host declines, and again after it has recovered by hand', async () => {
    const { player, hls, refuse, report } = await start(() => null);
    refuse();
    await flush();
    expect(report.mock.calls).toEqual([[expect.objectContaining({ code: 'authorization', httpStatus: 403 })]]);
    expect(JSON.stringify(report.mock.calls)).not.toMatch(/private|https?:/);
    await player.renew(NEW);
    expect(hls.loadSource).toHaveBeenLastCalledWith(NEW);
    refuse(404);
    await flush();
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('stays one session in the diagnostics, which name no address', async () => {
    const answers = [NEW, null];
    const { player, video, refuse } = await start(() => answers.shift()!, 'film');
    const diagnostics = new PlaybackDiagnostics();
    diagnostics.start(video, { player, backend: 'hls', network: true });
    refuse();
    await flush();
    expect(diagnostics.export().sessions[0].events.some(({ type }) => type === 'error')).toBe(false);
    refuse();
    await flush();
    diagnostics.end('failed');
    const report = diagnostics.export();
    expect(report.sessions).toHaveLength(1);
    expect(report.sessions[0].events).toContainEqual(expect.objectContaining({ type: 'error', code: 'authorization' }));
    expect(JSON.stringify(report)).not.toMatch(/private|https?:|film/);
  });

  it('takes a new address before the old one fails, and without a hook', async () => {
    const { player, video, hls, load } = await start();
    load();
    video.currentTime = 12;
    await player.renew(NEW);
    expect(hls.loadSource).toHaveBeenLastCalledWith(NEW);
    expect(hls.config.startPosition).toBe(12);
  });

  it('starts at an address that it was given before it was initialized', async () => {
    const player = new HLSPlayer(OLD);
    await player.renew(NEW);
    const video = document.createElement('video');
    await player.initialize(video);
    expect(FakeHls.instances[0].loadSource.mock.calls).toEqual([[NEW]]);
  });

  it('ignores an answer after it was destroyed', async () => {
    let answer!: (url: string) => void;
    const { player, hls, refuse, report } = await start(() => new Promise(resolve => { answer = resolve; }));
    refuse();
    await flush();
    player.destroy();
    answer(NEW);
    await flush();
    expect(hls.loadSource).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });
});

describe('a live stream', () => {
  /** A playlist of 20 seconds that starts at `start`, with the time of day of each segment. */
  const details = (start: number, date?: number, type: string | null = null) => ({
    live: true, type, targetduration: 2, age: 0, fragmentStart: start, edge: start + 20,
    fragments: Array.from({ length: 10 }, (_, i) => ({
      start: start + i * 2, programDateTime: date === undefined ? null : date + i * 2000,
    })),
  });

  it('joins the live edge again when it was there', async () => {
    const { video, hls, refuse, load } = await start(() => NEW);
    load({ latestLevelDetails: details(100), liveSyncPosition: 114 });
    video.currentTime = 113;
    refuse(403, ErrorDetails.LEVEL_LOAD_ERROR);
    await flush();
    expect(hls.config.startPosition).toBe(-1);
    video.currentTime = 15;
    load({ latestLevelDetails: details(0), liveSyncPosition: 14 });
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(15);
  });

  it.each([
    ['finds the same moment by its time of day', 1_000_000, 1_004_000, 1],
    ['moves to the start of the window when the moment is gone', 1_000_000, 1_020_000, 0],
  ])('%s', async (_name, before, after, expected) => {
    const { video, hls, refuse, load } = await start(() => NEW);
    load({ latestLevelDetails: details(100, before), liveSyncPosition: 114, playingDate: new Date(before + 5000) });
    video.currentTime = 105;
    refuse(403, ErrorDetails.LEVEL_LOAD_ERROR);
    await flush();
    load({ latestLevelDetails: details(0, after), liveSyncPosition: 14 });
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBeCloseTo(expected);
    expect(hls.config.startPosition).toBe(-1);
  });

  it.each([[true, 18], [false, 14]])('with paused %s, a moment close to the live edge is at %d', async (paused, expected) => {
    const { video, state, refuse, load } = await start(() => NEW);
    state.paused = paused;
    load({ latestLevelDetails: details(100, 1_000_000), liveSyncPosition: 114, playingDate: new Date(1_010_000) });
    video.currentTime = 110;
    refuse(403, ErrorDetails.LEVEL_LOAD_ERROR);
    await flush();
    load({ latestLevelDetails: details(0, 992_000), liveSyncPosition: 14 });
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBeCloseTo(expected);
  });

  it('keeps the distance to the live edge when the playlist has no dates', async () => {
    const now = jest.spyOn(performance, 'now').mockReturnValue(1000);
    try {
      const { video, refuse, load } = await start(() => NEW);
      load({ latestLevelDetails: details(100), liveSyncPosition: 114 });
      video.currentTime = 108;
      refuse(403, ErrorDetails.LEVEL_LOAD_ERROR);
      await flush();
      now.mockReturnValue(4000);
      load({ latestLevelDetails: details(0), liveSyncPosition: 14 });
      video.dispatchEvent(new Event('loadedmetadata'));
      expect(video.currentTime).toBeCloseTo(5);
    } finally {
      now.mockRestore();
    }
  });

  it('keeps the position in an EVENT playlist, which starts where it did', async () => {
    const { video, hls, refuse, load } = await start(() => NEW);
    load({ latestLevelDetails: details(0, undefined, 'EVENT'), liveSyncPosition: 14 });
    video.currentTime = 4;
    refuse();
    await flush();
    expect(hls.config.startPosition).toBe(4);
  });
});

describe('a stream that the browser plays itself', () => {
  it('keeps the old address when the policy refuses the new one', async () => {
    FakeHls.isSupported.mockReturnValue(false);
    const video = document.createElement('video');
    video.load = jest.fn();
    const player = new HLSPlayer(OLD, { rules: [{ origins: ['https://cdn.example.net'], headers: { 'X-Token': 'x' } }] });
    const report = jest.fn();
    player.onPlaybackError(report);
    await player.initialize(video);
    await player.renew('https://cdn.example.net/master.m3u8');
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ code: 'headers_unsupported' }));
    expect(video.src).toBe(OLD);
    player.destroy();
    expect(video).not.toHaveAttribute('src');
  });

  it('sets the new address on the element, and picks the same audio track', async () => {
    FakeHls.isSupported.mockReturnValue(false);
    const { video, state, player, report } = await start(() => NEW);
    const list = (selected: number) => Object.assign(new EventTarget(), {
      length: 2, 0: { label: 'English', language: 'en', enabled: selected === 0 }, 1: { label: 'Deutsch', language: 'de', enabled: selected === 1 },
    });
    let audioTracks = list(1);
    Object.defineProperty(video, 'audioTracks', { get: () => audioTracks });
    video.currentTime = 9;
    state.error = { code: 4 };
    video.dispatchEvent(new Event('error'));
    state.error = null;
    await flush();
    expect(video.src).toBe(NEW);
    expect(video.currentTime).toBe(9);
    audioTracks = list(0);
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(player.getActiveAudioTrackId()).toBe('1');
    expect(report).not.toHaveBeenCalled();
    player.destroy();
    expect(video).not.toHaveAttribute('src');
  });
});
