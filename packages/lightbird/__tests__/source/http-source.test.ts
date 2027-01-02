import { runInThisContext } from 'node:vm';
import { ByteCache } from '../../src/source/byte-cache';
import { FIRST_BYTES, HttpSource, readContentRange, readValidators, type HttpSourceOptions } from '../../src/source/http-source';
import { PlaybackError } from '../../src/utils/playback-error';

// jsdom lacks the fetch classes. These are Node's.
Object.assign(global, runInThisContext('({ Headers, Response, ReadableStream })'));

const KB = 1024;
const MB = KB * KB;
const SIZE = 64 * MB;
const CHUNK = 64 * KB;
const byteAt = (offset: number) => (offset * 7 + (offset >> 16)) % 251;

/** A server with one file. Each byte has the value of its place, so a wrong one shows. */
class Server {
  size = SIZE;
  headers: Record<string, string> = { ETag: '"one"', 'Last-Modified': 'Fri, 01 Jan 2027 00:00:00 GMT' };
  requests: Array<{ url: string; start: number; end: number; sent: number; open: boolean }> = [];
  open = 0;
  mostOpen = 0;
  /** Bytes after which a response waits for `go`. */
  pauseAt = Infinity;
  private waiting: Array<() => void> = [];
  /** Answers in place of the file, in this order. */
  answers: Array<(start: number, end: number) => Response | Promise<Response>> = [];

  request = jest.fn(async (url: string, range: string | undefined, signal: AbortSignal): Promise<Response> => {
    const [start, last] = /^bytes=(\d+)-(\d+)$/.exec(range!)!.slice(1).map(Number);
    const entry = { url, start, end: last + 1, sent: 0, open: true };
    this.requests.push(entry);
    signal.addEventListener('abort', () => { entry.open = false; });
    const answer = this.answers.shift();
    if (answer) return answer(start, last + 1);
    return this.part(entry, signal);
  });

  go() {
    this.pauseAt = Infinity;
    this.waiting.splice(0).forEach((resume) => resume());
  }

  part(entry: { start: number; end: number; sent: number; open: boolean }, signal?: AbortSignal, { stopAfter = Infinity, headers = {} } = {}) {
    const end = Math.min(entry.end, this.size);
    this.mostOpen = Math.max(this.mostOpen, ++this.open);
    let over = false;
    const finish = () => { if (!over) { over = true; entry.open = false; this.open--; } };
    const body = new ReadableStream({
      start: (controller) => signal?.addEventListener('abort', () => {
        finish();
        try { controller.error(new DOMException('', 'AbortError')); } catch { /* it has ended */ }
      }),
      pull: async (controller) => {
        if (entry.sent >= this.pauseAt) await new Promise<void>((resolve) => this.waiting.push(resolve));
        if (over) return;
        const from = entry.start + entry.sent;
        const bytes = new Uint8Array(Math.min(CHUNK, end - from)).map((_, i) => byteAt(from + i));
        entry.sent += bytes.length;
        if (bytes.length) controller.enqueue(bytes);
        if (from + bytes.length >= end || entry.sent >= stopAfter) {
          finish();
          controller.close();
        }
      },
      cancel: finish,
    }, { highWaterMark: 0 });
    return new Response(body, {
      status: 206, headers: { ...this.headers, 'Content-Range': `bytes ${entry.start}-${end - 1}/${this.size}`, ...headers },
    });
  }
}

let server: Server;
const sources: HttpSource[] = [];
function open(options: Partial<HttpSourceOptions> = {}) {
  const first = new Uint8Array(FIRST_BYTES).map((_, i) => byteAt(i));
  const source = new HttpSource({
    url: 'https://a.test/film.mkv', size: server.size, first, validators: readValidators(new Response('', { headers: server.headers })),
  }, { request: server.request, ...options });
  sources.push(source);
  return source;
}

function expectBytes(data: Uint8Array, offset: number, length: number) {
  expect(data).toHaveLength(length);
  expect(data.findIndex((value, i) => value !== byteAt(offset + i))).toBe(-1);
}

const status = (code: number) => () => new Response('', { status: code });
const offline = () => Promise.reject(new PlaybackError('unavailable', 'source', 'mkv'));
/** Settles without failing the test before it is looked at. */
const settled = <T>(promise: Promise<T>) => promise.then((value) => ({ value, error: undefined }), (error) => ({ value: undefined, error }));
const turn = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => { server = new Server(); });
afterEach(() => {
  jest.useRealTimers();
  for (const source of sources.splice(0)) source.close();
});

describe('reading in order', () => {
  it('asks for more at a time, without asking for anything twice', async () => {
    const source = open();
    for (let at = 0; at < 20 * MB; at += 512 * KB) expectBytes(await source.read(at, 512 * KB), at, 512 * KB);
    const sizes = server.requests.map(({ start, end }) => (end - start) / MB);
    expect(sizes.slice(0, 4)).toEqual([1, 2, 4, 4]);
    expect(Math.max(...sizes)).toBe(4);
    server.requests.slice(1).forEach(({ start }, i) => expect(start).toBe(server.requests[i].end));
    expect(server.requests[server.requests.length - 1].end).toBeLessThanOrEqual(25 * MB);
    expect(server.mostOpen).toBeLessThanOrEqual(2);
  });

  it('starts with the bytes that came with the first response', async () => {
    expectBytes(await open().read(1000, 5000), 1000, 5000);
    expect(server.request).not.toHaveBeenCalled();
  });

  it('gives bytes as they arrive, before the response is complete', async () => {
    server.pauseAt = 256 * KB;
    expectBytes(await open().read(10 * MB, 100 * KB), 10 * MB, 100 * KB);
    expect(server.requests[0].open).toBe(true);
  });

  it('ends at the end of the file', async () => {
    const source = open();
    expectBytes(await source.read(SIZE - 1000, 5000), SIZE - 1000, 1000);
    await expect(source.read(SIZE, 10)).resolves.toHaveLength(0);
    expect(server.requests).toHaveLength(1);
  });
});

describe('jumps', () => {
  it('asks for little at the new place, and nothing in between', async () => {
    const source = open();
    expectBytes(await source.read(40 * MB, 1000), 40 * MB, 1000);
    expect(server.requests).toMatchObject([{ start: 40 * MB, end: 40 * MB + FIRST_BYTES }]);
  });

  it('stops a request that nobody waits for any more, and keeps what it brought', async () => {
    const source = open();
    server.pauseAt = 128 * KB;
    const left = new AbortController();
    const reading = settled(source.read(10 * MB, 512 * KB, left.signal));
    await turn();
    left.abort();
    expect((await reading).error).toMatchObject({ name: 'AbortError' });
    expect(server.requests[0]).toMatchObject({ open: false, sent: 128 * KB });
    expectBytes(await source.read(10 * MB, 128 * KB), 10 * MB, 128 * KB);
    expect(server.requests).toHaveLength(1);
    server.go();
    expectBytes(await source.read(10 * MB + 128 * KB, 1000), 10 * MB + 128 * KB, 1000);
  });

  it('goes on for the others who wait for it', async () => {
    const source = open();
    server.pauseAt = 0;
    const left = new AbortController();
    const gone = settled(source.read(10 * MB, 1000, left.signal));
    const staying = source.read(10 * MB + 1000, 1000);
    await turn();
    left.abort();
    await gone;
    server.go();
    expectBytes(await staying, 10 * MB + 1000, 1000);
    expect(server.requests).toHaveLength(1);
  });

  it('keeps a long part that has yet to be read while short ones come in', async () => {
    const source = open();
    for (let at = 0; at < 4 * MB; at += 512 * KB) await source.read(at, 512 * KB);
    const ahead = server.requests[server.requests.length - 1];
    expect(ahead.end - ahead.start).toBe(4 * MB);
    while (ahead.open) await turn();
    for (let i = 0; i < 6; i++) {
      await source.read((20 + 5 * i) * MB, 512 * KB);
      await turn();
    }
    const { length } = server.requests;
    expectBytes(await source.read(ahead.start + MB, 1000), ahead.start + MB, 1000);
    expect(server.requests).toHaveLength(length);
  });

  it('does not keep more than it may', async () => {
    const source = open();
    for (let at = 0; at < 40 * MB; at += 512 * KB) await source.read(at, 512 * KB);
    const { length } = server.requests;
    await source.read(MB, 1000);
    expect(server.requests).toHaveLength(length + 1);
  });

  it('never has more requests open than the cache asks for and one ahead', async () => {
    const cache = new ByteCache(open());
    const reader = cache.openReader();
    await Promise.all(Array.from({ length: 12 }, (_, i) => reader.read(i * 5 * MB, 100).then((data) => expectBytes(data, i * 5 * MB, 100))));
    expect(server.mostOpen).toBeLessThanOrEqual(5);
    const { length } = server.requests;
    expectBytes(await reader.read(5 * MB, 100), 5 * MB, 100);
    expect(server.requests).toHaveLength(length);
    cache.close();
    expect(server.open).toBe(0);
  });
});

describe('a server that fails', () => {
  beforeEach(() => { jest.useFakeTimers(); });

  it('is asked again for what is missing', async () => {
    server.answers = [
      offline, status(503),
      (start, end) => server.part({ start, end, sent: 0, open: true }, undefined, { stopAfter: 128 * KB }),
    ];
    const reading = open().read(10 * MB, 256 * KB);
    await jest.advanceTimersByTimeAsync(3000);
    expectBytes(await reading, 10 * MB, 256 * KB);
    expect(server.requests.map(({ start }) => start - 10 * MB)).toEqual([0, 0, 0, 128 * KB]);
  });

  it.each([['offline', offline, undefined], ['503', status(503), 503]])('is given up on after six tries when it stays %s', async (_, answer, httpStatus) => {
    server.answers = Array(50).fill(answer);
    const source = open();
    const reading = settled(source.read(10 * MB, 1000));
    await jest.advanceTimersByTimeAsync(120_000);
    expect((await reading).error.detail).toMatchObject({ code: 'unavailable', httpStatus });
    expect(server.requests).toHaveLength(6);
    expect(source.error?.detail.httpStatus).toBe(httpStatus);
    // It can come back.
    server.answers = [];
    expectBytes(await source.read(10 * MB, 1000), 10 * MB, 1000);
  });

  it('that says nothing for 15 seconds counts as failed', async () => {
    server.pauseAt = 64 * KB;
    const reading = open().read(10 * MB, 256 * KB);
    await jest.advanceTimersByTimeAsync(14_000);
    expect(server.requests).toHaveLength(1);
    server.pauseAt = Infinity;
    await jest.advanceTimersByTimeAsync(2000);
    expectBytes(await reading, 10 * MB, 256 * KB);
    expect(server.requests).toMatchObject([{ open: false }, { start: 10 * MB + 64 * KB }]);
  });

  it.each<[string, (start: number, end: number) => Response]>([
    ['ignores the range', status(200)],
    ['says that the range does not exist', status(416)],
    ['sends another range', (start, end) => server.part({ start: start + 1, end, sent: 0, open: true })],
    ['has a file of another size', (start, end) => server.part({ start, end, sent: 0, open: true }, undefined, { headers: { 'Content-Range': `bytes ${start}-${end - 1}/${SIZE + 1}` } })],
    ['has a newer file', (start, end) => server.part({ start, end, sent: 0, open: true }, undefined, { headers: { 'Last-Modified': 'Sat, 02 Jan 2027 00:00:00 GMT' } })],
    ['has no file any more', status(404)],
  ])('is not asked again when it %s', async (_, answer) => {
    const source = open();
    server.answers = [answer];
    const reading = settled(source.read(10 * MB, 1000));
    await jest.advanceTimersByTimeAsync(60_000);
    expect((await reading).error.detail.code).toBe('unavailable');
    // Nor for other parts, which may be of another file as well.
    await expect(source.read(0, 1000)).rejects.toBe(source.error);
    expect(server.requests).toHaveLength(1);
  });

  it('can have another tag for a file with the same date', async () => {
    server.headers.ETag = '"from another machine"';
    const source = open();
    server.headers.ETag = '"one"';
    expectBytes(await source.read(10 * MB, 1000), 10 * MB, 1000);
  });

  it('counts as changed when only the tag says so', async () => {
    server.headers = { ETag: '"one"' };
    const source = open();
    server.headers = { ETag: '"two"' };
    expect((await settled(source.read(10 * MB, 1000))).error.detail.code).toBe('unavailable');
  });
});

describe('an address that has expired', () => {
  const NEW = 'https://b.test/film.mkv?signature=new';

  it('is replaced once for all requests, and reading goes on', async () => {
    server.headers = { ETag: '"one"' };
    server.answers = [status(403), status(403)];
    const renew = jest.fn(async () => NEW);
    const source = open({ renew });
    // Another server has tags of its own.
    server.headers = { ETag: '"two"' };
    const [one, two] = await Promise.all([source.read(10 * MB, 1000), source.read(20 * MB, 1000)]);
    expectBytes(one, 10 * MB, 1000);
    expectBytes(two, 20 * MB, 1000);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(renew).toHaveBeenCalledWith('https://a.test/film.mkv', expect.objectContaining({ code: 'authorization', httpStatus: 403 }), expect.anything());
    expect(server.requests.slice(2).map(({ url }) => url)).toEqual([NEW, NEW]);
  });

  it('can look like a network failure, and is asked for after the second', async () => {
    jest.useFakeTimers();
    server.answers = [offline, offline];
    const renew = jest.fn(async () => NEW);
    const reading = open({ renew }).read(10 * MB, 1000);
    await jest.advanceTimersByTimeAsync(1000);
    expectBytes(await reading, 10 * MB, 1000);
    expect(server.requests.map(({ url }) => url)).toEqual(['https://a.test/film.mkv', 'https://a.test/film.mkv', NEW]);
  });

  it('ends playback when two new ones are refused as well, or there is none', async () => {
    server.answers = Array(10).fill(status(403));
    let count = 0;
    const renew = jest.fn(async () => `https://b.test/${++count}`);
    expect((await settled(open({ renew }).read(10 * MB, 1000))).error.detail).toMatchObject({ code: 'authorization', httpStatus: 403 });
    expect(renew).toHaveBeenCalledTimes(2);
    expect(server.requests).toHaveLength(3);
    expect((await settled(open({ renew: async () => null }).read(10 * MB, 1000))).error.detail.code).toBe('authorization');
    expect(server.requests).toHaveLength(4);
  });

  it('can be replaced by the host itself', async () => {
    const source = open();
    source.renew(NEW);
    await source.read(10 * MB, 1000);
    expect(server.requests[0].url).toBe(NEW);
  });

  it('does not take a file of another size from the new one', async () => {
    const source = open();
    source.renew(NEW);
    server.size = SIZE - 5;
    await expect(source.read(10 * MB, 1000)).rejects.toMatchObject({ detail: { code: 'unavailable' } });
  });
});

it('ends every request when it is closed', async () => {
  server.pauseAt = 0;
  const source = open();
  const reading = settled(source.read(10 * MB, 1000));
  await turn();
  source.close();
  expect((await reading).error).toMatchObject({ name: 'InvalidStateError' });
  expect(server.open).toBe(0);
  await expect(source.read(0, 1)).rejects.toMatchObject({ name: 'InvalidStateError' });
});

it.each([
  ['bytes 0-9/100', 206, { start: 0, end: 10, size: 100 }],
  ['bytes 0-9/100', 200, undefined],
  ['bytes 0-9/*', 206, undefined],
  ['bytes 9-0/100', 206, undefined],
  ['bytes 0-100/100', 206, undefined],
  ['items 0-9/100', 206, undefined],
  [undefined, 206, undefined],
])('reads the range %s of a response with status %s', (value, code, expected) => {
  expect(readContentRange(new Response('', { status: code, headers: value ? { 'Content-Range': value } : {} }))).toEqual(expected);
});
