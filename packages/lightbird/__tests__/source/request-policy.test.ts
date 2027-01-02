/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://app.example.com/watch/"}
 */
import { runInThisContext } from 'node:vm';
import { fetchMedia, type MediaRequestPolicy, type MediaRequestRule } from '../../src/source/request-policy';
import { describePlaybackError } from '../../src/utils/playback-error';
import { fetchMediaResource, resolveMediaSourceType } from '../../src/source';
import { prepareRemoteSource } from '../../src/source/prepare-remote-source';

// jsdom lacks the fetch classes. These are Node's.
Object.assign(global, runInThisContext('({ Headers, Response })'));

const MEDIA = 'https://media.example.com';
const SECRET = 'Bearer private-token';
const originalFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => new Response('data'));
  global.fetch = fetchMock;
});
afterAll(() => { global.fetch = originalFetch; });

const policy = (...rules: Array<Partial<MediaRequestRule>>): MediaRequestPolicy =>
  ({ rules: rules.map(rule => ({ origins: [MEDIA], ...rule })) });
const sent = (call = 0) => {
  const [url, init = {}] = fetchMock.mock.calls[call];
  return { url, init, headers: Object.fromEntries(new Headers(init.headers)) };
};
const detail = (request: Promise<unknown>) =>
  request.then(() => { throw new Error('should fail'); }, error => describePlaybackError(error, 'source', 'native'));
const redirect = () => Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' });

describe('which requests a rule applies to', () => {
  const authorized = policy({ kinds: ['manifest', 'key'], headers: { Authorization: SECRET } });

  it('adds headers to the kinds and the exact origin it names', async () => {
    await fetchMedia(authorized, { url: `${MEDIA}/live.m3u8`, kind: 'manifest' }, 'hls');
    expect(sent().headers).toEqual({ authorization: SECRET });
  });

  it.each([
    ['another kind', `${MEDIA}/1.ts`, 'segment'],
    ['another origin', 'https://cdn.example.net/live.m3u8', 'manifest'],
    ['a longer host name', 'https://media.example.com.evil.test/live.m3u8', 'manifest'],
    ['another port', 'https://media.example.com:8443/live.m3u8', 'manifest'],
    ['plain HTTP', 'http://media.example.com/live.m3u8', 'manifest'],
    ['a blob of that origin', `blob:${MEDIA}/1234`, 'manifest'],
  ] as const)('leaves %s alone', async (_, url, kind) => {
    await fetchMedia(authorized, { url, kind }, 'hls', { headers: { Range: 'bytes=0-9' } });
    expect(sent().init).toEqual({ headers: { Range: 'bytes=0-9' }, signal: undefined });
  });

  it('uses the first rule that matches, and resolves relative addresses', async () => {
    const rules = policy(
      { origins: ['https://app.example.com/'], headers: { 'X-Rule': 'first' } },
      { origins: ['https://app.example.com'], headers: { 'X-Rule': 'second' } },
    );
    await fetchMedia(rules, { url: 'clip.mkv', kind: 'media' }, 'mkv');
    expect(sent().headers).toEqual({ 'x-rule': 'first' });
  });

  it('warns about an origin that is not one, and sends it nothing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    await fetchMedia(policy({ origins: ['media.example.com'], headers: { Authorization: SECRET } }),
      { url: `${MEDIA}/a`, kind: 'media' }, 'native');
    expect(sent().headers).toEqual({});
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"media.example.com"'));
    warn.mockRestore();
  });
});

describe('what a request carries', () => {
  it('asks for headers each time, and keeps the range of the player', async () => {
    let token = 0;
    const headers = jest.fn(async () => ({ Authorization: `token ${++token}`, Range: 'bytes=5-6' }));
    const request = { url: `${MEDIA}/a`, kind: 'segment' } as const;
    await fetchMedia(policy({ headers }), request, 'hls', { headers: { Range: 'bytes=0-9' } });
    await fetchMedia(policy({ headers }), request, 'hls');
    expect(headers).toHaveBeenCalledWith({ ...request, signal: undefined });
    expect(sent(0).headers).toEqual({ authorization: 'token 1', range: 'bytes=0-9' });
    expect(sent(1).headers).toMatchObject({ authorization: 'token 2' });
  });

  it.each([
    [{ headers: { Authorization: SECRET } }, 'manual'],
    [{ credentials: 'include' }, 'manual'],
    [{ credentials: 'include', headers: { Authorization: SECRET }, followRedirects: true }, undefined],
    [{ credentials: 'omit' }, undefined],
    [{ headers: () => ({}) }, undefined],
  ] as Array<[Partial<MediaRequestRule>, string | undefined]>)('with %j handles redirects as %s', async (rule, expected) => {
    await fetchMedia(policy(rule), { url: `${MEDIA}/a`, kind: 'media' }, 'native');
    expect(sent().init.redirect).toBe(expected);
    expect(sent().init.credentials).toBe(rule.credentials);
  });
});

describe('failures', () => {
  const authorized = policy({ headers: { Authorization: SECRET } });
  const request = { url: `${MEDIA}/a?signature=private-signature`, kind: 'manifest' } as const;

  it('names a redirect that it did not follow', async () => {
    fetchMock.mockResolvedValue(redirect());
    expect(await detail(fetchMedia(authorized, request, 'hls'))).toMatchObject({ code: 'redirect_blocked', stage: 'manifest' });
  });

  it('names CORS when the server answers otherwise, without sending the secret again', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await detail(fetchMedia(authorized, request, 'hls'))).toMatchObject({ code: 'cors', retryable: false });
    expect(sent(1).headers).toEqual({});
    expect(sent(1).init).toMatchObject({ mode: 'no-cors', credentials: 'omit' });

    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await detail(fetchMedia(authorized, request, 'hls'))).toMatchObject({ code: 'unreadable', retryable: true });
  });

  it('does not blame CORS on the site itself', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const own = policy({ origins: ['https://app.example.com'], headers: { Authorization: SECRET } });
    expect(await detail(fetchMedia(own, { url: '/a', kind: 'media' }, 'native'))).toMatchObject({ code: 'unavailable' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('reports expired access for HTTP %i', async status => {
    fetchMock.mockResolvedValue(new Response('no', { status }));
    expect(await detail(fetchMedia(authorized, request, 'hls'))).toMatchObject({ code: 'authorization', httpStatus: status });
  });

  it('reports access, not a crash, when the host has no headers to give', async () => {
    const failing = policy({ headers: () => { throw new Error(SECRET); } });
    const error = await detail(fetchMedia(failing, request, 'hls'));
    expect(error).toMatchObject({ code: 'authorization' });
    expect(JSON.stringify(error)).not.toMatch(/private|https?:/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops waiting for headers, and sends nothing, once the load is cancelled', async () => {
    const load = new AbortController();
    const waiting = fetchMedia(policy({ headers: () => new Promise(() => {}) }), { ...request, signal: load.signal }, 'hls');
    load.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('source loading', () => {
  const requests = policy({ headers: { Authorization: SECRET } });

  it('waits for slow headers before it gives up on a probe', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(async () => new Response('#EXTM3U\n'));
      const slow = policy({
        headers: () => new Promise(resolve => setTimeout(() => resolve({ Authorization: SECRET }), 5000)),
      });
      const type = resolveMediaSourceType(`${MEDIA}/channel`, { requests: slow });
      await jest.advanceTimersByTimeAsync(5000);
      await expect(type).resolves.toBe('hls');
      expect(sent().headers.authorization).toBe(SECRET);

      // The server still has to answer in time.
      fetchMock.mockImplementation((_url, { signal }: RequestInit) =>
        new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))));
      const silent = resolveMediaSourceType(`${MEDIA}/channel`, { requests: policy({ credentials: 'include' }) });
      await jest.advanceTimersByTimeAsync(2000);
      await expect(silent).resolves.toBe('native');
    } finally {
      jest.useRealTimers();
    }
  });

  it('probes with the policy, and rejects when access is refused', async () => {
    fetchMock.mockResolvedValueOnce(new Response('#EXTM3U\n'));
    await expect(resolveMediaSourceType(`${MEDIA}/channel`, { requests })).resolves.toBe('hls');
    expect(sent().headers).toEqual({ authorization: SECRET, range: 'bytes=0-1023' });

    fetchMock.mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(resolveMediaSourceType(`${MEDIA}/channel`, { requests })).rejects.toMatchObject({ name: 'PlaybackError' });
    fetchMock.mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(resolveMediaSourceType(`${MEDIA}/channel`)).resolves.toBe('native');
  });

  it('downloads an MKV with the policy, and keeps the reason when that fails', async () => {
    const { source } = await prepareRemoteSource(`${MEDIA}/film.mkv`, { requests });
    expect((source as File).name).toBe('film.mkv');
    expect(sent().headers).toEqual({ authorization: SECRET, range: 'bytes=0-524287' });
    fetchMock.mockResolvedValue(redirect());
    expect(await detail(prepareRemoteSource(`${MEDIA}/film.mkv`, { requests }))).toMatchObject({ code: 'redirect_blocked', backend: 'mkv' });
  });

  it('fetches other resources plainly without a policy', async () => {
    await fetchMediaResource({ url: '/en.vtt', kind: 'text' });
    expect(fetchMock).toHaveBeenCalledWith('/en.vtt', { signal: undefined });
  });
});
