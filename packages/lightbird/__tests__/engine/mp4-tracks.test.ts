import { waitFor } from '@testing-library/react';
import { EmbeddedMedia } from '../../src/engine/embedded-media';
import { openMissingTracks } from '../../src/engine/mp4-tracks';
import type { DecodeStatus } from '../../src/support/decode-support';
import { SimplePlayer } from '../../src/players/simple-player';
import { watchPlayback } from '../../src/support/watch-playback';

jest.mock('../../src/support/watch-playback', () => ({ watchPlayback: jest.fn().mockResolvedValue(undefined) }));

const text = (value: string) => Uint8Array.from(value, (char) => char.charCodeAt(0));
function box(type: string, content: Uint8Array, large = false): Uint8Array {
  const head = large ? 16 : 8;
  const bytes = new Uint8Array(head + content.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, large ? 1 : bytes.length);
  if (large) view.setBigUint64(8, BigInt(bytes.length));
  bytes.set(text(type), 4);
  bytes.set(content, head);
  return bytes;
}
const filler = new Uint8Array(100);
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
const mp4 = (entry: string | string[], ...before: Uint8Array[]) => mp4With([entry].flat(), before);
const mp4With = (entries: string[], before: Uint8Array[]) =>
  new File([box('ftyp', text('isom')), ...before, box('moov', join(
    box('mvhd', filler),
    ...entries.map((entry) => box('trak', join(
      box('tkhd', filler),
      box('mdia', box('minf', join(box(/^(avc1|tx3g)/.test(entry) ? 'vmhd' : 'smhd', new Uint8Array(8)), box('stbl', join(box('stsd', text(`${'\0'.repeat(12)}${entry}${'\0'.repeat(28)}`)), box('stsz', filler)))))),
    ))),
    // A name that is also that of a format.
    box('udta', text('tx3g ac-3')),
  ))], 'film.mp4');
/** An mp4a entry as FFmpeg writes it, with four bytes for each length. */
const mp4a = (objectType: string) =>
  `mp4a....esds\0\0\0\0\x03\x80\x80\x80\x25\0\x02\0\x04\x80\x80\x80\x17${objectType}`;

let open: jest.SpyInstance;
let media: {
  preferredTrack: number; subtitles: object[]; browserSupport: jest.Mock; play: jest.Mock; stop: jest.Mock; close: jest.Mock;
  showSubtitle: jest.Mock; hideSubtitle: jest.Mock;
};
let controller: AbortController;
let onSilent: jest.Mock;
const video = document.createElement('video');
const run = (file: File, silent = true) => openMissingTracks(video, file, controller.signal, silent, onSilent);
const SUBTITLE = { type: 'subtitle', codec: 'mov_text', language: 'eng', text: true };
const support = (...statuses: DecodeStatus[]) => media.browserSupport.mockResolvedValue(statuses);

beforeEach(() => {
  controller = new AbortController();
  onSilent = jest.fn();
  media = {
    preferredTrack: 0, subtitles: [], browserSupport: jest.fn(async () => ['unsupported']), play: jest.fn(), stop: jest.fn(), close: jest.fn(),
    showSubtitle: jest.fn(async () => {}), hideSubtitle: jest.fn(),
  };
  open = jest.spyOn(EmbeddedMedia, 'open').mockResolvedValue(media as unknown as EmbeddedMedia);
});
afterEach(() => jest.restoreAllMocks());

it.each([
  ['AC-3', 'ac-3'], ['E-AC-3', 'ec-3'], ['DTS', 'dtsc'], ['TrueHD', 'mlpa'],
  ['DTS as mp4a', mp4a('\xa9')], ['AC-3 as mp4a', mp4a('\xa5')],
  ['AC-3 as mp4a with short lengths', 'mp4aesds\0\0\0\0\x03\x25\0\x02\0\x04\x17\xa5'],
])('plays %s that the browser cannot decode', async (_name, entry) => {
  await run(mp4(entry));
  expect(media.play).toHaveBeenCalledWith(0);
  expect(onSilent).not.toHaveBeenCalled();
  expect(media.close).not.toHaveBeenCalled();
  controller.abort();
  expect(media.close).toHaveBeenCalled();
});

it.each([
  ['AAC', mp4(mp4a('\x40'))],
  ['no audio', mp4('avc1')],
  ['another container', new File(['RIFF....AVI LIST ac-3 and more text'], 'film.avi')],
  ['an empty file', new File([], 'film.mp4')],
])('does not load the engine for %s', async (_name, file) => {
  await run(file);
  expect(open).not.toHaveBeenCalled();
});

it('finds the header behind the media, and behind a box with a 64-bit size', async () => {
  await run(mp4('ac-3', box('mdat', filler)));
  await run(mp4('ac-3', box('mdat', filler, true)));
  expect(media.play).toHaveBeenCalledTimes(2);
});

it('leaves the sound to a browser that can or may decode a track', async () => {
  for (const statuses of [['supported'], ['unsupported', 'supported'], ['unknown']] as DecodeStatus[][]) {
    support(...statuses);
    await run(mp4('ac-3'));
  }
  media.preferredTrack = -1;
  support('unsupported');
  await run(mp4('ac-3'));
  expect(media.play).not.toHaveBeenCalled();
  expect(media.close).toHaveBeenCalledTimes(4);
});

it.each([
  ['ac-3', 'ac3'], ['ec-3', 'eac3'], ['dtsl', 'dts'], ['mlpa', 'truehd'], ['fLaC', 'flac'], ['Opus', 'opus'], ['sowt', 'pcm'],
  ['mp4a', 'aac'], [mp4a('\x40'), 'aac'], [mp4a('\xa5'), 'ac3'], [mp4a('\x6b'), 'mp3'], ['abcd', 'abcd'],
])('names the audio that is left to the browser: %j', async (entry, codec) => {
  open.mockRejectedValue(new Error('no engine'));
  await run(mp4(['avc1', entry])).catch(() => {});
  expect(onSilent.mock.calls).toEqual([[[expect.objectContaining({ type: 'audio', codec })]]]);
});

it('reads how many channels and samples the audio has', async () => {
  const entry = `mp4a${'\0'.repeat(16)}\0\x06\0\x10\0\0\0\0\xbb\x80\0\0`;
  await run(mp4(entry));
  expect(onSilent).toHaveBeenCalledWith([{ type: 'audio', codec: 'aac', channels: 6, sampleRate: 48000 }]);
});

it('says nothing about sound that plays, a file without any, and a file that was closed', async () => {
  await run(mp4(['avc1', 'mp4a']), false);
  await run(mp4('avc1'));
  controller.abort();
  await run(mp4('mp4a'));
  expect(onSilent).not.toHaveBeenCalled();
});

it('stays silent after the sound has failed or the video has gone', async () => {
  await run(mp4('ac-3'));
  open.mock.calls[0][2].onAudioError(new Error('broken'));
  expect(media.stop).toHaveBeenCalled();
  expect(onSilent).toHaveBeenCalledWith([expect.objectContaining({ codec: 'ac3' })]);
  media.play.mockClear();
  media.browserSupport.mockImplementation(async () => { controller.abort(); return ['unsupported']; });
  await run(mp4('ac-3'));
  expect(media.play).not.toHaveBeenCalled();
});

it('opens a file with subtitles, and leaves sound alone that the browser plays', async () => {
  media.subtitles = [SUBTITLE];
  expect(await run(mp4(['avc1', 'ac-3', 'tx3g']), false)).toBe(media);
  expect(media.play).not.toHaveBeenCalled();
  expect(await run(mp4(['avc1', 'ac-3', 'tx3g']))).toBe(media);
  expect(media.play).toHaveBeenCalledWith(0);
  expect(media.close).not.toHaveBeenCalled();
});

it('closes a file whose subtitles turn out not to be text', async () => {
  media.subtitles = [{ ...SUBTITLE, text: false }];
  expect(await run(mp4('tx3g'))).toBeUndefined();
  expect(media.close).toHaveBeenCalled();
});

it('reads only the parts of the header that name the formats', async () => {
  const file = mp4('avc1', box('mdat', filler));
  const slice = jest.spyOn(file, 'slice');
  await run(file);
  const read = slice.mock.calls.map(([from, to]) => to! - from!);
  // The box names, and the one description with its 44 characters.
  expect(read.filter((length) => length !== 16)).toEqual([8 + 44]);
});

describe('SimplePlayer', () => {
  it('says who decodes the sound', async () => {
    await start(0);
    expect(player.getPlaybackPath()).toEqual({ engine: 'native', audioDecoder: 'browser' });
    Object.assign(media, { isPlaying: true });
    element.dispatchEvent(new Event('canplay'));
    await waitFor(() => expect(player.getPlaybackPath())
      .toEqual({ engine: 'native', audioDecoder: 'media-engine' }), { timeout: 4000 });
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  let player: SimplePlayer;
  let element: HTMLVideoElement;
  async function start(decoded?: number, name = 'film.mp4', entries: string | string[] = 'ac-3', files: File[] = []) {
    element = document.createElement('video');
    Object.assign(element, { webkitAudioDecodedByteCount: decoded });
    player = new SimplePlayer(new File([mp4(entries)], name), files);
    await player.initialize(element);
  }
  beforeEach(() => {
    URL.createObjectURL = jest.fn(() => 'blob:film');
    URL.revokeObjectURL = jest.fn();
  });

  it.each([0, undefined])('plays the missing sound when the browser has decoded %s bytes', async (decoded) => {
    await start(decoded);
    element.dispatchEvent(new Event('canplay'));
    await waitFor(() => expect(media.play).toHaveBeenCalledTimes(1), { timeout: 4000 });
    player.destroy();
    expect(media.close).toHaveBeenCalled();
  });

  it.each([[4096, 'film.mp4'], [0, 'film.webm']])('does nothing for %s decoded bytes of %s', async (decoded, name) => {
    await start(decoded, name);
    element.dispatchEvent(new Event('canplay'));
    await settle();
    expect(open).not.toHaveBeenCalled();
  });

  it('lists and shows the subtitles inside the file after the subtitle files', async () => {
    media.subtitles = [{ ...SUBTITLE, text: false }, SUBTITLE];
    await start(4096, 'film.mp4', ['mp4a', 'tx3g'], [new File(['WEBVTT'], 'film.en.vtt')]);
    const changed = jest.fn();
    player.onMetadataChange(changed);
    expect(player.getSubtitles()).toHaveLength(1);
    element.dispatchEvent(new Event('canplay'));
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(player.getSubtitles()).toEqual([
      expect.objectContaining({ id: '0', type: 'external' }),
      { id: '2', name: 'Track 2 - [English]', lang: 'eng', type: 'embedded' },
    ]);
    Object.defineProperty(element, 'textTracks', { value: [] });
    await player.switchSubtitle('2');
    expect(media.showSubtitle).toHaveBeenCalledWith(1, '2');
    media.hideSubtitle.mockClear();
    await player.switchSubtitle('0');
    expect(media.hideSubtitle).toHaveBeenCalled();
    expect(media.showSubtitle).toHaveBeenCalledTimes(1);
  });

  describe('warnings', () => {
    const watched = jest.mocked(watchPlayback);
    const streams = [expect.objectContaining({ codec: 'ac3' })];
    const progress = async () => {
      element.dispatchEvent(new Event('timeupdate'));
      await settle();
    };
    beforeEach(() => { watched.mockClear(); });

    it('watches any file once it plays, for somebody who listens', async () => {
      await start(4096, 'film.webm');
      await progress();
      expect(watched).not.toHaveBeenCalled();

      const report = jest.fn();
      player.onPlaybackWarning(report);
      await player.initialize(element);
      expect(watched).not.toHaveBeenCalled();
      await progress();
      expect(watched).toHaveBeenCalledWith(element, {}, expect.any(AbortSignal), expect.any(Function));
      const warning = { code: 'decoder_slow', message: 'Slow.' } as const;
      watched.mock.lastCall![3](warning);
      player.destroy();
      expect(report.mock.calls).toEqual([[warning], [null]]);
      expect(watched.mock.lastCall![2].aborted).toBe(true);
    });

    it('judges the sound that neither the browser nor the engine plays', async () => {
      open.mockRejectedValue(new Error('no engine'));
      await start(0);
      player.onPlaybackWarning(jest.fn());
      await player.initialize(element);
      element.dispatchEvent(new Event('canplay'));
      // Reading the file can take longer than settle() on a busy computer.
      await waitFor(() => expect(open).toHaveBeenCalled());
      await settle();
      await progress();
      expect(watched.mock.calls.map(([, options]) => options)).toEqual([{ streams }]);
    });

    it('does not judge the sound that the engine plays, until that fails', async () => {
      await start(0);
      player.onPlaybackWarning(jest.fn());
      await player.initialize(element);
      element.dispatchEvent(new Event('canplay'));
      await waitFor(() => expect(media.play).toHaveBeenCalled());
      await progress();
      expect(watched.mock.calls.map(([, options]) => options)).toEqual([{}]);
      open.mock.calls[0][2].onAudioError(new Error('broken'));
      await progress();
      expect(watched.mock.lastCall![1]).toEqual({ streams });
    });
  });

  it('does nothing once destroyed', async () => {
    await start(0);
    player.destroy();
    element.dispatchEvent(new Event('canplay'));
    await settle();
    expect(open).not.toHaveBeenCalled();
  });
});
