import { TorrentSource } from '../../src/source/torrent-source';

const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

/** Yields 100 bytes at a time, like WebTorrent does piece by piece. */
function torrentFile({ until = Infinity }: { until?: number } = {}) {
  const state = { ranges: [] as object[], returned: 0 };
  const file = {
    length: bytes.length,
    [Symbol.asyncIterator]: ({ start, end }: { start: number; end: number }) => {
      state.ranges.push({ start, end });
      let at = start;
      return {
        next: (): Promise<IteratorResult<Uint8Array>> => {
          if (at > end) return Promise.resolve({ done: true, value: undefined });
          if (at >= until) return new Promise(() => {}); // Not downloaded yet.
          const value = bytes.slice(at, Math.min(at + 100, end + 1));
          at += 100;
          return Promise.resolve({ done: false, value });
        },
        return: async () => { state.returned++; return { done: true as const, value: undefined }; },
      };
    },
  };
  return { file, state };
}

test('reads a range across pieces', async () => {
  const { file, state } = torrentFile();
  const source = new TorrentSource(file);
  expect(source.size).toBe(1000);
  expect(Array.from(await source.read(150, 300))).toEqual(Array.from(bytes.slice(150, 450)));
  expect(state).toEqual({ ranges: [{ start: 150, end: 449 }], returned: 1 });
});

test('returns fewer bytes at the end and none after it', async () => {
  const { file } = torrentFile();
  expect(await new TorrentSource(file).read(950, 100)).toHaveLength(50);
  expect(await new TorrentSource(file).read(1000, 100)).toHaveLength(0);
});

test('reads the first byte alone, for which WebTorrent has no range', async () => {
  const { file, state } = torrentFile();
  expect(Array.from(await new TorrentSource(file).read(0, 1))).toEqual([bytes[0]]);
  expect(state.ranges).toEqual([{ start: 0, end: 1 }]);
});

test('stops waiting for pieces when aborted', async () => {
  const { file, state } = torrentFile({ until: 0 });
  const controller = new AbortController();
  const read = new TorrentSource(file).read(0, 100, controller.signal);
  controller.abort();
  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  expect(state.returned).toBe(1);
});

test('close stops open reads and refuses new ones', async () => {
  const source = new TorrentSource(torrentFile({ until: 0 }).file);
  const read = source.read(0, 100);
  source.close();
  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  await expect(source.read(0, 1)).rejects.toMatchObject({ name: 'InvalidStateError' });
});

test('gives slices like a Blob', async () => {
  const slice = await new TorrentSource(torrentFile().file).slice(10, 20).arrayBuffer();
  expect(Array.from(new Uint8Array(slice))).toEqual(Array.from(bytes.slice(10, 20)));
});
