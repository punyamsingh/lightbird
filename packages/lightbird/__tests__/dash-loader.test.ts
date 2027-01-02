import { runInThisContext } from 'node:vm';
import shaka from 'shaka-player/dist/shaka-player.dash-es2021.js';
import { readDashError } from '../src/players/dash-error';
import { applyDashPolicy } from '../src/players/dash-loader';
import type { MediaRequestRule } from '../src/source/request-policy';

// jsdom lacks the fetch classes. These are Node's.
Object.assign(global, runInThisContext('({ Headers, Response })'));

const { NetworkingEngine } = shaka.net;
const { RequestType } = NetworkingEngine;
const MEDIA = 'https://media.example.com';
const originalFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
});
afterAll(() => { global.fetch = originalFetch; });

/** Shaka's networking without its player, which needs a browser. */
function start(headers?: MediaRequestRule['headers'], maxAttempts = 1, timeout = 0) {
  const progress = jest.fn();
  const engine = new NetworkingEngine((time, bytes) => progress(time, bytes));
  engine.configure({ forceHTTP: false, forceHTTPS: false, minBytesForProgressEvents: 0 });
  applyDashPolicy({ getNetworkingEngine: () => engine }, { rules: [{ origins: [MEDIA], headers }] });
  const ask = (type = RequestType.SEGMENT, context?: shaka.extern.RequestContext) => engine.request(type,
    NetworkingEngine.makeRequest([`${MEDIA}/a`], { maxAttempts, baseDelay: 1, backoffFactor: 1, fuzzFactor: 0, timeout, stallTimeout: 0, connectionTimeout: 0 }),
    context);
  const fails = (...options: Parameters<typeof ask>) => ask(...options).promise.then(
    () => { throw new Error('it did not fail'); }, (error: unknown) => readDashError(error));
  return { engine, ask, fails, progress };
}

it.each([
  ['manifest', RequestType.MANIFEST],
  ['manifest', RequestType.TIMING],
  ['segment', RequestType.SEGMENT],
  ['key', RequestType.KEY],
])('asks for the headers of a %s', async (kind, type) => {
  fetchMock.mockResolvedValue(new Response('ok'));
  const headers = jest.fn(() => ({ 'X-Access': 'pass' }));
  await start(headers).ask(type).promise;
  expect(headers).toHaveBeenCalledWith(expect.objectContaining({ kind, url: `${MEDIA}/a` }));
  expect(new Headers(fetchMock.mock.calls[0][1].headers).get('x-access')).toBe('pass');
});

it('hands over the bytes, and says how fast they came', async () => {
  fetchMock.mockResolvedValue(new Response('12345', { headers: { 'Content-Type': 'video/mp4' } }));
  const { ask, progress } = start();
  const { data, status, headers } = await ask().promise;
  expect(new TextDecoder().decode(new Uint8Array(data instanceof ArrayBuffer ? data : []))).toBe('12345');
  expect([status, headers['content-type']]).toEqual([200, 'video/mp4']);
  expect(progress.mock.calls.reduce((sum, [, bytes]) => sum + bytes, 0)).toBe(5);
});

it('tries a busy server again, and then says what it answered', async () => {
  fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
  expect(await start(undefined, 3).fails(RequestType.MANIFEST)).toMatchObject({ status: 503, manifest: true });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('does not repeat what the policy itself refuses', async () => {
  const { fails } = start(() => { throw new Error('private'); }, 3);
  const failure = await fails();
  expect(failure?.policy).toMatchObject({ backend: 'dash', retryable: false });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('ends a request that takes too long or is no longer wanted', async () => {
  const signals: AbortSignal[] = [];
  fetchMock.mockImplementation((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
    signals.push(signal);
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  expect((await start(undefined, 1, 20).fails())?.code).toBe(shaka.util.Error.Code.TIMEOUT);
  const { ask } = start();
  const request = ask();
  const ended = request.promise.catch((error: unknown) => readDashError(error)?.code);
  await new Promise(resolve => setTimeout(resolve, 5));
  await request.abort();
  expect(await ended).toBe(shaka.util.Error.Code.OPERATION_ABORTED);
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, true]);
});
