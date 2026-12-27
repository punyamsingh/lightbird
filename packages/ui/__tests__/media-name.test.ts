import { splitMediaName } from '../src/utils/media-name';

describe('splitMediaName', () => {
  it.each([
    ['VN20261104_211240.mp4', 'VN20261104_211240', 'mp4'],
    ['Holiday.MKV', 'Holiday', 'MKV'],
    ['Movie.Part.1.final.webm', 'Movie.Part.1.final', 'webm'],
    ['archive.tar.gz', 'archive.tar', 'gz'],
    ['playlist.m3u8', 'playlist', 'm3u8'],
    ['.config.mov', '.config', 'mov'],
    ['clip.a', 'clip', 'a'],
  ])('splits %s into a title and an extension', (name, title, extension) => {
    expect(splitMediaName(name)).toEqual({ title, extension });
  });

  it.each([
    ['a name without a dot', 'Live Stream'],
    ['a hidden file', '.gitignore'],
    ['a dot followed by words', 'Movie.Part 1 final'],
    ['a trailing dot', 'To be continued.'],
    ['more than five characters after the dot', 'backup.sqlite3'],
    ['punctuation after the dot', 'report.v1-2'],
    ['a version or channel number', 'Channel 7.1'],
    ['an empty name', ''],
  ])('keeps %s whole', (_case, name) => {
    expect(splitMediaName(name)).toEqual({ title: name, extension: null });
  });

  it('returns the extension as it was written', () => {
    expect(splitMediaName('Trailer.Mp4').extension).toBe('Mp4');
  });
});
