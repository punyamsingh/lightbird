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

const players: Array<{ options: { type: string; from?: number; onError?: (error: unknown) => boolean }; source: unknown; target: unknown; ready: boolean; destroy: jest.Mock }> = [];
const mp4 = (name: string) => ({ name, entry: new Uint8Array() });
const picture = { index: 0, type: 'video', codec: 'h264', attachedPicture: false, mp4: mp4('avc1') };
const sound = (index: number, name?: string, more = {}) =>
  ({ index, type: 'audio', codec: name ?? 'dts', decodable: true, default: false, ...(name && { mp4: mp4(name) }), ...more });

let video: HTMLVideoElement;
let shows: boolean;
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
  video = document.createElement('video');
  video.play = jest.fn(async () => {});
  (FragmentPlayer as unknown as jest.Mock).mockImplementation((target, source, options) => {
    const player = { url: `blob:${players.length}`, options, source, target, ready: async () => shows, destroy: jest.fn() };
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

it.each([['wmv3', /Windows Media Video 9/], ['mpeg2video', /MPEG-2/]])('names %s, which no browser plays from any file', async (codec, message) => {
  const media = await open({ ...picture, codec, mp4: undefined }, sound(1, 'mp4a'));
  await expect(media.stream()).rejects.toMatchObject({ message: expect.stringMatching(message), detail: { code: 'video_codec' } });
  expect(players).toHaveLength(0);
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

it('keeps the time, speed and playback when the track changes', async () => {
  const media = await open(picture, sound(1, 'mp4a'), sound(2, 'mp4a'));
  await media.stream();
  Object.defineProperty(video, 'paused', { value: false });
  video.playbackRate = 1.5;
  await expect(media.stream(1, 30)).resolves.toBe(1);
  expect(players[0].destroy).toHaveBeenCalled();
  expect(players[1]).toMatchObject({ source: 'fragments 0 2', options: { from: 30 } });
  expect(video.playbackRate).toBe(1.5);
  expect(video.play).toHaveBeenCalledTimes(1);
  await expect(media.stream(7, 30)).resolves.toBeUndefined();
  expect(players).toHaveLength(2);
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
