import { subtitlesFor } from '../src/torrent-subtitles';

const file = (path: string, length = 1000) => ({ path, name: path.split('/').pop()!, length });
const pick = (video: string, paths: string[], videos = [video]) =>
  subtitlesFor(file(video), paths.map((path) => file(path)), videos.map((path) => file(path))).map(({ path }) => path);

it('gives every subtitle file to the only video, in order of its number', () => {
  expect(pick('Film/Film.mkv', ['Film/Subs/10_French.srt', 'Film/Subs/2_English.srt', 'Film/readme.txt', 'Film/Film.vtt']))
    .toEqual(['Film/Film.vtt', 'Film/Subs/2_English.srt', 'Film/Subs/10_French.srt']);
});

it('leaves out empty and very large files', () => {
  const video = file('Film.mkv');
  expect(subtitlesFor(video, [file('a.srt', 0), file('b.srt', 50_000_000)], [video])).toEqual([]);
});

describe('with several videos', () => {
  const videos = ['Show/Show.S01E01.mkv', 'Show/Show.S01E02.mkv', 'Show/Show.S01E10.mkv'];

  it.each([
    ['named after the video', 'Show/Show.S01E01.en.srt'],
    ['in a folder named after the video', 'Show/Subs/Show.S01E01/2_English.srt'],
    ['for the same episode', 'Subtitles/show 1x01 english.srt'],
  ])('takes a file %s', (_, path) => {
    expect(pick(videos[0], [path], videos)).toEqual([path]);
    expect(pick(videos[1], [path], videos)).toEqual([]);
    expect(pick(videos[2], [path], videos)).toEqual([]);
  });

  it('leaves out a file that belongs to no video in particular', () => {
    expect(pick(videos[0], ['Show/English.srt'], videos)).toEqual([]);
  });

  it('keeps films with similar names apart', () => {
    const films = ['Film.mkv', 'Film 2.mkv'];
    expect(pick('Film.mkv', ['Film.srt', 'Film 2.srt'], films)).toEqual(['Film.srt']);
    expect(pick('Film 2.mkv', ['Film.srt', 'Film 2.srt'], films)).toEqual(['Film 2.srt']);
  });
});
