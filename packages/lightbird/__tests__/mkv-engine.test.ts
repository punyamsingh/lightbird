import { MKVPlayer } from '../src/players/mkv-player';
import type { EmbeddedMedia, EmbeddedMediaOptions } from '../src/engine/embedded-media';
import type { DecodeStatus } from '../src/support/decode-support';
import { PlaybackError } from '../src/utils/playback-error';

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
    isStreaming: false,
    stream: jest.fn(async (): Promise<number | undefined> => undefined),
    stopStream: jest.fn(),
    limitProbe: jest.fn(),
    close: jest.fn(() => { playing = false; }),
    ...extra,
  };
}
type FakeMedia = ReturnType<typeof fakeMedia>;

const worker = { postMessage: jest.fn(), onmessage: null as ((event: unknown) => void) | null, terminate: jest.fn() };
let options: EmbeddedMediaOptions;
let video: HTMLVideoElement;
let player: MKVPlayer;

const turn = () => new Promise((resolve) => setTimeout(resolve));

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

it('tells styled subtitles and pictures apart, and hands over the canvas for both', async () => {
  const canvas = document.createElement('canvas');
  const subtitles = [
    { type: 'subtitle', codec: 'ass', header: '[Script Info]', text: true },
    { type: 'subtitle', codec: 'hdmv_pgs_subtitle', text: false, decodable: true },
    { type: 'subtitle', codec: 'xsub', text: false },
  ];
  const media = fakeMedia([stream('aac')], ['supported'], { subtitles });
  player.setSubtitleCanvas(canvas);
  await openNative(media);
  expect(player.getSubtitles()).toEqual([
    { id: '0', name: 'Track 1', lang: 'unknown', type: 'embedded', format: 'ass' },
    { id: '1', name: 'Track 2', lang: 'unknown', type: 'embedded', picture: true },
    { id: '2', name: 'Track 3', lang: 'unknown', type: 'embedded', supported: false },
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
  const media = fakeMedia([stream('ac3'), stream('dts')], ['unsupported', 'unsupported'], { stream: jest.fn(async (track: number) => track) });
  await openNative(media);
  const { src } = video;
  await player.switchAudioTrack('1');
  expect(media.stream).toHaveBeenLastCalledWith(1, 0);
  expect(player.getActiveAudioTrackId()).toBe('1');
  expect(video.src).toBe(src);
  expect(worker.postMessage).not.toHaveBeenCalled();
});

it('stops its own sound when a converted copy takes over', async () => {
  const media = fakeMedia([stream('ac3'), stream('ac4', { decodable: false })], ['unsupported', 'unsupported']);
  await openNative(media);
  const switching = player.switchAudioTrack('1');
  await turn();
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
  expect(player.getPlaybackPath()).toStrictEqual({ engine: 'native', audioDecoder: 'media-engine' });
  const switching = player.switchAudioTrack('1');
  await turn();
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
    expect(given).toEqual({ streams: media.descriptions, software: false });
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

describe('another track of a file that the browser plays itself', () => {
  /** Gives the element an address of its own for each track, and shows a picture unless `shows` says otherwise. */
  function pieces(shows: () => boolean | Promise<boolean> = () => true) {
    const media = fakeMedia([stream('aac'), stream('aac'), stream('aac')], ['supported', 'supported', 'supported']);
    const state = media as unknown as { isStreaming: boolean; stream: jest.Mock; stopStream: jest.Mock };
    let original: string;
    state.stream = jest.fn(async (track: number) => {
      if (!state.isStreaming) original = video.src;
      state.isStreaming = true;
      video.src = `blob:pieces-${track}`;
      options.onStream?.(video.src);
      if (await shows()) return track;
      // As EmbeddedMedia does.
      state.isStreaming = false;
      if (!options.signal.aborted) options.onStream?.(video.src = original);
      return undefined;
    });
    state.stopStream = jest.fn(() => { state.isStreaming = false; });
    return media;
  }
  const finishRemux = async () => {
    await turn();
    const { id } = worker.postMessage.mock.calls[0][0];
    worker.onmessage?.({ data: { id, type: 'REMUX_DONE', data: new Uint8Array(1), logs: '' } });
  };

  it('plays piece by piece from the same moment, without FFmpeg', async () => {
    const media = pieces();
    await openNative(media);
    expect(player.getPlaybackPath()).toMatchObject({ engine: 'native' });
    video.currentTime = 42;
    await player.switchAudioTrack('1');
    expect(media.stream).toHaveBeenCalledWith(1, 42);
    expect(player.getActiveAudioTrackId()).toBe('1');
    expect(player.getPlaybackPath()).toEqual({ engine: 'incremental', audioDecoder: 'browser' });
    await player.switchAudioTrack('0');
    expect(media.stream).toHaveBeenLastCalledWith(0, 42);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('keeps the last of several quick choices', async () => {
    const answers: Array<(shows: boolean) => void> = [];
    const media = pieces(() => new Promise((resolve) => { answers.push(resolve); }));
    await openNative(media);
    const switches = ['1', '2', '1'].map((id) => player.switchAudioTrack(id));
    // The first two were replaced, whatever became of them.
    answers[2](true);
    answers[0](false);
    answers[1](true);
    await Promise.all(switches);
    expect(player.getActiveAudioTrackId()).toBe('1');
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('converts the file when no picture comes, and goes on where the film is by then', async () => {
    const media = pieces(() => false);
    await openNative(media);
    const original = video.src;
    const play = jest.spyOn(video, 'play').mockResolvedValue();
    Object.defineProperty(video, 'paused', { value: false });
    video.currentTime = 42;
    const switching = player.switchAudioTrack('1');
    await turn();
    expect(video.src).toBe(original);
    expect(player.getPlaybackPath()).toMatchObject({ engine: 'native' });
    expect(player.getActiveAudioTrackId()).toBe('0');

    video.currentTime = 50;
    await finishRemux();
    await switching;
    video.currentTime = 0;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(50);
    expect(play).toHaveBeenCalledTimes(1);
    expect(player.getPlaybackPath()).toMatchObject({ engine: 'ffmpeg-remux' });
    expect(player.getActiveAudioTrackId()).toBe('1');
  });

  it('does not touch a file that has been closed in the meantime', async () => {
    let answer!: (shows: boolean) => void;
    await openNative(pieces(() => new Promise((resolve) => { answer = resolve; })));
    const switching = player.switchAudioTrack('1');
    player.destroy();
    video.src = 'blob:next';
    answer(false);
    await switching;
    expect(video.src).toBe('blob:next');
    expect(worker.postMessage).not.toHaveBeenCalled();
  });
});

const undecodable = async () => { throw new PlaybackError('video_codec', 'decode', 'mkv'); };

describe('a file that the browser does not read', () => {
  /** Plays piece by piece, except for the tracks in `broken`. */
  function streamable(audio: ReturnType<typeof stream>[], broken: number[] = []) {
    const media = fakeMedia(audio, []);
    const state = media as unknown as { isStreaming: boolean; stream: jest.Mock; stopStream: jest.Mock };
    state.stream = jest.fn(async (track = audio.length ? 0 : -1) => {
      if (broken.includes(track)) return undefined;
      state.isStreaming = true;
      options.onStream?.(`blob:stream-${state.stream.mock.calls.length}`);
      return track;
    });
    state.stopStream = jest.fn(() => { state.isStreaming = false; });
    return media;
  }

  beforeEach(() => { jest.spyOn(MKVPlayer, '_canPlayNatively').mockResolvedValue(false); });

  it('can be too slow for a picture that it decodes itself', async () => {
    const softwareVideo = { codec: 'mpeg4', reason: 'unsupported_codec' };
    serve(Object.assign(streamable([stream('aac')]), { softwareVideo }));
    player.onPlaybackWarning(jest.fn());
    await player.initialize(video);
    video.dispatchEvent(new Event('timeupdate'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(mockWatch.mock.calls.at(-1)![1]).toMatchObject({ software: true });
    expect(player.getPlaybackPath()).toMatchObject({ engine: 'incremental', softwareVideo });
  });

  it('plays piece by piece, without FFmpeg', async () => {
    const progress = jest.fn();
    player = new MKVPlayer(new File(['mkv'], 'film.mkv'), progress);
    const media = streamable([stream('aac'), stream('aac')]);
    let early: unknown;
    const { stream: start } = media as unknown as { stream: jest.Mock };
    Object.assign(media, { stream: jest.fn(async () => {
      const track = await start();
      early = player.getPlaybackPath();
      return track;
    }) });
    serve(media);
    const file = await player.initialize(video);
    expect(file.videoUrl).toBe('blob:stream-1');
    expect(player.getPlaybackPath()).toEqual({ engine: 'incremental', audioDecoder: 'browser' });
    // Also in the moment before the first picture, when the video element already has events.
    expect(early).toMatchObject({ engine: 'incremental' });
    expect([player.getAudioTracks().length, player.getSubtitles().length, player.getChapters().length]).toEqual([2, 1, 1]);
    expect(progress).toHaveBeenLastCalledWith(1);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('has the chapters by the time the element knows the video', async () => {
    const media = streamable([stream('aac')]);
    const start = media.stream;
    let chapters: unknown[] = [];
    media.stream = jest.fn(async () => {
      chapters = player.getChapters();
      return start();
    });
    serve(media);
    await player.initialize(video);
    expect(chapters).toHaveLength(1);
  });

  it('changes the audio track at the same moment', async () => {
    const media = streamable([stream('aac'), stream('aac')]);
    serve(media);
    await player.initialize(video);
    Object.defineProperty(video, 'currentTime', { value: 42 });
    await player.switchAudioTrack('1');
    expect(media.stream).toHaveBeenLastCalledWith(1, 42);
    expect(player.getActiveAudioTrackId()).toBe('1');
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('converts the file for a track that neither the browser nor the engine decodes', async () => {
    const media = streamable([stream('aac'), stream('ac4', { decodable: false })], [1]);
    serve(media);
    await player.initialize(video);
    const switching = player.switchAudioTrack('1');
    await new Promise((resolve) => setTimeout(resolve));
    const { id } = worker.postMessage.mock.calls[0][0];
    worker.onmessage?.({ data: { id, type: 'REMUX_DONE', data: new Uint8Array(1), logs: '' } });
    await switching;
    expect(media.stopStream).toHaveBeenCalled();
    expect(player.getPlaybackPath()).toEqual({ engine: 'ffmpeg-remux', audioDecoder: 'browser' });
  });

  it('is not converted when the browser cannot decode the picture', async () => {
    const media = fakeMedia([stream('aac')], [], { stream: undecodable });
    serve(media);
    await expect(player.initialize(video)).rejects.toMatchObject({ detail: { code: 'video_codec' } });
    expect(media.close).toHaveBeenCalled();
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(video.hasAttribute('src')).toBe(false);
  });

  it('frees everything when it is closed while it starts', async () => {
    const media = fakeMedia([stream('aac')], []);
    let giveUp!: (track: undefined) => void;
    media.stream = jest.fn(() => new Promise((resolve) => { giveUp = resolve; }));
    serve(media);
    const initializing = player.initialize(video);
    await new Promise((resolve) => setTimeout(resolve));
    player.destroy();
    giveUp(undefined);
    await expect(initializing).rejects.toMatchObject({ name: 'CancellationError' });
    expect(media.close).toHaveBeenCalled();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });
});

describe('a browser that takes long to open the file', () => {
  /** Answers `later` when it is asked again. */
  function slowBrowser(later = false) {
    return jest.spyOn(MKVPlayer, '_canPlayNatively')
      .mockImplementationOnce((_url, _timeout, signal) => new Promise((resolve) => {
        signal!.addEventListener('abort', () => resolve(false));
      }))
      .mockResolvedValue(later);
  }
  const limitProbe = (probe: AbortController) => probe.abort();

  it('is not waited for once the file could play piece by piece', async () => {
    const check = slowBrowser();
    const media = fakeMedia([stream('aac')], [], { limitProbe, stream: jest.fn(async () => 0) });
    serve(media);
    await player.initialize(video);
    expect(media.stream).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('is asked again when the pieces show no picture after all', async () => {
    const check = slowBrowser(true);
    serve(fakeMedia([stream('aac')], ['supported'], { limitProbe }));
    await player.initialize(video);
    expect(check).toHaveBeenCalledTimes(2);
    expect(player.getPlaybackPath()).toMatchObject({ engine: 'native' });
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('does not delay the error for a picture that it cannot decode', async () => {
    slowBrowser();
    serve(fakeMedia([stream('aac')], [], { limitProbe, stream: undecodable }));
    await expect(player.initialize(video)).rejects.toMatchObject({ detail: { code: 'video_codec' } });
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('stops when the player is destroyed', async () => {
    slowBrowser();
    const media = fakeMedia([stream('aac')], []);
    serve(media);
    const failure = expect(player.initialize(video)).rejects.toMatchObject({ name: 'CancellationError' });
    player.destroy();
    await failure;
    expect(media.stream).not.toHaveBeenCalled();
  });
});
