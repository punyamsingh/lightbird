/** How the DASH player uses Shaka Player. A real browser checks the rest: scripts/check-dash.cjs. */
jest.mock('shaka-player/dist/shaka-player.dash-es2021.js', () =>
  jest.requireActual<typeof import('../test-utils/fake-shaka')>('../test-utils/fake-shaka').fakeShaka());
jest.mock('../src/support/watch-playback', () => ({ watchPlayback: jest.fn().mockResolvedValue(undefined) }));

import shaka from 'shaka-player/dist/shaka-player.dash-es2021.js';
import { DashPlayer } from '../src/players/dash-player';
import { detachableVideo } from '../src/players/detachable-video';
import type { MediaRenewalOptions } from '../src/source';
import { PlaybackError } from '../src/utils/playback-error';
import { createVideoPlayer } from '../src/video-processor';
import { FakePlayer } from '../test-utils/fake-shaka';

const { Category, Code, Severity } = shaka.util.Error;
const { RequestType } = shaka.net.NetworkingEngine;
const OLD = 'https://media.example.com/film.mpd?signature=private-old';
const NEW = 'https://media.example.com/film.mpd?signature=private-new';
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const http = (status: number, type: shaka.net.NetworkingEngine.RequestType, severity = Severity.CRITICAL) =>
  new shaka.util.Error(severity, Category.NETWORK, Code.BAD_HTTP_STATUS, OLD, status, '', {}, type);

const AUDIO = { label: null, channelsCount: 2, codecs: 'opus', spatialAudio: false, audioSamplingRate: 48000 };
const TEXT = { label: null, kind: 'subtitle', roles: ['subtitle'] };

/** jsdom has no text tracks. */
class FakeTextTrack extends EventTarget implements TextTrack {
  readonly id = '';
  readonly inBandMetadataTrackDispatchType = '';
  readonly sourceBuffer = null;
  readonly activeCues = null;
  oncuechange = null;
  mode: TextTrackMode = 'hidden';
  readonly list: TextTrackCue[] = [];
  constructor(readonly kind: TextTrackKind, readonly label: string, readonly language: string) { super(); }
  get cues(): TextTrackCueList {
    return Object.assign([...this.list], { getCueById: () => null });
  }
  addCue(cue: TextTrackCue) { this.list.push(cue); }
  removeCue(cue: TextTrackCue) { this.list.splice(this.list.indexOf(cue), 1); }
}

async function start(options: MediaRenewalOptions = {}) {
  const video = document.createElement('video');
  const state = { paused: false, readyState: 4, played: 1 };
  Object.defineProperties(video, {
    paused: { get: () => state.paused },
    played: { get: () => ({ length: state.played }) },
    readyState: { get: () => state.readyState },
  });
  video.load = jest.fn();
  video.pause = jest.fn();
  video.play = jest.fn().mockResolvedValue(undefined);
  const added: FakeTextTrack[] = [];
  video.addTextTrack = (kind, label = '', language = '') => {
    const track = new FakeTextTrack(kind, label, language);
    added.push(track);
    return track;
  };
  const player = new DashPlayer(OLD, undefined, options);
  const report = jest.fn();
  player.onPlaybackError(report);
  await player.initialize(video);
  const engine = FakePlayer.instances[FakePlayer.instances.length - 1];
  engine.audio = [{ ...AUDIO, language: 'en', roles: ['main'], active: true }, { ...AUDIO, language: 'de', roles: [], active: false }];
  engine.video = [
    { height: 720, bandwidth: 2_000_000, roles: [], codecs: 'vp09.00.10.08', frameRate: 25, active: true },
    { height: 360, bandwidth: 500_000, roles: [], codecs: 'vp09.00.10.08', frameRate: 25, active: false },
    { height: 360, bandwidth: 300_000, roles: ['sign'], codecs: 'vp09.00.10.08', active: false },
  ];
  engine.text = [
    { ...TEXT, id: 1, language: 'en', forced: false, active: false },
    { ...TEXT, id: 2, language: 'de', forced: false, active: false },
    { ...TEXT, id: 3, language: 'de', forced: true, active: false },
  ];
  engine.emit('trackschanged');
  const showing = () => added.filter(({ mode }) => mode === 'showing');
  return { player, engine, video, state, report, added, showing };
}

beforeAll(() => {
  Object.assign(globalThis, { VTTCue: class { constructor(public startTime: number, public endTime: number, public text: string) {} } });
});
beforeEach(() => {
  FakePlayer.instances.length = 0;
  FakePlayer.supported = true;
});

describe('opening', () => {
  it('loads the manifest in the element, without waiting for it', async () => {
    const { engine, player } = await start();
    expect(engine.attach).toHaveBeenCalled();
    expect(engine.load).toHaveBeenCalledWith(OLD, null, 'application/dash+xml');
    expect(player.getPlaybackPath()).toEqual({ engine: 'shaka', audioDecoder: 'browser' });
  });

  it('is what the factory makes of a DASH source', () => {
    expect(createVideoPlayer('https://media.example.com/film.mpd')).toBeInstanceOf(DashPlayer);
    expect(createVideoPlayer('https://media.example.com/film', [], undefined, { type: 'dash' })).toBeInstanceOf(DashPlayer);
  });

  it('leaves the element alone when it was closed while Shaka loaded', async () => {
    const player = new DashPlayer(OLD);
    const opening = player.initialize(document.createElement('video'));
    player.destroy();
    await opening;
    expect(FakePlayer.instances).toHaveLength(0);
  });

  it('says so when the browser cannot play it', async () => {
    FakePlayer.supported = false;
    await expect(start()).rejects.toMatchObject({ detail: { code: 'unsupported', backend: 'dash' } });
  });

  it('has empty lists before it is opened', () => {
    const player = new DashPlayer(OLD);
    expect([player.getAudioTracks(), player.getSubtitles(), player.getQualityLevels(), player.getMetadata()]).toEqual([[], [], [], {}]);
    expect([player.getActiveAudioTrackId(), player.getActiveSubtitleTrackId(), player.getCurrentLevel(), player.getRequestedLevel(),
      player.getLiveWindow(), player.getPlaybackPath()]).toEqual([null, '-1', -1, -1, null, null]);
  });
});

describe('tracks and quality', () => {
  it('lists them, the smallest quality first, without other views of the video', async () => {
    const { player } = await start();
    expect(player.getQualityLevels()).toEqual([
      { index: 0, height: 360, bitrate: 500_000, name: '360p' }, { index: 1, height: 720, bitrate: 2_000_000, name: '720p' },
    ]);
    expect([player.getCurrentLevel(), player.getRequestedLevel()]).toEqual([1, -1]);
    expect(player.getAudioTracks().map(({ name, lang }) => [name, lang])).toEqual([['English', 'en'], ['German', 'de']]);
    expect(player.getActiveAudioTrackId()).toBe(player.getAudioTracks()[0].id);
    expect(player.getMetadata()).toMatchObject({ container: 'DASH', videoCodec: 'VP9', videoBitrate: 2_000_000, frameRate: 25, streamRenditions: 2 });
  });

  it('keeps every quality on offer when frames drop', async () => {
    const { engine } = await start();
    expect(engine.config[0].abr).toEqual({ droppedFrames: false });
  });

  it('keeps a quality until it may adapt again', async () => {
    const { player, engine } = await start();
    player.setQualityLevel(0);
    expect(engine.config.at(-1)).toEqual({ abr: { enabled: false } });
    expect(engine.selectVideoTrack).toHaveBeenCalledWith(engine.video[1], true);
    expect([player.getCurrentLevel(), player.getRequestedLevel()]).toEqual([0, 0]);
    player.setQualityLevel(-1);
    expect(engine.config.at(-1)).toEqual({ abr: { enabled: true } });
    expect(player.getRequestedLevel()).toBe(-1);
  });

  it('switches the audio, and keeps the quality that was picked', async () => {
    const { player, engine } = await start();
    const [, german] = player.getAudioTracks();
    await player.switchAudioTrack(german.id);
    expect(engine.selectAudioTrack).toHaveBeenCalledWith(engine.audio[1]);
    expect(player.getActiveAudioTrackId()).toBe(german.id);
    await player.switchAudioTrack(player.getAudioTracks()[0].id);
    player.setQualityLevel(0);
    await player.switchAudioTrack(german.id);
    expect(engine.chosen()).toMatchObject({ video: { height: 360 } });
  });

  it('ignores an audio track that is not there', async () => {
    const { player, engine } = await start();
    await player.switchAudioTrack('7');
    expect(engine.selectAudioTrack).not.toHaveBeenCalled();
  });

  it('reports changes until it is closed', async () => {
    const { player, engine } = await start();
    const changed = jest.fn();
    player.onMetadataChange(changed);
    engine.emit('adaptation');
    expect(changed).toHaveBeenCalledTimes(1);
    player.destroy();
    engine.emit('adaptation');
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe('subtitles', () => {
  it('shows one only when it is picked', async () => {
    const { player, engine, showing } = await start();
    expect(showing()).toEqual([]);
    const [english, german] = player.getSubtitles();
    await player.switchSubtitle(english.id);
    expect([player.getActiveSubtitleTrackId(), showing().map(({ label }) => label)]).toEqual([english.id, ['English']]);
    await player.switchSubtitle(german.id);
    expect(showing().map(({ label }) => label)).toEqual(['German']);
    await player.switchSubtitle('-1');
    expect([player.getActiveSubtitleTrackId(), showing()]).toEqual(['-1', []]);
    expect(engine.selectTextTrack).toHaveBeenLastCalledWith(null);
    await player.switchSubtitle('no such track');
    expect(player.getActiveSubtitleTrackId()).toBe('-1');
  });

  it('shows forced ones in the language of the audio while they are off', async () => {
    const { player, engine } = await start();
    await player.switchAudioTrack(player.getAudioTracks()[1].id);
    engine.emit('audiotrackschanged');
    expect(engine.text[2].active).toBe(true);
    expect(player.getActiveSubtitleTrackId()).toBe('-1');
    await player.switchSubtitle('-1', { forced: false });
    expect(engine.text.some(({ active }) => active)).toBe(false);
  });

  it('turns the cues of Shaka into those of the browser, each once', async () => {
    const { player, engine, showing } = await start();
    await player.switchSubtitle(player.getSubtitles()[0].id);
    const factory = engine.config[0].textDisplayFactory;
    const display = factory(new shaka.Player());
    const { Cue } = shaka.text;
    const literal = new Cue(7, 8, 'Use <b>bold</b> & more');
    literal.fontStyle = Cue.fontStyle.ITALIC;
    const container = new Cue(0, 9, '');
    container.isContainer = true;
    const styled = new Cue(1, 3, '');
    const bold = new Cue(1, 3, 'bold');
    bold.fontWeight = Cue.fontWeight.BOLD;
    const lineBreak = new Cue(1, 3, '');
    lineBreak.lineBreak = true;
    const italic = new Cue(1, 3, 'italic');
    italic.fontStyle = Cue.fontStyle.ITALIC;
    styled.nestedCues = [bold, lineBreak, italic];
    styled.textAlign = Cue.textAlign.LEFT;
    container.nestedCues = [styled];
    display.append([container, new Cue(4, 5, 'next'), new Cue(6, 6, 'no time'), literal]);
    display.append([new Cue(4, 5, 'next')]);
    const { list: cues } = showing()[0];
    expect(cues.map(cue => [cue.startTime, 'text' in cue && cue.text])).toEqual([
      // The browser would read the characters of the text as markup.
      [7, '<i>Use &lt;b>bold&lt;/b> &amp; more</i>'], [4, 'next'], [1, '<b>bold</b>\n<i>italic</i>'],
    ]);
    expect(cues[2]).toMatchObject({ align: 'left' });
    display.remove(0, 3.5);
    expect(cues.map(({ startTime }) => startTime)).toEqual([7, 4]);
    player.destroy();
    expect([cues, showing()]).toEqual([[], []]);
  });

  it('tells two that are described the same apart', async () => {
    const { player, engine, added, showing } = await start();
    const twins = (first: number) => [0, 1].map(index => ({ ...TEXT, id: first + index, language: 'en', forced: false, active: false }));
    engine.text = twins(4);
    engine.emit('trackschanged');
    const [full, simple] = player.getSubtitles();
    expect(simple.id).not.toBe(full.id);
    await player.switchSubtitle(simple.id);
    expect([player.getActiveSubtitleTrackId(), engine.text.map(({ active }) => active)]).toEqual([simple.id, [false, true]]);
    expect(showing()).toHaveLength(1);
    expect(showing()[0]).not.toBe(added[0]);
    // Shaka numbers them anew at another address.
    engine.text = twins(20);
    engine.emit('trackschanged');
    expect(engine.text.map(({ active }) => active)).toEqual([false, true]);
  });

  it('uses the text tracks of the element again for the next stream', async () => {
    const { player, added, video } = await start();
    const count = added.length;
    expect(count).toBe(3);
    player.destroy();
    await new DashPlayer(NEW).initialize(video);
    const engine = FakePlayer.instances[1];
    engine.text = [{ ...TEXT, id: 9, language: 'en', forced: false, active: false }];
    engine.emit('trackschanged');
    expect(added).toHaveLength(count);
  });
});

describe('live', () => {
  it('has a window only while the stream is live', async () => {
    const { player, engine } = await start();
    expect(player.getLiveWindow()).toBeNull();
    engine.live = 'live';
    engine.range = { start: 100, end: 130 };
    expect(player.getLiveWindow()).toEqual({ kind: 'live', start: 100, edge: 130, target: 128, canSeek: true });
    engine.live = 'event';
    engine.range = { start: 0, end: 4 };
    expect(player.getLiveWindow()).toEqual({ kind: 'event', start: 0, edge: 4, target: 2, canSeek: false });
  });

  it('seeks within the window', async () => {
    const { player, engine, video } = await start();
    player.seekLive(5);
    expect(video.currentTime).toBe(0);
    engine.live = 'live';
    engine.range = { start: 100, end: 130 };
    for (const [time, position] of [[undefined, 128], [110, 110], [1, 100], [999, 130], [NaN, 130]] as const) {
      player.seekLive(time);
      expect(video.currentTime).toBe(position);
    }
  });

  it('waits for a server that is away, but not for ever', async () => {
    const { engine, report } = await start();
    jest.useFakeTimers();
    engine.live = 'live';
    engine.emit('error', http(503, RequestType.SEGMENT));
    expect(engine.retryStreaming).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(18_000);
    engine.emit('error', http(503, RequestType.MANIFEST, Severity.RECOVERABLE));
    // The server is back.
    engine.ask(RequestType.MANIFEST);
    engine.emit('segmentappended');
    jest.advanceTimersByTime(11_000);
    engine.emit('error', http(503, RequestType.SEGMENT));
    jest.advanceTimersByTime(19_999);
    expect(report).not.toHaveBeenCalled();
    // The server does not answer at all, so no other error comes.
    jest.advanceTimersByTime(1);
    engine.emit('error', http(503, RequestType.MANIFEST, Severity.RECOVERABLE));
    expect(report.mock.calls).toEqual([[expect.objectContaining({ code: 'unavailable', backend: 'dash' })]]);
    jest.useRealTimers();
  });
});

describe('outages of a live stream', () => {
  const refusal = (code: 'cors' | 'authorization', type = RequestType.MANIFEST, severity = Severity.RECOVERABLE) =>
    new shaka.util.Error(severity, Category.NETWORK, Code.HTTP_ERROR, OLD, new PlaybackError(code, 'source', 'dash'), type);
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('tells two short ones apart while it is paused, when no segments load', async () => {
    const { engine, report } = await start();
    engine.live = 'live';
    engine.emit('error', http(503, RequestType.MANIFEST, Severity.RECOVERABLE));
    engine.ask(RequestType.MANIFEST);
    jest.advanceTimersByTime(60_000);
    engine.emit('error', http(503, RequestType.MANIFEST, Severity.RECOVERABLE));
    expect(report).not.toHaveBeenCalled();
  });

  it('forgets a segment that is not needed after a seek to what has loaded', async () => {
    const { engine, report, video } = await start();
    engine.live = 'live';
    engine.emit('error', http(503, RequestType.SEGMENT));
    Object.defineProperty(video, 'buffered', { value: { length: 1, start: () => 5, end: () => 30 } });
    video.currentTime = 40;
    video.dispatchEvent(new Event('seeking'));
    jest.advanceTimersByTime(10_000);
    video.currentTime = 10;
    video.dispatchEvent(new Event('seeking'));
    jest.advanceTimersByTime(60_000);
    expect(report).not.toHaveBeenCalled();
  });

  it('says nothing after the player was closed', async () => {
    const { engine, report, player } = await start();
    engine.live = 'live';
    engine.emit('error', http(503, RequestType.SEGMENT));
    player.destroy();
    jest.advanceTimersByTime(60_000);
    expect(report).not.toHaveBeenCalled();
  });

  it('ends when its segments stay away, although the manifest loads', async () => {
    const { engine, report } = await start();
    engine.live = 'live';
    engine.emit('error', http(503, RequestType.SEGMENT));
    engine.ask(RequestType.MANIFEST);
    jest.advanceTimersByTime(20_000);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ code: 'unavailable' }));
  });

  it('plays on without its manifest while segments load, and ends once they stop', async () => {
    const { engine, report } = await start();
    engine.live = 'live';
    // The only error, as the next request for the manifest gets no answer.
    engine.emit('error', http(503, RequestType.MANIFEST, Severity.RECOVERABLE));
    for (let i = 0; i < 6; i++) {
      jest.advanceTimersByTime(10_000);
      engine.emit('segmentappended');
    }
    jest.advanceTimersByTime(19_999);
    expect(report).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(report.mock.calls).toEqual([[expect.objectContaining({ code: 'unavailable', stage: 'manifest' })]]);
  });

  it('waits when an error page lacks CORS headers, but not for ever', async () => {
    const { engine, report } = await start();
    engine.live = 'live';
    engine.emit('error', refusal('cors'));
    engine.emit('error', refusal('cors', RequestType.SEGMENT, Severity.CRITICAL));
    expect(engine.retryStreaming).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
    jest.advanceTimersByTime(20_000);
    expect(report.mock.calls).toEqual([[expect.objectContaining({ code: 'cors' })]]);
  });

  it('ends at once when the server refuses, or when CORS fails before it has played', async () => {
    const refused = await start();
    refused.engine.live = 'live';
    refused.engine.emit('error', refusal('authorization'));
    expect(refused.report).toHaveBeenCalledWith(expect.objectContaining({ code: 'authorization' }));
    const unplayed = await start();
    unplayed.engine.live = 'live';
    unplayed.state.played = 0;
    unplayed.engine.emit('error', refusal('cors', RequestType.SEGMENT, Severity.CRITICAL));
    expect(unplayed.report).toHaveBeenCalledWith(expect.objectContaining({ code: 'cors' }));
  });
});

describe('errors', () => {
  const error = (category: shaka.util.Error.Category, code: shaka.util.Error.Code, severity = Severity.CRITICAL) =>
    new shaka.util.Error(severity, category, code);

  it.each([
    ['a refused address', http(403, RequestType.MANIFEST), 'authorization', 'manifest'],
    ['a missing segment', http(404, RequestType.SEGMENT), 'unavailable', 'source'],
    ['no connection', new shaka.util.Error(Severity.CRITICAL, Category.NETWORK, Code.HTTP_ERROR, OLD, null, RequestType.MANIFEST), 'unavailable', 'manifest'],
    ['a broken manifest', error(Category.MANIFEST, Code.DASH_INVALID_XML), 'corrupt', 'manifest'],
    ['formats that the browser lacks', error(Category.MANIFEST, Code.CONTENT_UNSUPPORTED_BY_BROWSER), 'unsupported', 'manifest'],
    ['a protected stream', error(Category.DRM, Code.NO_RECOGNIZED_KEY_SYSTEMS), 'unsupported', 'manifest'],
    ['media that does not decode', error(Category.MEDIA, Code.VIDEO_ERROR), 'decode', 'decode'],
    ['an exception', new TypeError('private'), 'unknown', 'playback'],
  ])('reports %s once, without its address', async (_name, failure, code, stage) => {
    const { engine, report } = await start();
    engine.emit('error', failure);
    engine.emit('error', failure);
    expect(report.mock.calls).toEqual([[expect.objectContaining({ code, stage, backend: 'dash' })]]);
    expect(JSON.stringify(report.mock.calls)).not.toMatch(/private|https:/);
  });

  it('says nothing about what Shaka or the player itself deals with', async () => {
    const { engine, report, player } = await start();
    engine.emit('error', error(Category.MEDIA, Code.VIDEO_ERROR, Severity.RECOVERABLE));
    engine.emit('error', error(Category.PLAYER, Code.LOAD_INTERRUPTED));
    player.destroy();
    engine.emit('error', error(Category.MEDIA, Code.VIDEO_ERROR));
    expect(report).not.toHaveBeenCalled();
  });

  it('asks for no license, also when the manifest names a server', async () => {
    const { engine } = await start();
    for (const type of [RequestType.LICENSE, RequestType.SERVER_CERTIFICATE]) expect(() => engine.ask(type)).toThrow();
    expect(() => engine.ask(RequestType.SEGMENT)).not.toThrow();
  });

  it('asks for nothing more after it, until there is another address', async () => {
    const { engine, player, report } = await start();
    engine.live = 'live';
    engine.ask(RequestType.MANIFEST);
    engine.emit('error', http(403, RequestType.MANIFEST, Severity.RECOVERABLE));
    expect(report).toHaveBeenCalledTimes(1);
    expect(() => engine.ask(RequestType.MANIFEST)).toThrow();
    await player.renew(NEW);
    await flush();
    expect(() => engine.ask(RequestType.MANIFEST)).not.toThrow();
  });

  it('reports a manifest that does not load', async () => {
    FakePlayer.supported = true;
    const { engine, report, player } = await start();
    engine.load.mockRejectedValueOnce(http(403, RequestType.MANIFEST));
    await player.renew(NEW);
    await flush();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ code: 'authorization' }));
  });
});

describe('another address', () => {
  it('asks for one when the server refuses, and goes on where it was', async () => {
    const renewSource = jest.fn().mockResolvedValue(NEW);
    const { engine, report, video } = await start({ renewSource, mediaId: 'film' });
    video.currentTime = 12;
    video.playbackRate = 1.5;
    engine.emit('error', http(403, RequestType.SEGMENT));
    await flush();
    expect(renewSource).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 'film', url: OLD }));
    expect(engine.unload).toHaveBeenCalled();
    expect(engine.load).toHaveBeenLastCalledWith(NEW, 12, 'application/dash+xml');
    expect(video.playbackRate).toBe(1.5);
    expect(report).not.toHaveBeenCalled();
  });

  it('asks as soon as a live manifest is refused, which Shaka would try for ever', async () => {
    const renewSource = jest.fn().mockResolvedValue(NEW);
    const { engine, video } = await start({ renewSource });
    engine.live = 'live';
    engine.range = { start: 100, end: 130 };
    video.currentTime = 127.5;
    video.dispatchEvent(new Event('timeupdate'));
    // The stream goes on while the video waits.
    engine.range = { start: 106, end: 136 };
    engine.emit('error', http(403, RequestType.MANIFEST, Severity.RECOVERABLE));
    await flush();
    expect(engine.load).toHaveBeenLastCalledWith(NEW, null, 'application/dash+xml');
    video.currentTime = 125;
    video.dispatchEvent(new Event('playing'));
    expect(video.currentTime).toBe(134);
  });

  it('goes on at the live edge when the first new address is refused too', async () => {
    const renewSource = jest.fn().mockResolvedValueOnce('https://media.example.com/refused.mpd').mockResolvedValueOnce(NEW);
    const { engine, video, state } = await start({ renewSource });
    engine.live = 'live';
    engine.range = { start: 100, end: 130 };
    video.currentTime = 127.5;
    video.dispatchEvent(new Event('timeupdate'));
    engine.unload.mockImplementation(async () => {
      engine.live = 'no';
      state.readyState = 0;
      video.currentTime = 0;
      video.dispatchEvent(new Event('timeupdate'));
    });
    engine.load.mockRejectedValueOnce(http(403, RequestType.MANIFEST));
    engine.emit('error', http(403, RequestType.MANIFEST, Severity.RECOVERABLE));
    await flush();
    await flush();
    expect(renewSource).toHaveBeenCalledTimes(2);
    expect(engine.load).toHaveBeenLastCalledWith(NEW, null, 'application/dash+xml');
  });

  it('goes on at the start when the viewer went back there', async () => {
    const { engine, player, video } = await start();
    video.currentTime = 12;
    await player.renew('https://media.example.com/second.mpd');
    video.currentTime = 0;
    // Nothing has loaded yet, so this is not where the viewer is.
    await player.renew('https://media.example.com/third.mpd');
    expect(engine.load).toHaveBeenLastCalledWith('https://media.example.com/third.mpd', 12, 'application/dash+xml');
    engine.emit('loaded');
    await player.renew(NEW);
    expect(engine.load).toHaveBeenLastCalledWith(NEW, 0, 'application/dash+xml');
  });

  it('leaves a viewer at an earlier moment that they pick before a live stream starts again', async () => {
    const { engine, player, video } = await start();
    engine.live = 'live';
    engine.range = { start: 100, end: 130 };
    video.currentTime = 128;
    video.dispatchEvent(new Event('timeupdate'));
    await player.renew('https://media.example.com/second.mpd');
    player.seekLive(110);
    video.dispatchEvent(new Event('seeking'));
    video.dispatchEvent(new Event('timeupdate'));
    await player.renew(NEW);
    expect(engine.load).toHaveBeenLastCalledWith(NEW, 110, 'application/dash+xml');
    video.dispatchEvent(new Event('playing'));
    expect(video.currentTime).toBe(110);
  });

  it('leaves a viewer who has gone back in a live stream where they are', async () => {
    const { engine, player, video } = await start();
    engine.live = 'live';
    engine.range = { start: 100, end: 130 };
    video.currentTime = 110;
    video.dispatchEvent(new Event('timeupdate'));
    await player.renew(NEW);
    await flush();
    expect(engine.load).toHaveBeenLastCalledWith(NEW, 110, 'application/dash+xml');
  });

  it('keeps the picked quality and the language of the audio, and adapts when the quality is gone', async () => {
    const { engine, player } = await start();
    player.setQualityLevel(0);
    await player.switchAudioTrack(player.getAudioTracks()[1].id);
    expect(engine.config.at(-1)?.preferredAudio).toEqual([expect.objectContaining({ language: 'de', channelCount: 2 })]);
    await player.renew(NEW);
    engine.emit('loaded');
    expect([player.getRequestedLevel(), engine.chosen()]).toEqual([0, expect.objectContaining({ video: expect.objectContaining({ height: 360 }) })]);
    engine.video = engine.video.filter(({ height }) => height !== 360);
    engine.emit('loaded');
    expect(engine.config.at(-1)).toEqual({ abr: { enabled: true } });
    expect(player.getRequestedLevel()).toBe(-1);
  });

  it('opens only the last of two addresses', async () => {
    const { engine, player } = await start();
    engine.load.mockClear();
    await Promise.all([player.renew('https://media.example.com/skipped.mpd'), player.renew(NEW)]);
    await flush();
    expect(engine.load.mock.calls.map(([url]) => url)).toEqual([NEW]);
  });

  it('can be set before the player is opened', async () => {
    const player = new DashPlayer(OLD);
    await player.renew(NEW);
    await player.initialize(document.createElement('video'));
    expect(FakePlayer.instances[0].load).toHaveBeenCalledWith(NEW, null, 'application/dash+xml');
  });
});

describe('detachableVideo', () => {
  it('empties the element once, and then keeps Shaka away from it', () => {
    const video = document.createElement('video');
    video.load = jest.fn();
    const { element, detach } = detachableVideo(video);
    const listener = jest.fn();
    element.addEventListener('pause', listener);
    element.src = 'blob:stream';
    element.disableRemotePlayback = true;
    expect([element.getAttribute('src'), video.getAttribute('src')]).toEqual(['blob:stream', 'blob:stream']);
    detach();
    detach();
    expect([video.hasAttribute('src'), video.load]).toEqual([false, expect.any(Function)]);
    expect(video.load).toHaveBeenCalledTimes(1);

    video.src = 'https://media.example.com/next.mp4';
    element.removeAttribute('src');
    element.load();
    element.currentTime = 5;
    element.src = 'blob:late';
    expect(video.src).toBe('https://media.example.com/next.mp4');
    expect(video.load).toHaveBeenCalledTimes(1);
    element.removeEventListener('pause', listener);
    video.dispatchEvent(new Event('pause'));
    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves a source alone that is not from Shaka', () => {
    const video = document.createElement('video');
    video.load = jest.fn();
    const { detach } = detachableVideo(video);
    video.src = 'https://media.example.com/next.mp4';
    detach();
    expect([video.hasAttribute('src'), video.load]).toEqual([true, video.load]);
    expect(video.load).not.toHaveBeenCalled();
  });
});
