import { EmbeddedMedia, type EmbeddedMediaOptions } from '../src/engine/embedded-media';
import { TorrentPlayer } from '../src/players/torrent-player';
import { TorrentSource } from '../src/source/torrent-source';
import type { DecodeStatus } from '../src/support/decode-support';

const mockWatch = jest.fn();
jest.mock('../src/support/watch-playback', () => ({ watchPlayback: (...args: unknown[]) => mockWatch(...args) }));
jest.mock('../src/engine/embedded-media', () => ({ EmbeddedMedia: { open: jest.fn() } }));

const URL_ = '/webtorrent/abc/Film.mkv';
const stream = (codec: string, extra = {}) => ({ type: 'audio', codec, default: false, forced: false, decodable: true, ...extra });

function fakeMedia(audio: ReturnType<typeof stream>[], support: DecodeStatus[]) {
  let playing = false;
  return {
    audio,
    subtitles: [
      { type: 'subtitle', codec: 'subrip', language: 'eng', forced: false, default: true, text: true },
      { type: 'subtitle', codec: 'hdmv_pgs_subtitle', language: 'fre', forced: false, default: false, text: false },
    ],
    chapters: [{ index: 0, title: 'One', startTime: 0, endTime: 5 }],
    descriptions: audio.map(({ codec }) => ({ type: 'audio', codec })),
    preferredTrack: audio.findIndex((track) => track.decodable),
    browserSupport: jest.fn(async () => support),
    get isPlaying() { return playing; },
    play: jest.fn(() => { playing = true; }),
    stop: jest.fn(() => { playing = false; }),
    showSubtitle: jest.fn(async () => {}),
    hideSubtitle: jest.fn(),
    setSubtitleCanvas: jest.fn(),
    close: jest.fn(),
  };
}

function torrentFile(name: string, content = 'x') {
  const data = new TextEncoder().encode(content);
  return {
    name,
    length: data.length,
    async *[Symbol.asyncIterator]() { yield data; },
  };
}

let options: EmbeddedMediaOptions;
let video: HTMLVideoElement;
let player: TorrentPlayer;

async function open(media: ReturnType<typeof fakeMedia> | Promise<never>, subtitles = [] as ReturnType<typeof torrentFile>[]) {
  jest.mocked(EmbeddedMedia.open).mockImplementation(async (_video, _file, given) => {
    options = given;
    return await media as unknown as EmbeddedMedia;
  });
  player = new TorrentPlayer(URL_, torrentFile('Film.mkv'), subtitles);
  await player.initialize(video);
  await player.tracksReady;
}

beforeEach(() => {
  jest.clearAllMocks();
  video = document.createElement('video');
});
afterEach(() => player.destroy());

it('plays the stream and lists what is inside the file', async () => {
  await open(fakeMedia([stream('aac', { language: 'eng' })], ['supported']));
  expect(video.getAttribute('src')).toBe(URL_);
  expect(jest.mocked(EmbeddedMedia.open).mock.calls[0][1]).toBeInstanceOf(TorrentSource);
  expect(player.getSubtitles().map(({ id, name }) => [id, name])).toEqual([['0', 'Track 1 - [English]'], ['1', 'Track 2 - [French]']]);
  expect(player.getChapters()).toHaveLength(1);
  expect(player.getAudioTracks()).toEqual([{ id: '0', name: 'Track 1 - [English]', lang: 'eng' }]);
  expect(player.getActiveAudioTrackId()).toBe('0');
});

it('does not wait for the tracks before the video can play', async () => {
  jest.mocked(EmbeddedMedia.open).mockReturnValue(new Promise(() => {}));
  player = new TorrentPlayer(URL_, torrentFile('Film.mkv'));
  await player.initialize(video);
  expect(video.getAttribute('src')).toBe(URL_);
  expect(player.getSubtitles()).toEqual([]);
});

it('plays on when the tracks cannot be read', async () => {
  await open(Promise.reject(new Error('corrupt')));
  expect(video.getAttribute('src')).toBe(URL_);
  expect(player.getSubtitles()).toEqual([]);
  expect(player.getAudioTracks()).toEqual([]);
});

it('leaves the sound to a browser that decodes it, and offers only that track', async () => {
  const media = fakeMedia([stream('ac3'), stream('aac')], ['unsupported', 'supported']);
  await open(media);
  expect(media.play).not.toHaveBeenCalled();
  expect(player.getAudioTracks().map(({ id }) => id)).toEqual(['1']);
  await expect(player.switchAudioTrack('0')).rejects.toThrow(RangeError);
});

it('plays the sound that the browser cannot decode, and changes its track', async () => {
  const media = fakeMedia([stream('ac3'), stream('atrac', { decodable: false }), stream('dts')], ['unsupported', 'unsupported', 'unsupported']);
  await open(media);
  expect(media.play.mock.calls).toEqual([[0]]);
  expect(player.getPlaybackPath()).toEqual({ engine: 'native', audioDecoder: 'media-engine' });
  expect(player.getAudioTracks().map(({ id }) => id)).toEqual(['0', '2']);
  await player.switchAudioTrack('2');
  expect(media.play).toHaveBeenLastCalledWith(2);
  expect(player.getActiveAudioTrackId()).toBe('2');
});

it('takes over the sound when the browser turns out to be silent', async () => {
  const media = fakeMedia([stream('eac3')], ['unknown' as DecodeStatus]);
  await open(media);
  const changed = jest.fn();
  player.onMetadataChange(changed);
  video.dispatchEvent(new Event('timeupdate'));
  await new Promise((resolve) => setTimeout(resolve));
  const report = mockWatch.mock.calls[0][3];
  report({ code: 'audio_unsupported', message: '' });
  expect(media.play).toHaveBeenCalledWith(0);
  expect(changed).toHaveBeenCalledTimes(1);
});

it('gives the sound back to the browser when it fails', async () => {
  const media = fakeMedia([stream('ac3')], ['unsupported']);
  await open(media);
  options.onAudioError(new Error('damaged'));
  expect(media.stop).toHaveBeenCalled();
});

it('shows the subtitles that are in the file', async () => {
  const media = fakeMedia([stream('aac')], ['supported']);
  await open(media);
  player.getSubtitles();
  await player.switchSubtitle('0');
  expect(media.showSubtitle).toHaveBeenCalledWith(0, '0');
  await player.switchSubtitle('1');
  expect(media.showSubtitle).toHaveBeenLastCalledWith(1, '1');
  // One that the viewer added belongs to the subtitle manager.
  await player.switchSubtitle('1000');
  expect(media.showSubtitle).toHaveBeenCalledTimes(2);
  expect(media.hideSubtitle).toHaveBeenCalledTimes(3);
});

it('gives the subtitle files as they arrive, without those that cannot be read', async () => {
  const broken = { ...torrentFile('b.srt'), [Symbol.asyncIterator]: async function* () { throw new Error('gone'); } };
  await open(fakeMedia([], []), [torrentFile('a.srt', 'one'), broken as never, torrentFile('c.srt', 'three')]);
  const files: File[] = [];
  for await (const file of player.getSubtitleFiles()) files.push(file);
  expect(files.map(({ name, size }) => [name, size])).toEqual([['a.srt', 3], ['c.srt', 5]]);
});

it('closes what it opened, also when the tracks arrive too late', async () => {
  const media = fakeMedia([stream('aac')], ['supported']);
  await open(media);
  video.innerHTML = '<track data-mkv-id="0"><track data-id="1000">';
  player.destroy();
  expect(media.close).toHaveBeenCalledTimes(1);
  expect(video.querySelectorAll('track')).toHaveLength(1);

  const late = fakeMedia([stream('ac3')], ['unsupported']);
  let arrive!: (media: never) => void;
  jest.mocked(EmbeddedMedia.open).mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
  player = new TorrentPlayer(URL_, torrentFile('Film.mkv'));
  await player.initialize(video);
  await new Promise((resolve) => setTimeout(resolve));
  player.destroy();
  arrive(late as never);
  await player.tracksReady;
  expect(late.close).toHaveBeenCalled();
  expect(late.play).not.toHaveBeenCalled();
});
