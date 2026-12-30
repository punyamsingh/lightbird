import { abortError, type ByteSource } from '../../src/source/byte-source';
import { ByteCache, type ByteCacheOptions } from '../../src/source/byte-cache';

const byteAt = (position: number) => (position * 31 + Math.floor(position / 256)) % 256;
const expected = (offset: number, length: number) => Array.from({ length }, (_, i) => byteAt(offset + i));

interface OpenRead { offset: number; length: number; settle(error?: Error): void }

/** Makes its bytes from their position, so a huge file costs no memory. */
class FakeSource implements ByteSource {
  readonly id = 'fake';
  readonly seekable: boolean = true;
  readonly log: Array<[number, number]> = [];
  readonly open: OpenRead[] = [];
  aborted = 0;
  closed = false;
  /** Holds each read until the test settles it. */
  manual = false;
  /** Most bytes returned by one read. */
  most = Infinity;

  constructor(private readonly total: number, readonly size: number | undefined = total) {}

  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    this.log.push([offset, length]);
    return new Promise((resolve, reject) => {
      const entry: OpenRead = {
        offset,
        length,
        settle: (error) => {
          this.open.splice(this.open.indexOf(entry), 1);
          if (error) return reject(error);
          const count = Math.max(0, Math.min(length, this.most, this.total - offset));
          resolve(Uint8Array.from({ length: count }, (_, i) => byteAt(offset + i)));
        },
      };
      this.open.push(entry);
      signal?.addEventListener('abort', () => {
        this.aborted++;
        entry.settle(abortError());
      });
      if (!this.manual) queueMicrotask(() => this.open.includes(entry) && entry.settle());
    });
  }

  close(): void {
    this.closed = true;
  }

  offsets(): number[] {
    return this.open.map(({ offset }) => offset);
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const small: ByteCacheOptions = { blockSize: 10, capacity: 80, maxReads: 4 };

function setup(total = 1000, options: ByteCacheOptions = small, size: number | undefined = total) {
  const source = new FakeSource(total, size);
  const cache = new ByteCache(source, options);
  return { source, cache, reader: cache.openReader() };
}

describe('reading', () => {
  test('returns exact bytes for varying and overlapping ranges', async () => {
    const { reader } = setup();
    for (const [offset, length] of [[0, 1], [5, 10], [8, 40], [0, 100], [333, 77], [340, 3], [990, 10]]) {
      expect(Array.from(await reader.read(offset, length))).toEqual(expected(offset, length));
    }
  });

  test('stops at the end of the media', async () => {
    const { reader } = setup(25);
    expect(Array.from(await reader.read(20, 50))).toEqual(expected(20, 5));
    expect(await reader.read(25, 10)).toHaveLength(0);
    expect(await reader.read(5, 0)).toHaveLength(0);
  });

  test('joins short reads', async () => {
    const { source, reader } = setup();
    source.most = 3;
    expect(Array.from(await reader.read(4, 23))).toEqual(expected(4, 23));
  });

  test('finds the end when the size is unknown', async () => {
    const source = new FakeSource(25);
    Object.defineProperty(source, 'size', { value: undefined });
    const cache = new ByteCache(source, small);
    expect(cache.size).toBeUndefined();
    expect(Array.from(await cache.openReader().read(12, 60))).toEqual(expected(12, 13));
    expect(cache.size).toBe(25);
  });

  test('reports media that ends before its stated size', async () => {
    const { reader } = setup(25, small, 40);
    await expect(reader.read(0, 40)).rejects.toThrow('ended before its stated size');
  });

  test('gives each caller its own copy', async () => {
    const { reader } = setup();
    (await reader.read(0, 10)).fill(0);
    expect(Array.from(await reader.read(0, 10))).toEqual(expected(0, 10));
  });

  test.each([[-1, 1], [0, -1], [0.5, 1], [NaN, 1], [0, Infinity], [Number.MAX_SAFE_INTEGER, 1]])(
    'rejects the range %p, %p', async (offset, length) => {
      await expect(setup().reader.read(offset, length)).rejects.toThrow(RangeError);
    });

  test('refuses bad limits and sources that cannot seek', () => {
    expect(() => new ByteCache(new FakeSource(1), { maxReads: 0 })).toThrow(RangeError);
    const source = new FakeSource(1);
    Object.defineProperty(source, 'seekable', { value: false });
    expect(() => new ByteCache(source)).toThrow(TypeError);
  });

  test('a failed block can be read again', async () => {
    const { source, reader } = setup();
    source.manual = true;
    const failed = reader.read(0, 30);
    source.open[1].settle(new Error('disk'));
    await expect(failed).rejects.toThrow('disk');
    await flush();
    expect(source.open).toHaveLength(0); // the other blocks were given up
    source.manual = false;
    expect(Array.from(await reader.read(0, 30))).toEqual(expected(0, 30));
  });
});

describe('limits', () => {
  test('reads across a huge file inside the memory and concurrency caps', async () => {
    const GiB = 2 ** 30;
    const { source, cache, reader } = setup(40 * GiB, { blockSize: 1024, capacity: 16 * 1024, maxReads: 3 });
    for (let i = 0; i < 100; i++) {
      const offset = Math.floor((i / 100) * 40 * GiB) + i;
      expect(Array.from(await reader.read(offset, 16))).toEqual(expected(offset, 16));
    }
    await reader.read(7, 100 * 1024); // larger than the whole cache
    const stats = cache.stats();
    expect(stats.peakCachedBytes).toBeLessThanOrEqual(16 * 1024);
    expect(stats.peakOpenReads).toBe(3);
    expect(stats.bytesRead).toBeLessThan(250 * 1024);
    expect(Math.max(...source.log.map(([, length]) => length))).toBe(1024);
  });

  test('evicts the least recently used block', async () => {
    const { source, cache, reader } = setup();
    await reader.read(0, 80);
    await reader.read(0, 1); // block 0 is recent again, so block 1 is the oldest
    await reader.read(80, 1);
    expect(cache.stats()).toMatchObject({ evictions: 1, cachedBytes: 80 });
    source.log.length = 0;
    await reader.read(0, 1);
    expect(source.log).toEqual([]);
    await reader.read(10, 1);
    expect(source.log).toEqual([[10, 10]]);
  });

  test('reads a block larger than the cache without keeping it', async () => {
    const { cache, reader } = setup(1000, { blockSize: 100, capacity: 50 });
    expect(Array.from(await reader.read(0, 10))).toEqual(expected(0, 10));
    expect(cache.stats().cachedBytes).toBe(0);
  });
});

describe('sharing', () => {
  test('loads a block once for concurrent readers', async () => {
    const { source, cache, reader } = setup();
    const results = await Promise.all([reader.read(0, 15), cache.openReader().read(5, 15), reader.read(0, 20)]);
    expect(results.map((r) => r.length)).toEqual([15, 15, 20]);
    expect(source.log).toHaveLength(2);
    expect(cache.stats()).toMatchObject({ misses: 2, shared: 4, hits: 0, bytesRead: 20, bytesServed: 50 });
    await reader.read(0, 20);
    expect(cache.stats()).toMatchObject({ hits: 2, bytesRead: 20 });
  });

  test('media with equal metadata do not share bytes', async () => {
    const first = setup();
    const second = setup();
    await first.reader.read(0, 10);
    await second.reader.read(0, 10);
    expect(second.source.log).toHaveLength(1);
    first.cache.close();
    expect(Array.from(await second.reader.read(0, 10))).toEqual(expected(0, 10));
  });
});

describe('cancellation', () => {
  test('an aborted read cancels its source reads and frees them', async () => {
    const { source, cache, reader } = setup();
    source.manual = true;
    const controller = new AbortController();
    const read = reader.read(0, 60, controller.signal);
    expect(source.offsets()).toEqual([0, 10, 20, 30]);
    controller.abort();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    await flush();
    expect(source.aborted).toBe(4);
    expect(source.log).toHaveLength(4); // the queued blocks were never asked for
    expect(cache.stats()).toMatchObject({ openReads: 0, cachedBytes: 0 });
  });

  test('a source read continues while another request needs it', async () => {
    const { source, cache, reader } = setup();
    source.manual = true;
    const controller = new AbortController();
    const preview = cache.openReader('background').read(0, 10, controller.signal);
    const playback = reader.read(0, 10);
    controller.abort();
    await expect(preview).rejects.toMatchObject({ name: 'AbortError' });
    expect(source.aborted).toBe(0);
    source.open[0].settle();
    expect(Array.from(await playback)).toEqual(expected(0, 10));
  });

  test('a block can be read again right after it was aborted', async () => {
    const { source, reader } = setup();
    source.manual = true;
    const controller = new AbortController();
    const aborted = reader.read(0, 10, controller.signal).catch(() => {});
    controller.abort();
    const again = reader.read(0, 10);
    await aborted;
    await flush();
    source.open[0].settle();
    expect(Array.from(await again)).toEqual(expected(0, 10));
  });

  test('rejects when the signal is already aborted', async () => {
    const { source, reader } = setup();
    await expect(reader.read(0, 10, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(source.log).toEqual([]);
  });

  test('closing a reader leaves the others alone', async () => {
    const { source, cache, reader } = setup();
    source.manual = true;
    const other = cache.openReader();
    const closed = other.read(0, 10);
    const kept = reader.read(10, 10);
    other.close();
    await expect(closed).rejects.toMatchObject({ name: 'AbortError' });
    await expect(other.read(0, 1)).rejects.toMatchObject({ name: 'InvalidStateError' });
    source.open[0].settle();
    expect(Array.from(await kept)).toEqual(expected(10, 10));
  });

  test('closing the cache aborts everything and closes the source', async () => {
    const { source, cache, reader } = setup();
    await reader.read(500, 10);
    source.manual = true;
    const read = reader.read(0, 60);
    cache.close();
    cache.close();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    await flush();
    expect(source.closed).toBe(true);
    expect(source.log).toHaveLength(5);
    expect(cache.stats()).toMatchObject({ openReads: 0, cachedBytes: 0 });
    await expect(reader.read(0, 1)).rejects.toMatchObject({ name: 'InvalidStateError' });
    expect(() => reader.pin(0, 1)).toThrow('closed');
  });
});

describe('priority', () => {
  test('playback goes ahead of queued background reads', async () => {
    const { source, cache, reader } = setup();
    source.manual = true;
    const preview = cache.openReader('background').read(500, 50);
    expect(source.offsets()).toEqual([500]); // one read of four
    const playback = reader.read(0, 20);
    expect(source.offsets()).toEqual([500, 0, 10]);
    source.manual = false;
    [...source.open].forEach((read) => read.settle());
    expect(await playback).toHaveLength(20);
    expect(await preview).toHaveLength(50);
  });

  test('playback promotes a queued background block that it needs', async () => {
    const { source, cache, reader } = setup();
    source.manual = true;
    void cache.openReader('background').read(500, 50).catch(() => {});
    void reader.read(540, 10).catch(() => {});
    expect(source.offsets()).toEqual([500, 540]);
    cache.close();
  });

  test('background reads displace at most a quarter of the cache', async () => {
    const { source, cache, reader } = setup();
    await reader.read(0, 80);
    await cache.openReader('background').read(500, 200);
    expect(cache.stats().cachedBytes).toBe(80);
    source.log.length = 0;
    await reader.read(20, 60);
    expect(source.log).toEqual([]);
    await cache.openReader('background').read(680, 20); // its own newest blocks stay
    expect(source.log).toEqual([]);
  });

  test('a preview does not make playback data look recent', async () => {
    const { source, cache, reader } = setup();
    await reader.read(0, 80);
    await cache.openReader('background').read(0, 10);
    await reader.read(80, 10);
    source.log.length = 0;
    await reader.read(0, 10);
    expect(source.log).toEqual([[0, 10]]);
  });
});

describe('pins', () => {
  test('keep a range until released', async () => {
    const { source, reader } = setup();
    const release = reader.pin(3, 10); // blocks 0 and 1
    await reader.read(0, 20);
    await reader.read(100, 200);
    source.log.length = 0;
    await reader.read(0, 20);
    expect(source.log).toEqual([]);
    release();
    await reader.read(100, 200);
    source.log.length = 0;
    await reader.read(0, 20);
    expect(source.log).toHaveLength(2);
  });

  test('do not raise the capacity', async () => {
    const { cache, reader } = setup();
    reader.pin(0, 1000);
    expect(Array.from(await reader.read(0, 200))).toEqual(expected(0, 200));
    expect(cache.stats()).toMatchObject({ peakCachedBytes: 80, evictions: 0 });
  });

  test('of a background reader do not hold back playback', async () => {
    const { source, cache, reader } = setup();
    const preview = cache.openReader('background');
    preview.pin(0, 1000);
    await preview.read(0, 20);
    await reader.read(100, 80);
    source.log.length = 0;
    await reader.read(100, 80);
    expect(source.log).toEqual([]);
  });

  test('end when the reader closes', async () => {
    const { source, cache, reader } = setup();
    const other = cache.openReader();
    other.pin(0, 10);
    await other.read(0, 10);
    other.close();
    await reader.read(100, 80);
    source.log.length = 0;
    await reader.read(0, 10);
    expect(source.log).toHaveLength(1);
  });
});
