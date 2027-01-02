import { CaptionSettings, describeCaptionOffset } from '../src/captions';

const film = (name = 'Film.mkv', size = 3) => new File(['x'.repeat(size)], name);
const open = (media: Parameters<CaptionSettings['setMedia']>[0], track = 'English') => {
  const settings = new CaptionSettings();
  settings.setMedia(media);
  settings.setTrack({ name: track });
  return settings;
};
const offset = (settings: CaptionSettings) => settings.getState().offset;

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

describe('preferences', () => {
  it('keeps them for the next visit, and resets them without the timing', () => {
    const settings = open(film());
    settings.update({ look: 'yellow-on-black', size: 150, position: { x: 20, y: 10 }, restyle: true });
    settings.setOffset(2);
    const next = open('https://example.com/other.mp4');
    expect(next.getState().preferences).toEqual({ look: 'yellow-on-black', size: 150, position: { x: 20, y: 10 }, restyle: true });

    settings.reset();
    expect(settings.getState()).toMatchObject({ preferences: { look: 'default', size: 100, position: null, restyle: false }, offset: 2 });
    expect(localStorage.getItem('lightbird-captions')).toBeNull();
  });

  it('stores only what differs from the usual look', () => {
    new CaptionSettings().update({ size: 120 });
    expect(JSON.parse(localStorage.getItem('lightbird-captions')!)).toEqual({ size: 120 });
  });

  it('keeps values in range', () => {
    const settings = new CaptionSettings();
    settings.update({ size: 900, position: { x: -5, y: 400 } });
    expect(settings.getState().preferences).toMatchObject({ size: 200, position: { x: 0, y: 100 } });
  });

  it.each([
    'not json', 'null', '[]', '"text"', '{"look":"pink","size":"big","position":{"x":1},"restyle":1}', '{"position":{"x":null,"y":null}}',
  ])('falls back to the usual look for a stored %s', (stored) => {
    localStorage.setItem('lightbird-captions', stored);
    localStorage.setItem('lightbird-caption-timing', stored);
    const settings = open(film());
    expect(settings.getState()).toMatchObject({ preferences: { look: 'default', size: 100, position: null, restyle: false }, offset: 0 });
  });

  it('works where the page may not store anything', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const settings = open(film());
    settings.update({ size: 150 });
    settings.setOffset(1.5);
    settings.setTrack({ name: 'French' });
    settings.setTrack({ name: 'English' });
    expect(settings.getState()).toMatchObject({ preferences: { size: 150 }, offset: 1.5 });
  });
});

describe('timing', () => {
  it('belongs to one subtitle of one video', () => {
    open(film()).setOffset(-1.5);
    expect(offset(open(film()))).toBe(-1.5);
    expect(offset(open(film(), 'French'))).toBe(0);
    expect(offset(open(film('Other.mkv')))).toBe(0);
    // Another file with the same name.
    expect(offset(open(film('Film.mkv', 4)))).toBe(0);
  });

  it('follows the video and the subtitle that are open', () => {
    const settings = open(film());
    settings.setOffset(3);
    settings.setMedia(film('Other.mkv'));
    expect(offset(settings)).toBe(0);
    settings.setOffset(-2);
    settings.setMedia(film());
    expect(offset(settings)).toBe(3);
    settings.setTrack(null);
    expect(offset(settings)).toBe(0);
    settings.setTrack({ name: 'English' });
    expect(offset(settings)).toBe(3);
  });

  it('tells streams apart by their address, and by the ID of the page when there is one', () => {
    open('https://example.com/film.m3u8?episode=1#t=5').setOffset(1);
    expect(offset(open('https://example.com/film.m3u8?episode=1'))).toBe(1);
    expect(offset(open('https://example.com/film.m3u8?episode=2'))).toBe(0);
    open({ id: 'film-1' }).setOffset(2);
    expect(offset(open({ id: 'film-1' }))).toBe(2);
    expect(offset(open('film-1'))).toBe(0);
  });

  it('stores no address or file name', () => {
    open('https://example.com/film.m3u8?signature=secret').setOffset(1);
    open(film('Private.mkv')).setOffset(1);
    expect(localStorage.getItem('lightbird-caption-timing')).not.toMatch(/example|secret|Private|English/);
  });

  it('does not store a timing for an address that only lasts for this visit', () => {
    const settings = open('blob:https://example.com/1');
    settings.setOffset(1);
    settings.setTrack({ name: 'French' });
    settings.setTrack({ name: 'English' });
    expect(offset(settings)).toBe(1);
    expect(localStorage.getItem('lightbird-caption-timing')).toBeNull();
    settings.setMedia('blob:https://example.com/2');
    expect(offset(settings)).toBe(0);
  });

  it('is kept in tenths of a second, within five minutes', () => {
    const settings = open(film());
    const set = (seconds: number) => { settings.setOffset(seconds); return offset(settings); };
    expect([0.1 + 0.2, 1.26, 1000, -1000].map(set)).toEqual([0.3, 1.3, 300, -300]);
    expect(Object.is(set(-0.01), 0)).toBe(true);
    set(5);
    expect(set(NaN)).toBe(5);
  });

  it('forgets a timing that is reset, and the oldest of many', () => {
    const settings = open(film());
    settings.setOffset(1);
    settings.setOffset(0);
    expect(localStorage.getItem('lightbird-caption-timing')).toBeNull();
    for (let index = 0; index <= 200; index++) open({ id: String(index) }).setOffset(1);
    expect(offset(open({ id: '0' }))).toBe(0);
    expect(offset(open({ id: '1' }))).toBe(1);
  });

  it('needs a subtitle that the player can move', () => {
    const settings = new CaptionSettings();
    settings.setOffset(1);
    settings.setTrack({ name: 'English', browserOnly: true });
    settings.setOffset(1);
    expect(offset(settings)).toBe(0);
  });
});

it('tells about changes, with a new state only then', () => {
  const settings = open(film());
  const listener = jest.fn();
  const stop = settings.subscribe(listener);
  const before = settings.getState();
  settings.setTrack({ name: 'English', styled: false });
  expect(listener).not.toHaveBeenCalled();
  expect(settings.getState()).toBe(before);
  settings.setTrack({ name: 'English', styled: true });
  settings.setOffset(1);
  expect(listener).toHaveBeenCalledTimes(2);
  stop();
  settings.setOffset(2);
  expect(listener).toHaveBeenCalledTimes(2);
});

it('tells pictures from text of the same name, and keeps their timing', () => {
  const settings = open(film());
  settings.setTrack({ name: 'English', picture: true });
  expect(settings.getState().track).toMatchObject({ picture: true });
  settings.setOffset(1.5);
  expect(settings.getState().offset).toBe(1.5);
});

it('names a timing in words', () => {
  expect([0, 1, -0.5, 2.5].map(describeCaptionOffset)).toEqual(['In time', '1 second later', '0.5 seconds earlier', '2.5 seconds later']);
});
