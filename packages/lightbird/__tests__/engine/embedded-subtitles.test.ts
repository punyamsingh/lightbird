import { EmbeddedMedia } from '../../src/engine/embedded-media';
import { MediaEngine } from '../../src/engine/media-engine';
import type { EmbeddedCue } from '../../src/engine/protocol';
import { PictureSubtitles } from '../../src/subtitles/picture-subtitles';
import { StyledSubtitles } from '../../src/subtitles/styled-subtitles';
import { setCaptionOffset } from '../../src/subtitles/caption-clock';

jest.mock('../../src/subtitles/styled-subtitles', () => ({
  StyledSubtitles: jest.fn(() => ({ refresh: jest.fn(), destroy: jest.fn() })),
}));
jest.mock('../../src/subtitles/picture-subtitles', () => ({
  PictureSubtitles: jest.fn(() => ({ refresh: jest.fn(), destroy: jest.fn() })),
}));

const cue = (startTime: number, text = `at ${startTime}`): EmbeddedCue => ({ startTime, endTime: startTime + 2, text });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeTrack {
  mode = 'disabled';
  cues: EmbeddedCue[] = [];
  addCue(added: EmbeddedCue) { this.cues.push(added); }
  removeCue(removed: EmbeddedCue) { this.cues = this.cues.filter((cue) => cue !== removed); }
}

let video: HTMLVideoElement;
let media: EmbeddedMedia;
/** Every read, with the cues that were taken from it. */
let reads: Array<{ stream: number; from: number; taken: number; signal: AbortSignal }>;
let files: Record<number, EmbeddedCue[]>;
let failure: Error | undefined;

const element = (id: string) => video.querySelector(`track[data-id="${id}"]`) as HTMLTrackElement;
const texts = (id: string) => (element(id).track as unknown as FakeTrack).cues.map(({ text }) => text);
function moveTo(time: number, event: string) {
  video.currentTime = time;
  video.dispatchEvent(new Event(event));
  return flush();
}
async function show(track: number) {
  const showing = media.showSubtitle(track, String(track));
  element(String(track)).dispatchEvent(new Event('load'));
  await showing;
  await flush();
}

beforeEach(async () => {
  reads = [];
  failure = undefined;
  files = { 2: [cue(1), cue(30), cue(100), cue(200)], 3: [cue(5, 'other')], 5: [{ ...cue(1, 'Hi'), event: 'glow' }, { ...cue(1, 'Hi'), event: 'text' }] };
  Object.assign(globalThis, { VTTCue: class { constructor(public startTime: number, public endTime: number, public text: string) {} } });
  jest.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockImplementation(function (this: HTMLTrackElement & { fake?: FakeTrack }) {
    return (this.fake ??= new FakeTrack()) as unknown as TextTrack;
  });
  URL.createObjectURL = jest.fn(() => 'blob:empty');
  URL.revokeObjectURL = jest.fn();
  video = document.createElement('video');
  Object.defineProperty(video, 'currentTime', { value: 0, writable: true });
  const subtitle = (index: number, text = true) => ({ type: 'subtitle', index, codec: text ? 'subrip' : 'hdmv_pgs_subtitle', text });
  jest.spyOn(MediaEngine, 'open').mockResolvedValue({
    info: { streams: [subtitle(2), subtitle(3), subtitle(4, false), { ...subtitle(5), codec: 'ass', header: 'styles' }, { ...subtitle(6, false), decodable: true }], chapters: [] },
    subtitles: (stream: number) => ({
      async *read(from: number, signal: AbortSignal) {
        const read = { stream, from, taken: 0, signal };
        reads.push(read);
        if (failure) throw failure;
        for (const item of files[stream].filter(({ endTime }) => endTime > from)) {
          read.taken++;
          yield item;
        }
      },
    }),
    close: jest.fn(),
  } as unknown as MediaEngine);
  media = await EmbeddedMedia.open(video, new File([], 'film.mkv'), { signal: new AbortController().signal, onAudioError: jest.fn() });
});

afterEach(() => jest.restoreAllMocks());

it('reads only a minute ahead of playback', async () => {
  await show(0);
  expect(element('0').track.mode).toBe('hidden');
  // The third is there early. Nothing after it is taken yet.
  expect(texts('0')).toEqual(['at 1', 'at 30', 'at 100']);
  await moveTo(39, 'timeupdate');
  expect(reads[0].taken).toBe(3);
  await moveTo(40, 'timeupdate');
  expect(texts('0')).toHaveLength(4);
  expect(reads).toHaveLength(1);
});

it('waits for the empty file, which would remove cues that are there', async () => {
  const showing = media.showSubtitle(0, '0');
  await flush();
  expect(reads).toHaveLength(0);
  element('0').dispatchEvent(new Event('load'));
  await showing;
  await flush();
  expect(reads).toHaveLength(1);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:empty');
});

it('reads from the new position after a seek, and adds no cue twice', async () => {
  video.currentTime = 90;
  await show(0);
  expect(texts('0')).toEqual(['at 100', 'at 200']);
  await moveTo(0, 'seeking');
  expect(reads.map(({ from }) => from)).toEqual([90, 0]);
  expect(reads[0].signal.aborted).toBe(true);
  expect(texts('0')).toEqual(['at 100', 'at 200', 'at 1', 'at 30']);
});

it('does not read again for a seek to a part that it has', async () => {
  await show(0);
  await moveTo(50, 'seeking');
  expect(reads).toHaveLength(1);
});

it('reads the part that is due when the viewer moved the subtitles', async () => {
  video.currentTime = 90;
  await show(0);
  setCaptionOffset(video, 70);
  await flush();
  expect(reads.map(({ from }) => from)).toEqual([90, 20]);
  expect(texts('0')).toEqual(['at 100', 'at 200', 'at 30']);
  setCaptionOffset(video, 300);
  await flush();
  expect(reads[2].from).toBe(0);
});

it('goes by how far the file has been read where there are no cues', async () => {
  files[2] = [cue(1), ...[30, 61, 90].map((time) => ({ startTime: time, endTime: time, text: '' })), cue(100)];
  await show(0);
  expect(reads[0].taken).toBe(3);
  await moveTo(55, 'seeking');
  expect(reads).toHaveLength(1);
  await moveTo(55, 'timeupdate');
  expect(texts('0')).toEqual(['at 1', 'at 100']);
});

it('reads one track at a time, and keeps the cues of the last one', async () => {
  await show(0);
  await show(1);
  expect(reads[0].signal.aborted).toBe(true);
  expect(texts('1')).toEqual(['other']);
  await media.showSubtitle(0, '0');
  await flush();
  expect(texts('0')).toEqual(['at 1', 'at 30', 'at 100']);
  expect(video.querySelectorAll('track')).toHaveLength(2);
});

it('does not start a track that was turned off while it loaded', async () => {
  const showing = media.showSubtitle(0, '0');
  media.hideSubtitle();
  element('0').dispatchEvent(new Event('load'));
  await showing;
  expect(reads).toHaveLength(0);
});

it('stops reading when it closes', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  await show(0);
  media.close();
  await flush();
  expect(reads[0].signal.aborted).toBe(true);
  await moveTo(0, 'seeking');
  expect(reads).toHaveLength(1);
  expect(error).not.toHaveBeenCalled();
});

it('reports a failed read, and refuses pictures that the engine cannot read', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  failure = new Error('broken');
  await show(0);
  expect(error).toHaveBeenCalledWith('MKVPlayer: Failed to read subtitle', failure);
  await expect(media.showSubtitle(2, '2')).rejects.toMatchObject({ detail: { code: 'unsupported' } });
});

describe('picture subtitles', () => {
  const MB = 1024 * 1024;
  const screen = (startTime: number, bytes = 1): EmbeddedCue => ({
    ...cue(startTime, ''),
    screen: { width: 1920, height: 1080, pictures: [{ x: 0, y: 0, width: bytes, height: 1, pixels: { length: bytes } as Uint8Array, colours: new Uint8Array(1024) }] },
  });
  const times = () => (element('4').track as unknown as FakeTrack).cues.map(({ startTime }) => startTime);

  it('draws them on the canvas at the times of their cues', async () => {
    const canvas = document.createElement('canvas');
    files[6] = [screen(1), screen(5)];
    media.setSubtitleCanvas(canvas);
    await show(4);
    expect(times()).toEqual([1, 5]);
    const drawing = jest.mocked(PictureSubtitles);
    expect(drawing).toHaveBeenCalledTimes(1);
    const [on, , track, screens] = drawing.mock.calls[0];
    expect([on, track]).toEqual([canvas, element('4').track]);
    expect([...screens.values()]).toEqual(files[6].map((item) => item.screen));
    media.hideSubtitle();
    expect(drawing.mock.results[0].value.destroy).toHaveBeenCalled();
  });

  it('keeps only those around the playback position, and reads them again', async () => {
    files[6] = [1, 30, 70, 110].map((time) => screen(time));
    await show(4);
    expect(times()).toEqual([1, 30, 70]);
    await moveTo(61, 'timeupdate');
    // The first one ended more than 30 seconds ago.
    expect(times()).toEqual([30, 70, 110]);
    await moveTo(20, 'seeking');
    expect(reads).toHaveLength(1);
    await moveTo(1, 'seeking');
    expect(reads).toHaveLength(2);
    expect(times()).toEqual([1, 30, 70]);
  });

  it('takes fewer at once when they are large', async () => {
    files[6] = [10, 20, 30, 40, 50].map((time) => screen(time, 15 * MB));
    await show(4);
    expect(times()).toEqual([10, 20, 30]);
    await moveTo(11, 'timeupdate');
    expect(times()).toEqual([10, 20, 30, 40]);
  });
});

describe('styled subtitles', () => {
  const drawing = jest.mocked(StyledSubtitles);
  const canvas = document.createElement('canvas');
  beforeEach(() => drawing.mockClear());

  it('draws them on the canvas, with one cue for lines that only differ in style', async () => {
    media.setSubtitleCanvas(canvas);
    await show(3);
    expect(texts('3')).toEqual(['Hi']);
    expect(drawing).toHaveBeenCalledTimes(1);
    const [on, , track, header, events] = drawing.mock.calls[0];
    expect([on, track, header]).toEqual([canvas, element('3').track, 'styles']);
    expect([...events.values()].map((set) => [...set])).toEqual([['glow', 'text']]);
    const { destroy } = drawing.mock.results[0].value;
    expect(destroy).not.toHaveBeenCalled();
    media.hideSubtitle();
    expect(destroy).toHaveBeenCalled();
  });

  it('draws nothing for plain subtitles, without a canvas, or once turned off', async () => {
    await show(3);
    media.setSubtitleCanvas(canvas);
    media.hideSubtitle();
    await show(0);
    expect(drawing).not.toHaveBeenCalled();
  });

  it('starts when the canvas arrives later, and stops without one', async () => {
    await show(3);
    media.setSubtitleCanvas(canvas);
    await flush();
    expect(drawing).toHaveBeenCalledTimes(1);
    media.setSubtitleCanvas(null);
    expect(drawing.mock.results[0].value.destroy).toHaveBeenCalled();
  });
});
