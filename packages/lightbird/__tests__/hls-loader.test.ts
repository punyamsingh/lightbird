import { runInThisContext } from 'node:vm';
import type { HlsConfig, LoaderConfiguration, LoaderContext, RetryConfig } from 'hls.js';
import { hlsPolicyLoader } from '../src/players/hls-loader';
import { PlaybackError } from '../src/utils/playback-error';
import type { MediaRequestRule } from '../src/source/request-policy';

// jsdom lacks the fetch classes. These are Node's.
Object.assign(global, runInThisContext('({ Headers, Response })'));

const MEDIA = 'https://media.example.com';
const originalFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['performance'] });
  fetchMock.mockReset();
  global.fetch = fetchMock;
});
afterEach(() => jest.useRealTimers());
afterAll(() => { global.fetch = originalFetch; });

const RETRY: RetryConfig = { maxNumRetry: 2, retryDelayMs: 100, maxRetryDelayMs: 1000 };

function start(
  context: Partial<LoaderContext> & Record<string, unknown>,
  { headers, retry = null }: { headers?: MediaRequestRule['headers']; retry?: RetryConfig | null } = {},
) {
  const Loader = hlsPolicyLoader({ rules: [{ origins: [MEDIA], headers }] });
  const loader = new Loader({} as HlsConfig);
  const callbacks = { onSuccess: jest.fn(), onError: jest.fn(), onTimeout: jest.fn(), onAbort: jest.fn(), onProgress: jest.fn() };
  const loadPolicy = { maxTimeToFirstByteMs: 1000, maxLoadTimeMs: 5000, errorRetry: retry, timeoutRetry: retry };
  loader.load({ url: `${MEDIA}/a`, responseType: 'text', ...context }, { loadPolicy } as LoaderConfiguration, callbacks);
  return { loader, ...callbacks };
}
/** A request that ends only when it is aborted. */
const hang = (_url: string, { signal }: RequestInit) =>
  new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)));

it.each([
  ['manifest', { type: 'level' }],
  ['segment', { frag: { type: 'main' } }],
  ['segment', { frag: { type: 'audio' } }],
  ['text', { frag: { type: 'subtitle' } }],
  ['key', { frag: { type: 'main' }, keyInfo: {} }],
])('asks for the headers of a %s', async (kind, context) => {
  fetchMock.mockResolvedValue(new Response(''));
  const headers = jest.fn(() => ({}));
  start(context, { headers });
  await jest.advanceTimersByTimeAsync(0);
  expect(headers).toHaveBeenCalledWith(expect.objectContaining({ kind, url: `${MEDIA}/a` }));
});

it('hands over text, JSON and byte ranges with their statistics', async () => {
  fetchMock.mockImplementation(async () => new Response('{"a":1}'));
  const text = start({});
  const json = start({ responseType: 'json' });
  const bytes = start({ responseType: 'arraybuffer', rangeStart: 10, rangeEnd: 17 });
  await jest.advanceTimersByTimeAsync(0);
  expect(text.onSuccess.mock.calls[0][0]).toMatchObject({ data: '{"a":1}', code: 200 });
  expect(json.onSuccess.mock.calls[0][0].data).toEqual({ a: 1 });
  const [{ data }, stats] = bytes.onSuccess.mock.calls[0];
  expect(data.byteLength).toBe(7);
  expect(stats).toBe(bytes.loader.stats);
  expect(stats).toMatchObject({ loaded: 7, total: 7, aborted: false });
  expect(stats.loading.end).toBeGreaterThanOrEqual(stats.loading.first);
  expect(new Headers(fetchMock.mock.calls[2][1].headers).get('range')).toBe('bytes=10-16');
});

it('retries a busy server as often as the policy of the stream says', async () => {
  fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
  const { onError, loader } = start({}, { retry: RETRY });
  await jest.advanceTimersByTimeAsync(99);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(200);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(loader.stats.retry).toBe(2);
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError.mock.calls[0][0].code).toBe(503);
});

it('asks for a new token when it retries', async () => {
  fetchMock.mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(new Response('ok'));
  let token = 0;
  const { onSuccess } = start({}, { retry: RETRY, headers: () => ({ 'X-Token': String(++token) }) });
  await jest.advanceTimersByTimeAsync(100);
  expect(onSuccess).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls.map(([, init]) => new Headers(init.headers).get('x-token'))).toEqual(['1', '2']);
});

it('passes on why access failed, and does not retry it', async () => {
  fetchMock.mockResolvedValue(new Response('', { status: 401 }));
  const { onError } = start({}, { retry: RETRY });
  await jest.advanceTimersByTimeAsync(5000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [{ code }, , details] = onError.mock.calls[0];
  expect(code).toBe(401);
  expect(details).toBeInstanceOf(PlaybackError);
  expect(details.detail.code).toBe('authorization');
});

it('times out after its retries, also while the host is looking for headers', async () => {
  fetchMock.mockImplementation(hang);
  const slow = start({}, { retry: { ...RETRY, maxNumRetry: 1 } });
  const waiting = start({}, { headers: () => new Promise(() => {}) });
  await jest.advanceTimersByTimeAsync(2100);
  expect(slow.onTimeout).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(waiting.onTimeout).toHaveBeenCalledTimes(1);
  expect(slow.onError).not.toHaveBeenCalled();
});

it('ends the request, and says nothing more, once hls.js lets go of it', async () => {
  fetchMock.mockImplementation(hang);
  const aborted = start({}, { retry: RETRY });
  const destroyed = start({}, { retry: RETRY });
  await jest.advanceTimersByTimeAsync(0);
  aborted.loader.abort();
  destroyed.loader.destroy();
  await jest.advanceTimersByTimeAsync(10000);
  expect(fetchMock.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(aborted.onAbort).toHaveBeenCalledTimes(1);
  for (const { onError, onTimeout, onSuccess } of [aborted, destroyed]) {
    expect([onError, onTimeout, onSuccess].some(callback => callback.mock.calls.length)).toBe(false);
  }
});
