// hls.js is mocked so initialize() never loads the real streaming engine and
// the dynamic `import('hls.js')` inside HLSPlayer resolves to this stub.
jest.mock('hls.js', () => {
  const instances: MockHlsInstance[] = [];
  const RealHls = jest.requireActual('hls.js');

  interface MockHlsInstance {
    loadSource: jest.Mock;
    attachMedia: jest.Mock;
    destroy: jest.Mock;
    recoverMediaError: jest.Mock;
    on: jest.Mock;
    off: jest.Mock;
    emit: (event: string) => void;
    audioTracks: Array<{ id: number; name: string; lang?: string; audioCodec?: string }>;
    levels: Array<{ height: number; bitrate: number; name: string; videoCodec?: string }>;
    audioTrack: number;
    subtitleTrack: number;
    subtitleDisplay: boolean;
    subtitleTracks: Array<{ name: string; lang: string; default: boolean; forced: boolean }>;
    playingLevel: number;
    manualLevel: number;
    currentLevel: number;
  }

  const Events = {
    ERROR: 'hlsError',
    MANIFEST_PARSED: 'hlsManifestParsed',
    LEVEL_SWITCHED: 'hlsLevelSwitched',
    AUDIO_TRACKS_UPDATED: 'hlsAudioTracksUpdated',
    AUDIO_TRACK_SWITCHING: 'hlsAudioTrackSwitching',
    SUBTITLE_TRACKS_UPDATED: 'hlsSubtitleTracksUpdated',
    SUBTITLE_TRACK_SWITCH: 'hlsSubtitleTrackSwitch',
    LEVELS_UPDATED: 'hlsLevelsUpdated',
  };

  class MockHls {
    static isSupported = jest.fn(() => true);
    static instances = instances;
    static Events = Events;
    static DefaultConfig = RealHls.DefaultConfig;
    static ErrorTypes = RealHls.ErrorTypes;
    static ErrorDetails = RealHls.ErrorDetails;
    static reset() {
      instances.length = 0;
      MockHls.isSupported.mockReset();
      MockHls.isSupported.mockReturnValue(true);
    }

    loadSource = jest.fn();
    attachMedia = jest.fn();
    destroy = jest.fn();
    recoverMediaError = jest.fn();
    audioTracks: MockHlsInstance['audioTracks'] = [];
    levels: MockHlsInstance['levels'] = [];
    audioTrack = -1;
    subtitleTrack = -1;
    subtitleDisplay = true;
    subtitleTracks: MockHlsInstance['subtitleTracks'] = [];
    // As in hls.js: setting currentLevel pins a level, reading it gives the one that plays.
    playingLevel = -1;
    manualLevel = -1;
    get currentLevel() { return this.playingLevel; }
    set currentLevel(level: number) { this.manualLevel = level; }

    private listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    on = jest.fn((event: string, cb: (...args: unknown[]) => void) => {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event)!.add(cb);
    });
    off = jest.fn((event: string, cb: (...args: unknown[]) => void) => {
      this.listeners.get(event)?.delete(cb);
    });
    emit(event: string) {
      this.listeners.get(event)?.forEach((cb) => cb());
    }

    constructor(readonly config: Record<string, unknown>) {
      instances.push(this);
    }
  }

  return { __esModule: true, default: MockHls };
});

import HlsImport from 'hls.js';
jest.mock('../src/support/watch-playback', () => ({ watchPlayback: jest.fn().mockResolvedValue(undefined) }));
import { watchPlayback } from '../src/support/watch-playback';
import { HLSPlayer, isHlsUrl } from '../src/players/hls-player';
import { parseHlsCodec } from '../src/utils/stream-codec';

// The mock exposes a test-only static surface that hls.js's real types lack.
const MockHls = HlsImport as unknown as {
  isSupported: jest.Mock;
  reset: () => void;
  Events: { MANIFEST_PARSED: string; LEVEL_SWITCHED: string; AUDIO_TRACKS_UPDATED: string; AUDIO_TRACK_SWITCHING: string; LEVELS_UPDATED: string };
  instances: Array<{
    config: Record<string, unknown>;
    loadSource: jest.Mock;
    attachMedia: jest.Mock;
    destroy: jest.Mock;
    recoverMediaError: jest.Mock;
    on: jest.Mock;
    off: jest.Mock;
    emit: (event: string) => void;
    audioTracks: Array<{ id: number; name: string; lang?: string; audioCodec?: string }>;
    levels: Array<{ height: number; bitrate: number; name: string; videoCodec?: string }>;
    audioTrack: number;
    subtitleTrack: number;
    subtitleDisplay: boolean;
    subtitleTracks: Array<{ name: string; lang: string; default: boolean; forced: boolean }>;
    playingLevel: number;
    manualLevel: number;
    currentLevel: number;
  }>;
};

const HLS_URL = 'https://example.com/stream.m3u8';

beforeEach(() => {
  MockHls.reset();
});

describe('isHlsUrl', () => {
  it('identifies plain .m3u8 URLs', () => {
    expect(isHlsUrl('https://example.com/stream.m3u8')).toBe(true);
  });

  it('identifies .m3u8 URLs with a query string', () => {
    expect(isHlsUrl('https://cdn.example.com/master.m3u8?token=abc123')).toBe(true);
  });

  it('identifies .m3u8 URLs with a hash fragment', () => {
    expect(isHlsUrl('https://example.com/playlist.m3u8#t=10')).toBe(true);
  });

  it('is case-insensitive about the extension', () => {
    expect(isHlsUrl('https://example.com/STREAM.M3U8')).toBe(true);
  });

  it('identifies URLs carrying an HLS MIME hint', () => {
    expect(isHlsUrl('https://example.com/play?type=application/x-mpegurl')).toBe(true);
    expect(isHlsUrl('https://example.com/play?type=application/vnd.apple.mpegurl')).toBe(true);
  });

  it('rejects non-HLS video URLs', () => {
    expect(isHlsUrl('https://example.com/video.mp4')).toBe(false);
    expect(isHlsUrl('https://example.com/movie.mkv')).toBe(false);
  });

  it('rejects empty or non-string input', () => {
    expect(isHlsUrl('')).toBe(false);
    expect(isHlsUrl(undefined as unknown as string)).toBe(false);
  });
});

describe('HLSPlayer.initialize', () => {
  it('loads the source via hls.js when Hls.isSupported() is true', async () => {
    MockHls.isSupported.mockReturnValue(true);
    const player = new HLSPlayer(HLS_URL);
    const video = document.createElement('video');

    await player.initialize(video);

    expect(MockHls.instances).toHaveLength(1);
    const hls = MockHls.instances[0];
    expect(hls.loadSource).toHaveBeenCalledWith(HLS_URL);
    expect(hls.attachMedia).toHaveBeenCalledWith(video);
    // hls.js drives playback — the element's src is left untouched.
    expect(video.getAttribute('src')).toBeNull();
  });

  it('sets videoEl.src directly when Hls.isSupported() is false (native HLS)', async () => {
    MockHls.isSupported.mockReturnValue(false);
    const player = new HLSPlayer(HLS_URL);
    const video = document.createElement('video');

    await player.initialize(video);

    expect(video.src).toBe(HLS_URL);
    // hls.js is never instantiated on the native path.
    expect(MockHls.instances).toHaveLength(0);
  });

  it('resolves to an HLSPlayerFile with the url and an empty quality list', async () => {
    const player = new HLSPlayer(HLS_URL);
    const file = await player.initialize(document.createElement('video'));
    expect(file).toEqual({ url: HLS_URL, qualityLevels: [] });
  });
});

describe('HLSPlayer with a request policy', () => {
  const rule = { origins: ['https://example.com'] };

  it('replaces the loader of hls.js only when there is a policy', async () => {
    await new HLSPlayer(HLS_URL).initialize(document.createElement('video'));
    await new HLSPlayer(HLS_URL, { rules: [rule] }).initialize(document.createElement('video'));
    const [plain, authorized] = MockHls.instances;
    expect(plain.config).not.toHaveProperty('loader');
    expect(authorized.config.loader).toEqual(expect.any(Function));
    expect(authorized.config).toHaveProperty('fragLoadPolicy');
  });

  it('gives native HLS the credentials of the policy, and takes them back', async () => {
    MockHls.isSupported.mockReturnValue(false);
    const video = document.createElement('video');
    const player = new HLSPlayer(HLS_URL, { rules: [{ ...rule, credentials: 'include' }] });
    await player.initialize(video);
    expect(video).toHaveAttribute('crossorigin', 'use-credentials');
    player.destroy();
    expect(video).not.toHaveAttribute('crossorigin');
  });

  it.each(['manifest', 'segment', 'key'] as const)('says that native HLS cannot send headers for a %s', async kind => {
    MockHls.isSupported.mockReturnValue(false);
    const video = document.createElement('video');
    const player = new HLSPlayer(HLS_URL, { rules: [{ ...rule, kinds: [kind], headers: { Authorization: 'x' } }] });
    await expect(player.initialize(video)).rejects.toMatchObject({ detail: { code: 'headers_unsupported', backend: 'hls' } });
    expect(video).not.toHaveAttribute('src');
  });
});

describe('HLSPlayer.destroy', () => {
  it('calls hls.destroy()', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    const hls = MockHls.instances[0];

    player.destroy();

    expect(hls.destroy).toHaveBeenCalledTimes(1);
  });

  it('is safe to call on the native HLS path (no hls.js instance)', async () => {
    MockHls.isSupported.mockReturnValue(false);
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    expect(() => player.destroy()).not.toThrow();
  });

  it('is safe to call before initialize()', () => {
    expect(() => new HLSPlayer(HLS_URL).destroy()).not.toThrow();
  });

  describe('while hls.js is still loading', () => {
    // The source that replaced the stream before hls.js arrived.
    const OTHER_SOURCE = 'https://example.com/other.mp4';

    it('leaves the video element alone when hls.js is supported', async () => {
      MockHls.isSupported.mockReturnValue(true);
      const player = new HLSPlayer(HLS_URL);
      const video = document.createElement('video');

      const loading = player.initialize(video);
      player.destroy();
      video.src = OTHER_SOURCE;
      const file = await loading;

      expect(MockHls.instances).toHaveLength(0);
      expect(video.src).toBe(OTHER_SOURCE);
      expect(file).toEqual({ url: HLS_URL, qualityLevels: [] });
      expect(player.getQualityLevels()).toEqual([]);
    });

    it('leaves the video element alone on the native HLS path', async () => {
      MockHls.isSupported.mockReturnValue(false);
      const player = new HLSPlayer(HLS_URL);
      const video = document.createElement('video');

      const loading = player.initialize(video);
      player.destroy();
      video.src = OTHER_SOURCE;
      await loading;

      expect(video.src).toBe(OTHER_SOURCE);
    });

    it('attaches nothing to an element that was closed', async () => {
      const player = new HLSPlayer(HLS_URL);
      const video = document.createElement('video');

      const loading = player.initialize(video);
      player.destroy();
      await loading;

      expect(MockHls.instances).toHaveLength(0);
      expect(video.getAttribute('src')).toBeNull();
    });
  });
});

describe('HLSPlayer.getAudioTracks', () => {
  it('maps hls.audioTracks to AudioTrack[]', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    MockHls.instances[0].audioTracks = [
      { id: 0, name: 'English', lang: 'en' },
      { id: 1, name: 'Spanish', lang: 'es' },
    ];

    expect(player.getAudioTracks()).toEqual([
      { id: '0', name: 'English', lang: 'en' },
      { id: '1', name: 'Spanish', lang: 'es' },
    ]);
  });

  it('falls back to "unknown" when a track has no language', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    MockHls.instances[0].audioTracks = [{ id: 0, name: 'Commentary' }];

    expect(player.getAudioTracks()[0].lang).toBe('unknown');
  });

  it('returns an empty array before initialize / on the native path', () => {
    expect(new HLSPlayer(HLS_URL).getAudioTracks()).toEqual([]);
  });
});

it('turns off a stream subtitle that the browser shows beside another one', async () => {
  const video = document.createElement('video');
  const [file, otherFile, en, es] = Array.from({ length: 4 }, () => ({ kind: 'subtitles', mode: 'disabled' }));
  for (const track of [file, otherFile]) {
    const node = document.createElement('track');
    Object.defineProperty(node, 'track', { value: track });
    video.append(node);
  }
  const tracks = Object.assign(new EventTarget(), { 0: file, 1: otherFile, 2: en, 3: es, length: 4 });
  Object.defineProperty(video, 'textTracks', { value: tracks });
  const player = new HLSPlayer(HLS_URL);
  const initialized = player.initialize(video);
  await new Promise((resolve) => setTimeout(resolve));
  const change = (modes: Array<[{ mode: string }, string]>) => {
    modes.forEach(([track, mode]) => { track.mode = mode; });
    tracks.dispatchEvent(new Event('change'));
    return [file, otherFile, en, es].map(({ mode }) => mode === 'showing');
  };

  expect(change([[es, 'showing']])).toEqual([false, false, false, true]);
  expect(change([[en, 'showing']])).toEqual([false, false, false, true]);
  // The viewer picks another one in the menu of the browser.
  expect(change([[es, 'disabled'], [en, 'showing']])).toEqual([false, false, true, false]);
  expect(change([[en, 'disabled'], [file, 'showing']])).toEqual([true, false, false, false]);
  expect(change([[en, 'showing']])).toEqual([true, false, false, false]);
  // The files belong to the page.
  expect(change([[otherFile, 'showing']])).toEqual([true, true, false, false]);

  player.destroy();
  expect(change([[otherFile, 'disabled'], [en, 'showing']])).toEqual([true, false, true, false]);
  await initialized.catch(() => {});
});

describe('HLSPlayer on the native path', () => {
  type NativeTrack = { label: string; language: string; enabled: boolean };

  /** Safari's `audioTracks`: an array-like list that reports its changes as events. */
  class FakeAudioTracks extends EventTarget {
    [index: number]: NativeTrack;
    length = 0;
    set(tracks: NativeTrack[]) {
      for (let i = 0; i < this.length; i++) delete this[i];
      Object.assign(this, tracks);
      this.length = tracks.length;
      this.dispatchEvent(new Event('addtrack'));
    }
  }

  const english = () => ({ label: 'English', language: 'en', enabled: true });
  const japanese = () => ({ label: '', language: 'ja', enabled: false });
  const unnamed = () => ({ label: '', language: '', enabled: false });

  async function loadNative(audioTracks?: unknown) {
    MockHls.isSupported.mockReturnValue(false);
    const player = new HLSPlayer(HLS_URL);
    const video = document.createElement('video');
    // jsdom has a list of its own, so a browser without one is set up here too.
    Object.defineProperty(video, 'audioTracks', { value: audioTracks });
    await player.initialize(video);
    return player;
  }

  it('lists the audio tracks of the browser and the enabled one', async () => {
    const native = new FakeAudioTracks();
    const player = await loadNative(native);
    expect(player.getAudioTracks()).toEqual([]);
    expect(player.getActiveAudioTrackId()).toBeNull();

    native.set([english(), japanese(), unnamed()]);
    expect(player.getAudioTracks()).toEqual([
      { id: '0', name: 'English', lang: 'en' },
      { id: '1', name: 'ja', lang: 'ja' },
      { id: '2', name: 'Track 3', lang: 'unknown' },
    ]);
    expect(player.getActiveAudioTrackId()).toBe('0');
  });

  it('enables only the selected track and ignores an unknown one', async () => {
    const native = new FakeAudioTracks();
    const player = await loadNative(native);
    native.set([english(), japanese()]);
    const enabled = () => Array.from(native as ArrayLike<NativeTrack>, (track) => track.enabled);

    await player.switchAudioTrack('1');
    expect(enabled()).toEqual([false, true]);
    expect(player.getActiveAudioTrackId()).toBe('1');

    await player.switchAudioTrack('7');
    await player.switchAudioTrack('not-a-number');
    expect(enabled()).toEqual([false, true]);
  });

  it('reports track list changes until it is unsubscribed or destroyed', async () => {
    const native = new FakeAudioTracks();
    const player = await loadNative(native);
    const first = jest.fn();
    const second = jest.fn();
    const unsubscribe = player.onMetadataChange(first);
    player.onMetadataChange(second);

    ['addtrack', 'removetrack', 'change'].forEach((name) => native.dispatchEvent(new Event(name)));
    expect(first).toHaveBeenCalledTimes(3);

    unsubscribe();
    native.dispatchEvent(new Event('change'));
    expect(first).toHaveBeenCalledTimes(3);
    expect(second).toHaveBeenCalledTimes(4);

    // The element goes on to play other sources.
    player.destroy();
    native.set([english(), japanese()]);
    expect(second).toHaveBeenCalledTimes(4);
    expect(player.getAudioTracks()).toEqual([]);
  });

  it('works in a browser that does not list audio tracks', async () => {
    const player = await loadNative();
    expect(player.getAudioTracks()).toEqual([]);
    expect(player.getActiveAudioTrackId()).toBeNull();
    await expect(player.switchAudioTrack('0')).resolves.toBeUndefined();
    expect(() => player.onMetadataChange(jest.fn())()).not.toThrow();
  });

  it('subscribes safely to a list that reports no events, as in jsdom', async () => {
    const player = await loadNative([]);
    expect(() => player.onMetadataChange(jest.fn())()).not.toThrow();
  });

  it('reports what each engine lets a page select', async () => {
    const none = { audioSelection: false, qualitySelection: false };
    expect(new HLSPlayer(HLS_URL).getCapabilities()).toEqual(none);
    expect((await loadNative()).getCapabilities()).toEqual(none);
    expect((await loadNative(new FakeAudioTracks())).getCapabilities()).toEqual({ ...none, audioSelection: true });

    MockHls.isSupported.mockReturnValue(true);
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    expect(player.getCapabilities()).toEqual({ audioSelection: true, qualitySelection: true });
  });

  it('says which engine plays the stream', async () => {
    expect(new HLSPlayer(HLS_URL).getPlaybackPath()).toBeNull();
    expect((await loadNative()).getPlaybackPath()).toEqual({ engine: 'native-hls', audioDecoder: 'browser' });

    MockHls.isSupported.mockReturnValue(true);
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    expect(player.getPlaybackPath()).toEqual({ engine: 'hls.js', audioDecoder: 'browser' });
  });
});

describe('HLSPlayer.getQualityLevels', () => {
  it('maps hls.levels to QualityLevel[]', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    MockHls.instances[0].levels = [
      { height: 1080, bitrate: 5_000_000, name: '1080p' },
      { height: 720, bitrate: 2_500_000, name: '' },
    ];

    expect(player.getQualityLevels()).toEqual([
      { index: 0, height: 1080, bitrate: 5_000_000, name: '1080p' },
      // Empty name → derived from height.
      { index: 1, height: 720, bitrate: 2_500_000, name: '720p' },
    ]);
  });

  it('returns an empty array before initialize', () => {
    expect(new HLSPlayer(HLS_URL).getQualityLevels()).toEqual([]);
  });
});

describe('HLSPlayer track switching', () => {
  it('switchAudioTrack sets hls.audioTrack', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));

    await player.switchAudioTrack('2');

    expect(MockHls.instances[0].audioTrack).toBe(2);
  });

  it('switchAudioTrack ignores a non-numeric track id', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));

    await player.switchAudioTrack('not-a-number');

    expect(MockHls.instances[0].audioTrack).toBe(-1);
  });

  it('setQualityLevel pins the level in hls.js', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));

    player.setQualityLevel(1);

    expect(MockHls.instances[0].manualLevel).toBe(1);
  });

  it('setQualityLevel(-1) restores automatic ABR selection', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    player.setQualityLevel(3);

    player.setQualityLevel(-1);

    expect(MockHls.instances[0].manualLevel).toBe(-1);
  });
});

describe('HLSPlayer selection state', () => {
  it('reports the audio track that hls.js selected', async () => {
    const player = new HLSPlayer(HLS_URL);
    expect(player.getActiveAudioTrackId()).toBeNull();
    await player.initialize(document.createElement('video'));
    expect(player.getActiveAudioTrackId()).toBeNull();

    MockHls.instances[0].audioTrack = 0;
    expect(player.getActiveAudioTrackId()).toBe('0');
    await player.switchAudioTrack('2');
    expect(player.getActiveAudioTrackId()).toBe('2');
  });

  it('keeps the requested level apart from the playing one', async () => {
    const player = new HLSPlayer(HLS_URL);
    expect(player.getRequestedLevel()).toBe(-1);
    await player.initialize(document.createElement('video'));
    const hls = MockHls.instances[0];

    // ABR adapts: the request stays Auto.
    hls.playingLevel = 2;
    expect(player.getRequestedLevel()).toBe(-1);
    expect(player.getCurrentLevel()).toBe(2);

    // A pin is requested at once and plays later.
    player.setQualityLevel(0);
    expect(player.getRequestedLevel()).toBe(0);
    expect(player.getCurrentLevel()).toBe(2);

    player.setQualityLevel(-1);
    expect(player.getRequestedLevel()).toBe(-1);
  });

  it('follows the pin when hls.js removes a level', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    const hls = MockHls.instances[0];
    player.setQualityLevel(2);
    const requested: number[] = [];
    player.onMetadataChange(() => requested.push(player.getRequestedLevel()));

    hls.manualLevel = 1;
    hls.emit(MockHls.Events.LEVELS_UPDATED);

    expect(requested).toEqual([1]);
  });
});

describe('HLSPlayer misc', () => {
  it('lists no subtitles before initialization', () => {
    expect(new HLSPlayer(HLS_URL).getSubtitles()).toEqual([]);
  });

  it('isCompatible matches .m3u8 URLs only', () => {
    expect(HLSPlayer.isCompatible('https://example.com/a.m3u8')).toBe(true);
    expect(HLSPlayer.isCompatible('https://example.com/a.mp4')).toBe(false);
  });
});

describe('parseHlsCodec', () => {
  it('maps known MIME codec families to human labels', () => {
    expect(parseHlsCodec('avc1.640028')).toBe('H.264 (AVC)');
    expect(parseHlsCodec('hvc1.1.6.L93.B0')).toBe('H.265 (HEVC)');
    expect(parseHlsCodec('hev1.1.6.L93.B0')).toBe('H.265 (HEVC)');
    expect(parseHlsCodec('vp09.00.10.08')).toBe('VP9');
    expect(parseHlsCodec('av01.0.04M.08')).toBe('AV1');
  });

  it('is case-insensitive about the codec family', () => {
    expect(parseHlsCodec('AVC1.640028')).toBe('H.264 (AVC)');
  });

  it('falls back to the raw string for unknown families', () => {
    expect(parseHlsCodec('mp4a.40.2')).toBe('mp4a.40.2');
  });

  it('returns null for empty / nullish input', () => {
    expect(parseHlsCodec('')).toBeNull();
    expect(parseHlsCodec(null)).toBeNull();
    expect(parseHlsCodec(undefined)).toBeNull();
  });
});

describe('HLSPlayer.getMetadata', () => {
  it('derives container, codec, bitrate, renditions and audio tracks from the active level', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    const hls = MockHls.instances[0];
    hls.levels = [
      { height: 1080, bitrate: 5_000_000, name: '1080p', videoCodec: 'avc1.640028' },
      { height: 720, bitrate: 2_500_000, name: '720p', videoCodec: 'avc1.64001f' },
    ];
    hls.audioTracks = [{ id: 0, name: 'English', lang: 'en', audioCodec: 'mp4a.40.2' }];
    hls.playingLevel = 1;

    expect(player.getMetadata()).toEqual({
      container: 'HLS',
      videoCodec: 'H.264 (AVC)',
      videoBitrate: 2_500_000,
      streamRenditions: 2,
      audioTracks: [
        { index: 0, codec: 'mp4a.40.2', channels: null, sampleRate: null, language: 'en', bitrate: null },
      ],
    });
  });

  it('falls back to the first level when currentLevel is -1 (ABR not yet settled)', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    const hls = MockHls.instances[0];
    hls.levels = [
      { height: 1080, bitrate: 5_000_000, name: '1080p', videoCodec: 'hvc1.1.6.L93.B0' },
      { height: 720, bitrate: 2_500_000, name: '720p', videoCodec: 'avc1.64001f' },
    ];
    hls.playingLevel = -1;

    const meta = player.getMetadata();
    expect(meta.videoCodec).toBe('H.265 (HEVC)');
    expect(meta.videoBitrate).toBe(5_000_000);
    expect(meta.streamRenditions).toBe(2);
  });

  it('returns an empty object before initialize / on the native path', () => {
    expect(new HLSPlayer(HLS_URL).getMetadata()).toEqual({});
  });
});

describe('HLSPlayer.onMetadataChange', () => {
  it('invokes the callback when a metadata event fires and stops after unsubscribe', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    const hls = MockHls.instances[0];
    const cb = jest.fn();

    const unsubscribe = player.onMetadataChange(cb);
    hls.emit(MockHls.Events.MANIFEST_PARSED);
    hls.emit(MockHls.Events.LEVEL_SWITCHED);
    hls.emit(MockHls.Events.AUDIO_TRACKS_UPDATED);
    hls.emit(MockHls.Events.AUDIO_TRACK_SWITCHING);
    hls.emit(MockHls.Events.LEVELS_UPDATED);
    expect(cb).toHaveBeenCalledTimes(5);

    unsubscribe();
    hls.emit(MockHls.Events.LEVEL_SWITCHED);
    expect(cb).toHaveBeenCalledTimes(5);
  });

  it('keeps a callback that subscribed before hls.js had loaded', async () => {
    const player = new HLSPlayer(HLS_URL);
    const kept = jest.fn();
    const dropped = jest.fn();
    player.onMetadataChange(kept);
    player.onMetadataChange(dropped)();
    await player.initialize(document.createElement('video'));
    MockHls.instances[0].emit(MockHls.Events.MANIFEST_PARSED);
    expect(kept).toHaveBeenCalledTimes(1);
    expect(dropped).not.toHaveBeenCalled();
  });
});

describe('HLS session recovery', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  function videoWithError(code: number) {
    const video = document.createElement('video');
    Object.defineProperty(video, 'error', { value: { code } });
    jest.spyOn(video, 'load').mockImplementation(() => {});
    jest.spyOn(video, 'play').mockResolvedValue(undefined);
    return video;
  }

  it('coalesces a decoder error, restores a paused seek, and reports exhaustion once', async () => {
    const video = videoWithError(3);
    video.currentTime = 12;
    const player = new HLSPlayer(HLS_URL);
    const report = jest.fn();
    player.onPlaybackError(report);
    await player.initialize(video);
    const hls = MockHls.instances[0];
    const callback = hls.on.mock.calls.find(([event]) => event === 'hlsError')?.[1];
    hls.recoverMediaError.mockImplementation(() => { video.currentTime = 0; });
    video.dispatchEvent(new Event('error'));
    callback('hlsError', { fatal: true, type: 'mediaError', details: 'bufferAppendError' });
    jest.advanceTimersByTime(400);
    expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(12);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.load).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();

    video.dispatchEvent(new Event('error'));
    jest.advanceTimersByTime(800);
    expect(hls.recoverMediaError).toHaveBeenCalledTimes(2);
    video.dispatchEvent(new Event('error'));
    video.dispatchEvent(new Event('error'));
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ code: 'decode', backend: 'hls' }));
    player.destroy();
  });

  it('uses native reload and clamps the old position into the new live window', async () => {
    MockHls.isSupported.mockReturnValue(false);
    const video = videoWithError(2);
    video.currentTime = 3;
    Object.defineProperty(video, 'paused', { value: false });
    Object.defineProperty(video, 'seekable', { value: { length: 1, start: () => 8, end: () => 20 } });
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(video);
    video.dispatchEvent(new Event('error'));
    jest.advanceTimersByTime(400);
    expect(video.load).toHaveBeenCalledTimes(1);
    expect(video.play).toHaveBeenCalledTimes(1);
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(8);
    player.destroy();
  });

  it('cancels pending decoder recovery on source replacement', async () => {
    const video = videoWithError(3);
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(video);
    video.dispatchEvent(new Event('error'));
    player.destroy();
    jest.runOnlyPendingTimers();
    expect(MockHls.instances[0].recoverMediaError).not.toHaveBeenCalled();
    expect(video.play).not.toHaveBeenCalled();
  });
});

it('reports fatal manifest authorization failures with safe diagnostics', async () => {
  const player = new HLSPlayer(HLS_URL);
  const report = jest.fn();
  player.onPlaybackError(report);
  await player.initialize(document.createElement('video'));
  const callback = MockHls.instances[0].on.mock.calls.find(([event]) => event === 'hlsError')?.[1];
  const failure = { details: 'manifestLoadError', response: { code: 403, url: HLS_URL + '?token=secret' } };
  callback('hlsError', { ...failure, fatal: false });
  expect(report).not.toHaveBeenCalled();
  callback('hlsError', { ...failure, fatal: true });
  expect(report).toHaveBeenCalledWith(expect.objectContaining({
    code: 'authorization', stage: 'manifest', backend: 'hls', httpStatus: 403, retryable: false,
  }));
  expect(JSON.stringify(report.mock.calls)).not.toContain('secret');
  player.destroy();
  callback('hlsError', { ...failure, fatal: true });
  expect(report).toHaveBeenCalledTimes(1);
});

it('checks a playing stream for a slow network until it is destroyed', async () => {
  const player = new HLSPlayer(HLS_URL);
  const report = jest.fn();
  player.onPlaybackWarning(report);
  const video = document.createElement('video');
  await player.initialize(video);
  expect(watchPlayback).not.toHaveBeenCalled();
  video.dispatchEvent(new Event('timeupdate'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(watchPlayback).toHaveBeenCalledWith(video, { network: true }, expect.any(AbortSignal), expect.any(Function));

  const warning = { code: 'network_slow', message: 'Slow.' } as const;
  jest.mocked(watchPlayback).mock.lastCall![3](warning);
  player.destroy();
  expect(report.mock.calls).toEqual([[warning], [null]]);
});

describe('HLS subtitle selection', () => {
  it('reports a default, selects a forced track by identity, and supports explicit off', async () => {
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(document.createElement('video'));
    const hls = MockHls.instances[0];
    const english = { name: 'English', lang: 'en', default: true, forced: false };
    const forced = { name: 'Signs', lang: 'en', default: false, forced: true };
    hls.subtitleTracks = [english, forced];
    hls.subtitleTrack = 0;
    const [defaultTrack, forcedTrack] = player.getSubtitles();
    expect(defaultTrack.default).toBe(true);
    expect(forcedTrack.forced).toBe(true);
    expect(player.getActiveSubtitleTrackId()).toBe(defaultTrack.id);

    hls.subtitleTracks = [forced, english];
    await player.switchSubtitle(forcedTrack.id);
    expect(hls.subtitleTrack).toBe(0);
    expect(player.getActiveSubtitleTrackId()).toBe(forcedTrack.id);
    await player.switchAudioTrack('2');
    expect(player.getActiveSubtitleTrackId()).toBe(forcedTrack.id);
    await player.switchSubtitle('stale-id');
    expect(player.getActiveSubtitleTrackId()).toBe(forcedTrack.id);
    hls.subtitleTracks = [english];
    await player.switchSubtitle('-1');
    expect(hls.subtitleTrack).toBe(-1);
    expect(player.getActiveSubtitleTrackId()).toBe('-1');
  });

  describe('forced subtitles', () => {
    const english = { name: 'English', lang: 'en', default: false, forced: false };
    const signs = { name: 'Signs', lang: 'en-US', default: false, forced: true };
    const carteles = { name: 'Carteles', lang: 'spa', default: false, forced: true };
    const audio = [{ id: 0, name: 'English', lang: 'eng' }, { id: 1, name: 'Spanish', lang: 'es' }];

    /** Opens a stream with the given tracks and lets hls.js report them. */
    async function open(subtitleTracks: MockHlsInstance['subtitleTracks'], audioTracks: unknown[] = audio) {
      const video = document.createElement('video');
      const player = new HLSPlayer(HLS_URL);
      await player.initialize(video);
      const hls = MockHls.instances[0];
      Object.assign(hls, { subtitleTracks, audioTracks, audioTrack: audioTracks.length ? 0 : -1 });
      const emit = async (event: string) => {
        hls.emit(event);
        await Promise.resolve();
      };
      await emit('hlsSubtitleTracksUpdated');
      const shown = () => (hls.subtitleDisplay ? hls.subtitleTracks[hls.subtitleTrack]?.name : undefined);
      const id = (name: string) => player.getSubtitles().find((track) => track.name === name)!.id;
      const switchAudio = async (index: number) => {
        await player.switchAudioTrack(String(index));
        await emit('hlsAudioTrackSwitching');
      };
      /** As hls.js does it: no track, then the event, then the first one in the old language. */
      const changeGroup = async (tracks: MockHlsInstance['subtitleTracks']) => {
        const hadTrack = hls.subtitleTrack !== -1;
        await emit('hlsSubtitleTrackSwitch');
        hls.subtitleTracks = tracks;
        hls.subtitleTrack = -1;
        const updated = emit('hlsSubtitleTracksUpdated');
        if (hadTrack && hls.subtitleTrack === -1) hls.subtitleTrack = tracks.findIndex(({ lang }) => lang.startsWith('en'));
        await updated;
      };
      return { video, player, hls, emit, shown, id, switchAudio, changeGroup };
    }

    it('shows the track in the audio language while subtitles are off, and reports them as off', async () => {
      const { player, shown, id, switchAudio } = await open([english, carteles, signs]);
      expect(shown()).toBe('Signs');
      expect(player.getActiveSubtitleTrackId()).toBe('-1');
      await switchAudio(1);
      expect(shown()).toBe('Carteles');

      await player.switchSubtitle(id('English'));
      await switchAudio(0);
      expect(shown()).toBe('English');
      await player.switchSubtitle('-1');
      expect(shown()).toBe('Signs');
      expect(player.getActiveSubtitleTrackId()).toBe('-1');
    });

    it('keeps a forced track that was picked when the audio changes', async () => {
      const { player, shown, id, switchAudio } = await open([english, carteles, signs]);
      await player.switchSubtitle(id('Signs'));
      expect(player.getActiveSubtitleTrackId()).toBe(id('Signs'));
      await switchAudio(1);
      expect(shown()).toBe('Signs');
    });

    it('leaves the default of the stream alone, and shows nothing in another language', async () => {
      const withDefault = await open([{ ...english, default: true }, signs]);
      expect(withDefault.hls.subtitleTrack).toBe(-1);
      MockHls.instances.length = 0;
      expect((await open([english, carteles])).shown()).toBeUndefined();
    });

    it('needs a single forced track when the audio language is unknown', async () => {
      expect((await open([english, signs], [])).shown()).toBe('Signs');
      MockHls.instances.length = 0;
      expect((await open([english, signs, carteles], [])).shown()).toBeUndefined();
    });

    it('keeps the exact track when a rendition brings another subtitle group', async () => {
      const { player, shown, changeGroup, id } = await open([english, carteles, signs]);
      await changeGroup([carteles, english, signs]);
      expect(shown()).toBe('Signs');

      await player.switchSubtitle(id('English'));
      await changeGroup([signs, english, carteles]);
      expect(shown()).toBe('English');

      // A group without the selected track shows the forced one, and the next group has it again.
      await changeGroup([signs, carteles]);
      expect(shown()).toBe('Signs');
      await changeGroup([signs, english, carteles]);
      expect(shown()).toBe('English');
      expect(player.getActiveSubtitleTrackId()).toBe(id('English'));
    });

    it.each(['nothing', 'Off', 'the forced track'])('stays off in a group without the forced track, after picking %s', async (picked) => {
      const { player, shown, changeGroup, id } = await open([english, carteles, signs]);
      if (picked !== 'nothing') await player.switchSubtitle(picked === 'Off' ? '-1' : id('Signs'));
      await changeGroup([english, carteles]);
      expect(shown()).toBeUndefined();
      expect(player.getActiveSubtitleTrackId()).toBe('-1');
      await changeGroup([carteles, english, signs]);
      expect(shown()).toBe('Signs');
    });

    it('hides them for subtitles of the page, also after an audio change', async () => {
      const { player, shown, switchAudio } = await open([english, carteles, signs]);
      await player.switchSubtitle('-1', { forced: false });
      expect(shown()).toBeUndefined();
      await switchAudio(1);
      expect(shown()).toBeUndefined();
    });

    it('does not take over from a caption track of the page that is showing', async () => {
      const { video, shown, switchAudio } = await open([english, carteles, signs]);
      const node = document.createElement('track');
      Object.defineProperty(node, 'track', { value: { kind: 'subtitles', mode: 'showing' } });
      video.append(node);
      await switchAudio(1);
      expect(shown()).toBe('Signs');
    });

    it('follows the audio on the native path once subtitles were turned off', async () => {
      MockHls.isSupported.mockReturnValue(false);
      const video = document.createElement('video');
      const track = (kind: string, label: string, language: string) => ({ kind, label, language, mode: 'disabled' });
      const [full, en, es] = [track('subtitles', 'English', 'en'), track('forced', 'Signs', 'en'), track('forced', 'Carteles', 'es')];
      const audioTracks = Object.assign(new EventTarget(), {
        0: { label: 'English', language: 'en', enabled: true }, 1: { label: 'Spanish', language: 'es', enabled: false }, length: 2,
      });
      Object.defineProperty(video, 'audioTracks', { value: audioTracks });
      Object.defineProperty(video, 'textTracks', { value: Object.assign(new EventTarget(), { 0: full, 1: en, 2: es, length: 3 }) });
      const player = new HLSPlayer(HLS_URL);
      await player.initialize(video);
      // The browser makes the first choice.
      audioTracks.dispatchEvent(new Event('change'));
      expect([full, en, es].map(({ mode }) => mode)).toEqual(['disabled', 'disabled', 'disabled']);

      await player.switchSubtitle('-1');
      expect(en.mode).toBe('showing');
      expect(player.getActiveSubtitleTrackId()).toBe('-1');
      await player.switchAudioTrack('1');
      audioTracks.dispatchEvent(new Event('change'));
      expect([full, en, es].map(({ mode }) => mode)).toEqual(['disabled', 'disabled', 'showing']);
      player.destroy();
    });
  });

  it('exposes native captions and leaves external and non-caption tracks alone', async () => {
    MockHls.isSupported.mockReturnValue(false);
    const video = document.createElement('video');
    const caption = { kind: 'captions', label: 'English CC', language: 'en', mode: 'disabled' };
    const metadata = { kind: 'metadata', mode: 'hidden' };
    const external = { kind: 'subtitles', mode: 'showing' };
    const node = document.createElement('track');
    Object.defineProperty(node, 'track', { value: external });
    video.append(node);
    const tracks = Object.assign(new EventTarget(), { 0: caption, 1: metadata, 2: external, length: 3 });
    Object.defineProperty(video, 'textTracks', { value: tracks });
    const player = new HLSPlayer(HLS_URL);
    await player.initialize(video);
    const refresh = jest.fn();
    player.onMetadataChange(refresh);
    tracks.dispatchEvent(new Event('addtrack'));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(player.getSubtitles().map(track => track.name)).toEqual(['English CC']);
    const [subtitle] = player.getSubtitles();
    await player.switchSubtitle(subtitle.id);
    expect(caption.mode).toBe('showing');
    await player.switchSubtitle('-1');
    expect(caption.mode).toBe('disabled');
    expect(metadata.mode).toBe('hidden');
    expect(external.mode).toBe('showing');
    player.destroy();
    tracks.dispatchEvent(new Event('change'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

it('clamps live seeks to the latest native DVR window and clears it after VOD transition', async () => {
  MockHls.isSupported.mockReturnValue(false);
  const video = document.createElement('video');
  jest.spyOn(video, 'load').mockImplementation(() => {});
  let start = 25;
  let end = 40;
  let duration = Infinity;
  Object.defineProperty(video, 'duration', { get: () => duration });
  Object.defineProperty(video, 'seekable', { value: { length: 1, start: () => start, end: () => end } });
  const player = new HLSPlayer(HLS_URL);
  await player.initialize(video);
  expect(player.getLiveWindow()?.kind).toBe('unknown');
  player.seekLive(10);
  expect(video.currentTime).toBe(25);
  start = 35;
  end = 50;
  player.seekLive();
  expect(video.currentTime).toBeCloseTo(50, 0);
  start = 49;
  expect(player.getLiveWindow()?.canSeek).toBe(false);
  duration = 50;
  expect(player.getLiveWindow()).toBeNull();
  player.destroy();
});

it('uses the moving engine window and sync position for a live EVENT stream', async () => {
  const player = new HLSPlayer(HLS_URL);
  const video = document.createElement('video');
  await player.initialize(video);
  const hls = MockHls.instances[0];
  const details = { live: true, type: 'EVENT', fragmentStart: 10, edge: 30, targetduration: 2 };
  Object.assign(hls, { media: video, latestLevelDetails: details, liveSyncPosition: 24 });
  Object.defineProperty(video, 'seekable', { value: { length: 1, start: () => 0, end: () => 60 } });
  expect(player.getLiveWindow()).toEqual({ kind: 'event', start: 10, edge: 30, target: 24, canSeek: true });
  player.seekLive(45);
  expect(video.currentTime).toBe(30);
  details.fragmentStart = 15;
  player.seekLive(10);
  expect(video.currentTime).toBe(15);
  details.live = false;
  expect(player.getLiveWindow()).toBeNull();
  player.destroy();
});
