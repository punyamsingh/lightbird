import { EmbeddedMedia } from '../../src/engine/embedded-media';
import { MediaEngine } from '../../src/engine/media-engine';
import type { SubtitleCue } from '../../src/types';

const cue = (startTime: number, text = `at ${startTime}`): SubtitleCue => ({ startTime, endTime: startTime + 2, text });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeTrack {
  mode = 'disabled';
  cues: SubtitleCue[] = [];
  addCue(added: SubtitleCue) { this.cues.push(added); }
}

let video: HTMLVideoElement;
let media: EmbeddedMedia;
/** Every read, with the cues that were taken from it. */
let reads: Array<{ stream: number; from: number; taken: number; signal: AbortSignal }>;
let files: Record<number, SubtitleCue[]>;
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
  files = { 2: [cue(1), cue(30), cue(100), cue(200)], 3: [cue(5, 'other')] };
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
    info: { streams: [subtitle(2), subtitle(3), subtitle(4, false)], chapters: [] },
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

it('reports a failed read, and refuses subtitles that are pictures', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  failure = new Error('broken');
  await show(0);
  expect(error).toHaveBeenCalledWith('MKVPlayer: Failed to read subtitle', failure);
  await expect(media.showSubtitle(2, '2')).rejects.toMatchObject({ detail: { code: 'unsupported' } });
});
