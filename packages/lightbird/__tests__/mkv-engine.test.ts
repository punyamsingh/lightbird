import { MKVPlayer } from '../src/players/mkv-player';
import type { EmbeddedMedia, EmbeddedMediaOptions } from '../src/engine/embedded-media';
import type { DecodeStatus } from '../src/support/decode-support';

const mockWatch = jest.fn();
jest.mock('../src/support/watch-playback', () => ({ watchPlayback: (...args: unknown[]) => mockWatch(...args) }));

const stream = (codec: string, extra = {}) => ({
  type: 'audio', codec, channels: 6, sampleRate: 48000, default: false, forced: false, decodable: true, ...extra,
});

function fakeMedia(audio: ReturnType<typeof stream>[], support: DecodeStatus[], extra = {}) {
  let playing = false;
  return {
    audio,
    subtitles: [{ type: 'subtitle', codec: 'subrip', language: 'eng', forced: true, default: false }],
    chapters: [{ index: 0, title: 'One', startTime: 0, endTime: 5 }],
    hasVideo: true,
    descriptions: audio.map(({ codec }) => ({ type: 'audio', codec })),
    preferredTrack: Math.max(audio.findIndex((s) => s.default && s.decodable), audio.findIndex((s) => s.decodable)),
    browserSupport: jest.fn(async () => support),
    get isPlaying() { return playing; },
    play: jest.fn(() => { playing = true; }),
    stop: jest.fn(() => { playing = false; }),
    showSubtitle: jest.fn(async () => {}),
    hideSubtitle: jest.fn(),
    setSubtitleCanvas: jest.fn(),
    close: jest.fn(() => { playing = false; }),
    ...extra,
  };
}
type FakeMedia = ReturnType<typeof fakeMedia>;

const worker = { postMessage: jest.fn(), onmessage: null as ((event: unknown) => void) | null, terminate: jest.fn() };
let options: EmbeddedMediaOptions;
let video: HTMLVideoElement;
let player: MKVPlayer;

function serve(media: FakeMedia | Promise<FakeMedia>) {
  jest.spyOn(MKVPlayer, '_openMedia').mockImplementation(async (_video, _file, given) => {
    options = given;
    return await media as unknown as EmbeddedMedia;
  });
}

async function openNative(media: FakeMedia) {
  serve(media);
  await player.initialize(video);
  await player.tracksReady;
}

beforeEach(() => {
  jest.clearAllMocks();
  MKVPlayer._workerFactory = () => worker as unknown as Worker;
  jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(true);
  video = document.createElement('video');
  player = new MKVPlayer(new File(['mkv'], 'film.mkv'));
});

afterEach(() => {
  player.destroy();
  MKVPlayer._workerFactory = null;
  jest.restoreAllMocks();
});

it('lists tracks and chapters without FFmpeg', async () => {
  await openNative(fakeMedia([stream('aac', { language: 'eng', title: 'Main' }), stream('aac', { language: 'jpn' })], ['supported', 'supported']));
  expect(player.getAudioTracks()).toEqual([
    { id: '0', name: 'Main - [English]', lang: 'eng' },
    { id: '1', name: 'Track 2 - [Japanese]', lang: 'jpn' },
  ]);
  expect(player.getSubtitles()).toEqual([{ id: '0', name: 'Track 1 - [English] [Forced]', lang: 'eng', type: 'embedded' }]);
  expect(player.getChapters()).toHaveLength(1);
  expect(worker.postMessage).not.toHaveBeenCalled();
});

it('tells styled subtitles and pictures apart, and hands over the canvas for the first', async () => {
  const canvas = document.createElement('canvas');
  const subtitles = [
    { type: 'subtitle', codec: 'ass', header: '[Script Info]', text: true },
    { type: 'subtitle', codec: 'hdmv_pgs_subtitle', text: false },
  ];
  const media = fakeMedia([stream('aac')], ['supported'], { subtitles });
  player.setSubtitleCanvas(canvas);
  await openNative(media);
  expect(player.getSubtitles()).toEqual([
    { id: '0', name: 'Track 1', lang: 'unknown', type: 'embedded', format: 'ass' },
    { id: '1', name: 'Track 2', lang: 'unknown', type: 'embedded', supported: false },
  ]);
  expect(media.setSubtitleCanvas).toHaveBeenLastCalledWith(canvas);
  player.setSubtitleCanvas(null);
  expect(media.setSubtitleCanvas).toHaveBeenLastCalledWith(null);
});

it('reads subtitles without FFmpeg', async () => {
  const media = fakeMedia([stream('aac')], ['supported']);
  await openNative(media);
  await player.switchSubtitle('0');
  expect(media.showSubtitle).toHaveBeenCalledWith(0, '0');
  media.hideSubtitle.mockClear();
  await player.switchSubtitle('-1');
  expect(media.hideSubtitle).toHaveBeenCalled();
  expect(media.showSubtitle).toHaveBeenCalledTimes(1);
  expect(worker.postMessage).not.toHaveBeenCalled();
});

it('leaves the sound to a browser that can decode it', async () => {
  const media = fakeMedia([stream('aac')], ['supported']);
  await openNative(media);
  expect(media.play).not.toHaveBeenCalled();
  expect(player.getActiveAudioTrackId()).toBe('0');
});

it('plays the default track when the browser can decode none', async () => {
  const media = fakeMedia([stream('ac3'), stream('eac3', { default: true })], ['unsupported', 'unsupported']);
  await openNative(media);
  expect(media.play.mock.calls).toEqual([[1]]);
  expect(player.getActiveAudioTrackId()).toBe('1');
  expect(video.src).toContain('blob:');
});

it('does not add sound to a file with one track that the browser plays, and names that track', async () => {
  const media = fakeMedia([stream('ac3', { default: true }), stream('aac')], ['unsupported', 'supported']);
  await openNative(media);
  expect(media.play).not.toHaveBeenCalled();
  expect(player.getActiveAudioTrackId()).toBe('1');
});

it('changes the track without converting the file', async () => {
  const media = fakeMedia([stream('ac3'), stream('dts')], ['unsupported', 'unsupported']);
  await openNative(media);
  const { src } = video;
  await player.switchAudioTrack('1');
  expect(media.play).toHaveBeenLastCalledWith(1);
  expect(player.getActiveAudioTrackId()).toBe('1');
  expect(video.src).toBe(src);
  expect(worker.postMessage).not.toHaveBeenCalled();
});

it('stops its own sound when a converted copy takes over', async () => {
  const media = fakeMedia([stream('ac3'), stream('ac4', { decodable: false })], ['unsupported', 'unsupported']);
  await openNative(media);
  const switching = player.switchAudioTrack('1');
  const { id } = worker.postMessage.mock.calls[0][0];
  expect(media.stop).not.toHaveBeenCalled();
  worker.onmessage?.({ data: { id, type: 'REMUX_DONE', data: new Uint8Array(1), logs: '' } });
  await switching;
  expect(media.stop).toHaveBeenCalled();
});

it('says what plays the file as that changes', async () => {
  const media = fakeMedia([stream('ac3'), stream('ac4', { decodable: false })], ['unsupported', 'unsupported']);
  expect(player.getPlaybackPath()).toBeNull();
  await openNative(media);
  expect(player.getPlaybackPath()).toEqual({ engine: 'native', audioDecoder: 'media-engine' });
  const switching = player.switchAudioTrack('1');
  const { id } = worker.postMessage.mock.calls[0][0];
  worker.onmessage?.({ data: { id, type: 'REMUX_DONE', data: new Uint8Array(1), logs: '' } });
  await switching;
  expect(player.getPlaybackPath()).toEqual({ engine: 'ffmpeg-remux', audioDecoder: 'browser' });
});

describe('when the sound fails or is missing', () => {
  const startPlaying = async () => {
    video.dispatchEvent(new Event('timeupdate'));
    await new Promise((resolve) => setTimeout(resolve));
  };
  const silent = { code: 'audio_unsupported', message: 'No sound.' };

  it('goes on without sound and tells the viewer', async () => {
    const media = fakeMedia([stream('ac3')], ['unsupported']);
    const warned = jest.fn();
    player.onPlaybackWarning(warned);
    await openNative(media);
    options.onAudioError(new Error('damaged'));
    expect(media.stop).toHaveBeenCalled();
    await startPlaying();
    const [, given, , report] = mockWatch.mock.calls.at(-1)!;
    expect(given).toEqual({ streams: media.descriptions });
    report(silent);
    expect(warned).toHaveBeenLastCalledWith(silent);
  });

  it('takes over when an unknown codec turns out to be silent', async () => {
    const media = fakeMedia([stream('wmav2')], ['unknown']);
    const warned = jest.fn();
    player.onPlaybackWarning(warned);
    await openNative(media);
    expect(media.play).not.toHaveBeenCalled();
    await startPlaying();
    mockWatch.mock.calls.at(-1)![3](silent);
    expect(media.play).toHaveBeenCalledWith(0);
    expect(warned).not.toHaveBeenCalledWith(silent);
  });

  it('does not take over from a browser that says it can decode the track', async () => {
    const media = fakeMedia([stream('aac')], ['supported']);
    const warned = jest.fn();
    player.onPlaybackWarning(warned);
    await openNative(media);
    await startPlaying();
    mockWatch.mock.calls.at(-1)![3](silent);
    expect(media.play).not.toHaveBeenCalled();
    expect(warned).toHaveBeenLastCalledWith(silent);
  });
});

it('confirms a file without video through the engine', async () => {
  serve(fakeMedia([stream('flac')], ['supported'], { hasVideo: false }));
  let audioOnly: boolean | undefined;
  jest.spyOn(MKVPlayer, '_canPlayNatively').mockImplementation(async (_url, _timeout, _signal, confirm) => {
    audioOnly = await confirm!();
    return true;
  });
  await player.initialize(video);
  expect(audioOnly).toBe(true);
  expect(worker.postMessage).not.toHaveBeenCalled();
});

describe('closes the engine', () => {
  it('when the player is destroyed', async () => {
    const media = fakeMedia([stream('ac3')], ['unsupported']);
    await openNative(media);
    player.destroy();
    expect(media.close).toHaveBeenCalled();
    expect(options.signal.aborted).toBe(true);
  });

  it('when it opens after the player was destroyed', async () => {
    const media = fakeMedia([stream('ac3')], ['unsupported']);
    let opened!: (media: FakeMedia) => void;
    serve(new Promise((resolve) => { opened = resolve; }));
    await player.initialize(video);
    player.destroy();
    opened(media);
    await player.tracksReady;
    expect(media.close).toHaveBeenCalled();
    expect(media.play).not.toHaveBeenCalled();
  });

  it('when the picture has to be converted', async () => {
    const media = fakeMedia([stream('ac3')], ['unsupported']);
    serve(media);
    jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(false);
    const initializing = player.initialize(video).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve));
    expect(media.close).toHaveBeenCalled();
    expect(media.play).not.toHaveBeenCalled();
    player.destroy();
    await initializing;
  });
});
