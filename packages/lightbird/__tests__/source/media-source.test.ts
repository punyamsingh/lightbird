import { inferMediaSourceType, resolveMediaSourceType } from '../../src/source';

const URL = 'https://media.example.com/watch';
const originalFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
});
afterAll(() => { global.fetch = originalFetch; });

function response(prefix: string, mime = 'application/octet-stream', url = URL) {
  const read = jest.fn().mockResolvedValueOnce({ value: new TextEncoder().encode(prefix), done: false })
    .mockResolvedValueOnce({ done: true });
  const cancel = jest.fn().mockResolvedValue(undefined);
  const releaseLock = jest.fn();
  fetchMock.mockResolvedValue({
    ok: true, url, headers: { get: () => mime },
    body: { getReader: () => ({ read, cancel, releaseLock }) },
  });
  return { read, cancel, releaseLock };
}

it('orders explicit types, filenames and local MIME without making requests', async () => {
  const file = new File([], 'movie.mkv', { type: 'video/mp4' });
  expect(inferMediaSourceType(file)).toBe('mkv');
  expect(inferMediaSourceType(file, 'native')).toBe('native');
  expect(inferMediaSourceType(new Blob([], { type: 'video/x-matroska' }))).toBe('mkv');
  await expect(resolveMediaSourceType('https://media.example.com/clip.mp4?foo=.m3u8')).resolves.toBe('native');
  await expect(resolveMediaSourceType(URL, { type: 'dash' })).resolves.toBe('dash');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('reads the extension of a file name that contains URL punctuation', () => {
  expect(inferMediaSourceType(new File([], 'Episode #1.mkv'))).toBe('mkv');
  expect(inferMediaSourceType(new File([], 'Who? Part 2.MKV'))).toBe('mkv');
  expect(inferMediaSourceType('https://media.example.com/clip.mp4#t=1.mkv')).toBe('native');
});

it('keeps treating an HLS MIME hint in the URL as HLS', () => {
  expect(inferMediaSourceType('/play.mp4?type=application/x-mpegURL')).toBe('hls');
});

it.each([
  ['matroska', 'video/mp4', 'mkv'],
  ['webm', 'video/x-matroska', 'native'],
])('tells %s apart by its header, not by the MIME type %s', async (docType, mime, expected) => {
  response(`\x1aE\uFFFD\uFFFD\x01\x00\x42\uFFFD${docType}`, mime);
  await expect(resolveMediaSourceType(URL)).resolves.toBe(expected);
});

it('uses the MIME type when the body is empty', async () => {
  response('', 'application/dash+xml; charset=utf-8');
  await expect(resolveMediaSourceType(URL)).resolves.toBe('dash');
});

it('recognizes HLS after a redirect even with a misleading MIME type', async () => {
  const { cancel, releaseLock } = response('#EXTM3U\n#EXT-X-VERSION:3', 'video/mp4', 'https://cdn.example.net/redirected');
  await expect(resolveMediaSourceType(URL)).resolves.toBe('hls');
  expect(fetchMock).toHaveBeenCalledWith(URL, {
    headers: { Range: 'bytes=0-1023' }, signal: expect.any(AbortSignal),
  });
  expect(cancel).toHaveBeenCalled();
  expect(releaseLock).toHaveBeenCalled();
});

it('classifies DASH and cancels the body even if the server ignores Range', async () => {
  const { read, cancel } = response('<?xml version="1.0"?><MPD ' + ' '.repeat(8192), 'text/plain');
  await expect(resolveMediaSourceType(URL)).resolves.toBe('dash');
  expect(read).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalled();
});

it('falls back to the browser for unavailable metadata and false manifest MIME', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('CORS'));
  await expect(resolveMediaSourceType(URL)).resolves.toBe('native');
  response('binary payload', 'application/vnd.apple.mpegurl');
  await expect(resolveMediaSourceType(URL)).resolves.toBe('native');
});

it('aborts the fetch when the active load ends', async () => {
  const load = new AbortController();
  fetchMock.mockImplementation((_url, { signal }: RequestInit) => new Promise((_resolve, reject) => {
    signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
  }));
  const pending = resolveMediaSourceType(URL, { signal: load.signal });
  load.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
});
