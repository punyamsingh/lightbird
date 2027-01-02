import { EmbeddedMedia } from '../../src/engine/embedded-media';
import { FragmentPlayer } from '../../src/engine/fragment-player';
import { MediaEngine } from '../../src/engine/media-engine';
import { AudioOutput } from '../../src/engine/audio-output';
import { PlaybackError } from '../../src/utils/playback-error';
import { PREVIEW, type PreviewableVideo } from '../../src/utils/preview-source';

jest.mock('../../src/engine/audio-output');
jest.mock('../../src/engine/fragment-player', () => ({
  canPlayFragments: jest.fn((type: string) => !type.includes('unplayable')),
  FragmentPlayer: jest.fn(),
}));

const players: Array<{ options: { type: string; from?: number; onError?: (error: unknown) => boolean }; source: unknown; target: unknown; ready: boolean; destroy: jest.Mock; replace: jest.Mock }> = [];
const mp4 = (name: string) => ({ name, entry: new Uint8Array() });
const picture = { index: 0, type: 'video', codec: 'h264', attachedPicture: false, mp4: mp4('avc1') };
const sound = (index: number, name?: string, more = {}) =>
  ({ index, type: 'audio', codec: name ?? 'dts', decodable: true, default: false, ...(name && { mp4: mp4(name) }), ...more });

let video: HTMLVideoElement;
let shows: boolean;
let replaces: () => boolean | Promise<boolean>;
const onStream = jest.fn();

async function open(...streams: object[]) {
  jest.spyOn(MediaEngine, 'open').mockResolvedValue({
    info: { duration: 60, streams, chapters: [] },
    audio: (stream: number) => `audio ${stream}`,
    fragments: (stream: number, audio?: number) => `fragments ${stream} ${audio}`,
    preview: (stream: number) => `preview ${stream}`,
    close: jest.fn(),
  } as unknown as MediaEngine);
  return EmbeddedMedia.open(video, new File([], 'film.mkv'), { signal: new AbortController().signal, onAudioError: jest.fn(), onStream });
}

beforeEach(() => {
  jest.clearAllMocks();
  players.length = 0;
  shows = true;
  replaces = () => true;
  video = document.createElement('video');
  video.play = jest.fn(async () => {});
  (FragmentPlayer as unknown as jest.Mock).mockImplementation((target, source, options) => {
    const player = { url: `blob:${players.length}`, options, source, target, ready: async () => shows, destroy: jest.fn(), replace: jest.fn(async () => replaces()) };
    players.push(player as never);
    return player;
  });
});

it('leaves the sound to the browser where it can decode it', async () => {
  const media = await open(picture, sound(1, 'mp4a'));
  await expect(media.stream()).resolves.toBe(0);
  expect(players[0]).toMatchObject({ source: 'fragments 0 1', options: { type: 'video/mp4; codecs="avc1,mp4a"' } });
  expect(onStream).toHaveBeenCalledWith('blob:0');
  expect([media.isStreaming, media.isPlaying]).toEqual([true, false]);
});

it.each([['has no place in MP4', undefined], ['the browser refuses', 'unplayable']])('plays sound that %s itself', async (_what, name) => {
  const media = await open(picture, sound(1, name));
  await expect(media.stream()).resolves.toBe(0);
  expect(players[0]).toMatchObject({ source: 'fragments 0 undefined', options: { type: 'video/mp4; codecs="avc1"' } });
  expect(AudioOutput).toHaveBeenCalledWith(video, 'audio 1', expect.anything());
});

it('prefers the track marked as default, and passes over tracks that nothing decodes', async () => {
  const silent = sound(1, undefined, { decodable: false, default: true });
  await expect((await open(picture, silent, sound(2, 'mp4a'), sound(3, 'mp4a', { default: true }))).stream()).resolves.toBe(2);
  await expect((await open(picture, silent, sound(2, 'mp4a'))).stream()).resolves.toBe(1);
  await expect((await open(picture, silent)).stream()).resolves.toBe(-1);
  await expect((await open(picture)).stream()).resolves.toBe(-1);
});

it('decodes a picture for which the browser has no decoder, and then the sound as well', async () => {
  const divx = { ...picture, codec: 'mpeg4', mp4: undefined, decoded: { ...mp4('avc1.42c01e'), bytesPerSecond: 16 * 1024 * 1024 } };
  const media = await open(divx, sound(1, 'mp4a'));
  expect(media.softwareVideo).toBeUndefined();
  await expect(media.stream()).resolves.toBe(0);
  expect(players[0]).toMatchObject({
    source: 'fragments 0 undefined', options: { type: 'video/mp4; codecs="avc1.42c01e"', ahead: 4, behind: 1 },
  });
  expect(AudioOutput).toHaveBeenCalledWith(video, 'audio 1', expect.anything());
  expect(media.softwareVideo).toEqual({ codec: 'mpeg4', reason: 'unsupported_codec' });
  media.stopStream();
  expect(media.softwareVideo).toBeUndefined();
  await expect((await open(divx, sound(1, 'mp4a', { decodable: false }))).stream()).resolves.toBe(-1);
});

it('says when the picture cannot be played this way', async () => {
  await expect((await open({ ...picture, mp4: undefined })).stream()).resolves.toBeUndefined();
  await expect((await open({ ...picture, mp4: mp4('unplayable') })).stream()).resolves.toBeUndefined();
  await expect((await open({ ...picture, attachedPicture: true }, sound(1, 'mp4a'))).stream()).resolves.toBeUndefined();
  expect(players).toHaveLength(0);
  shows = false;
  const media = await open(picture, sound(1));
  await expect(media.stream()).resolves.toBeUndefined();
  expect(players[0].destroy).toHaveBeenCalled();
  expect([media.isStreaming, media.isPlaying]).toEqual([false, false]);
});

it.each([
  ['a codec that it refuses', 'hevc', 'unplayable', '', true],
  ['a codec that it only plays from a file', 'hevc', 'unplayable', 'maybe', false],
  ['a codec that it accepts', 'hevc', 'hvc1', '', false],
  ['H.264, which can name a wrong level', 'h264', 'unplayable', '', false],
  ['a codec that has no place in MP4', 'mpeg4', undefined, '', false],
  ['HEVC of a transport stream', 'hevc', undefined, '', true],
  ['HEVC of a transport stream that the browser may play once converted', 'hevc', undefined, 'probably', false],
])('gives up only on a picture that the browser cannot decode: %s', async (_what, codec, name, answer, undecodable) => {
  const canPlayType = jest.spyOn(video, 'canPlayType').mockImplementation((type) => (type === 'video/mp4' ? 'maybe' : answer as CanPlayTypeResult));
  const media = await open({ ...picture, codec, mp4: name && mp4(name) });
  if (undecodable) await expect(media.stream()).rejects.toMatchObject({ detail: { code: 'video_codec' } });
  else await expect(media.stream()).resolves.toBe(name === 'hvc1' ? -1 : undefined);
  await expect(media.stream(0)).resolves.toBeUndefined();
  // A browser that says no to everything says nothing about the codec.
  canPlayType.mockReturnValue('');
  await expect(media.stream()).resolves.not.toThrow();
});

it.each([['wmv3', /Windows Media Video 9/], ['flv1', /Sorenson Spark/]])('names %s, which no browser plays from any file', async (codec, message) => {
  const media = await open({ ...picture, codec, mp4: undefined }, sound(1, 'mp4a'));
  await expect(media.stream()).rejects.toMatchObject({ message: expect.stringMatching(message), detail: { code: 'video_codec' } });
  expect(players).toHaveLength(0);
});

it('says which file is missing when the picture cannot be decoded without it', async () => {
  shows = false;
  const media = await open({ ...picture, codec: 'wmv3', mp4: undefined, decoded: { ...mp4('avc1'), bytesPerSecond: 1 } }, sound(1));
  const missing = new PlaybackError('worker_asset', 'worker', 'mkv', undefined, { file: 'wmv.wasm', problem: 'missing', message: 'No wmv.wasm.' });
  const played = media.stream();
  expect(players[0].options.onError!(missing)).toBe(false);
  await expect(played).rejects.toBe(missing);
  expect([media.isStreaming, media.isPlaying]).toEqual([false, false]);
  // Any other error still leaves the file to FFmpeg.wasm.
  const again = media.stream();
  players[1].options.onError!(new PlaybackError('decode', 'decode', 'mkv'));
  await expect(again).resolves.toBeUndefined();
});

it('does not leave Windows Media Audio to the browser, which cannot be asked for it', async () => {
  const media = await open(picture, sound(1, undefined, { codec: 'wmav2' }), sound(2, undefined, { codec: 'wmapro' }));
  await expect(media.browserSupport()).resolves.toEqual(['unsupported', 'unsupported']);
});

it.each([[true, 1, 1], [false, 1, 2]])('gives the element the picture alone when the sound is WMA, which can keep a file from starting (shown: %s)', async (shown, pieces, sounds) => {
  shows = shown;
  video.src = 'blob:film';
  const media = await open(picture, sound(1, undefined, { codec: 'wmav2' }));
  media.play(0);
  expect(media.isPlaying).toBe(true);
  await new Promise((resolve) => setTimeout(resolve));
  expect(players.map(({ source }) => source)).toEqual(Array(pieces).fill('fragments 0 undefined'));
  expect([media.isStreaming, media.isPlaying]).toEqual([shown, true]);
  expect(AudioOutput).toHaveBeenCalledTimes(sounds);
  expect(video.src).toBe('blob:film');
  expect(onStream).toHaveBeenLastCalledWith(shown ? 'blob:0' : 'blob:film');
});

it.each([true, false])('changes from another sound of the file to WMA (pieces shown: %s)', async (shown) => {
  shows = shown;
  video.src = 'blob:film';
  const media = await open(picture, sound(1), sound(2, undefined, { codec: 'wmav2' }));
  media.play(0);
  // The WMA keeps Firefox from starting the file, also while the other track plays.
  expect(players).toHaveLength(1);
  await new Promise((resolve) => setTimeout(resolve));
  expect([media.isStreaming, media.isPlaying]).toEqual([shown, true]);
  await expect(media.stream(1, 5)).resolves.toBe(1);
  expect(players).toHaveLength(1);
  expect([media.isStreaming, media.isPlaying]).toEqual([shown, true]);
  expect(jest.mocked(AudioOutput).mock.instances.at(-1)!.setSource).toHaveBeenCalledWith('audio 2');
});

it('goes back to the file with the track that was chosen meanwhile', async () => {
  shows = false;
  video.src = 'blob:film';
  const media = await open(picture, sound(1, undefined, { codec: 'wmav2' }), sound(2));
  media.play(0);
  await expect(media.stream(1, 0)).resolves.toBe(1);
  await new Promise((resolve) => setTimeout(resolve));
  expect([media.isStreaming, media.isPlaying]).toEqual([false, true]);
  expect(jest.mocked(AudioOutput).mock.calls.map(([, source]) => source)).toEqual(['audio 1', 'audio 2']);
});

it('leaves the file to the element when its sound is not WMA', async () => {
  const media = await open(picture, sound(1));
  media.play(0);
  expect([media.isStreaming, media.isPlaying]).toEqual([false, true]);
});

it('names a file that only the sound needs on the console', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const media = await open(picture, sound(1));
  media.play(0);
  const { onError } = jest.mocked(AudioOutput).mock.calls[0][2]!;
  onError!(new PlaybackError('decode', 'decode', 'mkv'));
  expect(warn).not.toHaveBeenCalled();
  onError!(new PlaybackError('worker_asset', 'worker', 'mkv', undefined, { file: 'wmv.wasm', problem: 'missing', message: 'No wmv.wasm.' }));
  expect(warn).toHaveBeenCalledWith('LightBird: No wmv.wasm.');
  warn.mockRestore();
});

it.each([
  ['can play piece by piece', { codec: 'hevc', mp4: mp4('hvc1') }, true],
  ['cannot be decoded', { codec: 'hevc', mp4: mp4('unplayable') }, true],
  ['only the browser may be able to play', { codec: 'mpeg4', mp4: undefined }, false],
])('gives the browser one more second with a file that %s', async (_what, change, ends) => {
  jest.spyOn(video, 'canPlayType').mockImplementation((type) => (type === 'video/mp4' ? 'maybe' : ''));
  const media = await open({ ...picture, ...change });
  jest.useFakeTimers();
  const probe = new AbortController();
  media.limitProbe(probe);
  jest.advanceTimersByTime(999);
  expect(probe.signal.aborted).toBe(false);
  jest.advanceTimersByTime(1);
  expect(probe.signal.aborted).toBe(ends);
  jest.useRealTimers();
});

it('changes only the sound when the browser plays both tracks', async () => {
  const media = await open(picture, sound(1, 'mp4a'), sound(2, 'opus'));
  await media.stream();
  await expect(media.stream(1, 30)).resolves.toBe(1);
  expect(players[0].replace).toHaveBeenCalledWith('fragments 0 2', 'video/mp4; codecs="avc1,opus"', expect.any(AbortSignal));
  expect(players).toHaveLength(1);
  expect(players[0].destroy).not.toHaveBeenCalled();
  await expect(media.stream(7, 30)).resolves.toBeUndefined();
  expect(players[0].replace).toHaveBeenCalledTimes(1);
});

it.each([
  ['the file itself plays so far', false, 'mp4a'],
  ['the old track plays from here, and only the browser decodes the new one', true, undefined],
  ['the browser cannot change the sound in place', true, 'mp4a'],
])('starts anew at the same time and speed when %s', async (_what, streams, name) => {
  const media = await open(picture, sound(1, name), sound(2, 'mp4a', { decodable: false }));
  if (streams) await media.stream();
  Object.defineProperty(video, 'paused', { value: false });
  video.playbackRate = 1.5;
  video.currentTime = 30;
  replaces = () => false;
  await expect(media.stream(1, 30)).resolves.toBe(1);
  if (streams) expect(players[0].destroy).toHaveBeenCalled();
  expect(players.at(-1)).toMatchObject({ source: 'fragments 0 2', options: { from: 30 } });
  expect(video.playbackRate).toBe(1.5);
  expect(video.play).toHaveBeenCalledTimes(1);
  expect(media.isPlaying).toBe(false);
});

it('goes back to the file that the element played when no picture comes, and does not try again', async () => {
  const media = await open(picture, sound(1, 'mp4a'), sound(2, 'mp4a'));
  video.src = 'blob:file';
  Object.defineProperty(video, 'paused', { value: false });
  video.currentTime = 30;
  video.playbackRate = 1.5;
  shows = false;
  const streaming = media.stream(1, 30);
  video.src = 'blob:0';
  await expect(streaming).resolves.toBeUndefined();
  expect(onStream.mock.calls).toEqual([['blob:0'], ['blob:file']]);
  expect([video.src, video.currentTime, video.playbackRate]).toEqual(['blob:file', 30, 1.5]);
  expect(video.play).toHaveBeenCalledTimes(2);
  expect(media.isStreaming).toBe(false);
  await expect(media.stream(1, 30)).resolves.toBeUndefined();
  expect(players).toHaveLength(1);
});

it.each([['the file itself', false], ['its pieces', true]])('keeps the picture of %s when both tracks are decoded here', async (_what, streams) => {
  const media = await open(picture, sound(1), sound(2, 'mp4a'));
  if (streams) await media.stream();
  else media.play(0);
  const output = jest.mocked(AudioOutput).mock.instances[0];
  await expect(media.stream(1, 30)).resolves.toBe(1);
  expect(output.setSource).toHaveBeenCalledWith('audio 2');
  expect(players).toHaveLength(streams ? 1 : 0);
});

it('leaves a paused video paused', async () => {
  const media = await open(picture, sound(1, 'mp4a'), sound(2, 'mp4a'));
  await media.stream(1, 30);
  expect(video.play).not.toHaveBeenCalled();
});

it('gives way to a later choice', async () => {
  const media = await open(picture, sound(1, 'mp4a'), sound(2, 'mp4a'));
  await media.stream();
  const answers: Array<(done: boolean) => void> = [];
  replaces = () => new Promise((resolve) => { answers.push(resolve); });
  const switches = [media.stream(1, 5), media.stream(0, 5)];
  answers[0](false);
  answers[1](true);
  await expect(Promise.all(switches)).resolves.toEqual([undefined, 0]);
  expect(players).toHaveLength(1);
  // Also when that is for the same track.
  const again = [media.stream(1, 5), media.stream(0, 5), media.stream(1, 5)];
  answers[2](false);
  answers[3](false);
  answers[4](true);
  await expect(Promise.all(again)).resolves.toEqual([undefined, undefined, 1]);
  expect(players).toHaveLength(1);
  const last = media.stream(1, 5);
  media.close();
  answers[5](false);
  await expect(last).resolves.toBeUndefined();
  expect(players).toHaveLength(1);
});

it('plays a new track with gaps from here', async () => {
  const media = await open(picture, sound(1, 'mp4a'), sound(2, 'mp4a'));
  await media.stream();
  replaces = () => {
    players[0].options.onError!(new PlaybackError('audio_codec', 'decode', 'mkv'));
    return false;
  };
  await expect(media.stream(1, 5)).resolves.toBe(1);
  expect(players).toHaveLength(2);
  expect(players[1]).toMatchObject({ source: 'fragments 0 undefined' });
  expect(AudioOutput).toHaveBeenLastCalledWith(video, 'audio 2', expect.anything());
});

describe('the picture while the element gets another address', () => {
  beforeEach(() => {
    Object.defineProperties(video, { videoWidth: { value: 1920 }, videoHeight: { value: 1080 }, readyState: { value: 4 } });
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: jest.fn() } as never);
    jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg,still');
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it.each([['none', null], ['one', 'cover.jpg']])('is the last one, and then the poster is as before: %s', async (_what, poster) => {
    if (poster) video.setAttribute('poster', poster);
    const media = await open(picture, sound(1, 'mp4a'), sound(2));
    await media.stream(0, 5);
    expect(video.getAttribute('poster')).toBe('data:image/jpeg,still');
    await media.stream(1, 5);
    video.dispatchEvent(new Event('loadeddata'));
    expect(video.getAttribute('poster')).toBe(poster);
  });

  it('goes when the media is closed', async () => {
    const media = await open(picture, sound(1, 'mp4a'));
    await media.stream(0, 5);
    media.close();
    expect(video.hasAttribute('poster')).toBe(false);
  });

  it('is not needed at the start', async () => {
    await (await open(picture, sound(1, 'mp4a'))).stream();
    expect(video.hasAttribute('poster')).toBe(false);
  });
});

it('takes over sound with gaps, at the same moment', async () => {
  const media = await open(picture, sound(1, 'mp4a'));
  await media.stream();
  video.currentTime = 12;
  const { onError } = players[0].options;
  expect(onError!(new PlaybackError('unavailable', 'source', 'mkv'))).toBe(false);
  expect(onError!(new PlaybackError('audio_codec', 'decode', 'mkv'))).toBe(true);
  expect(players[1]).toMatchObject({ source: 'fragments 0 undefined', options: { from: 12 } });
  expect(media.isPlaying).toBe(true);
});

it('gives another element the picture for previews, until it stops', async () => {
  const media = await open(picture, sound(1, 'mp4a'));
  await media.stream();
  const target = document.createElement('video');
  (video as PreviewableVideo)[PREVIEW]!(target);
  expect(players[1]).toMatchObject({ source: 'preview 0', target });
  media.close();
  expect(players[1].destroy).toHaveBeenCalled();
  expect((video as PreviewableVideo)[PREVIEW]).toBeUndefined();
});
