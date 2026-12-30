import { KEPT_FILES, holdTorrent, keepFiles, storedPart } from '../src/torrent-storage';

/** The browser's private file system, with the size of each file. */
class FakeDirectory {
  entries = new Map<string, FakeDirectory | { size: number }>();

  async getDirectoryHandle(name: string) {
    const entry = this.entries.get(name);
    if (!(entry instanceof FakeDirectory)) throw new DOMException('', 'NotFoundError');
    return entry;
  }
  async getFileHandle(name: string) {
    const file = this.entries.get(name) as { size: number } | undefined;
    if (!file) throw new DOMException('', 'NotFoundError');
    return {
      createWritable: async () => ({ close: async () => { file.size = 0; } }),
      getFile: async () => ({ size: file.size, slice: (start: number, end: number) => ({ name, start, end }) }),
    };
  }
  async removeEntry(name: string) {
    if (!this.entries.delete(name)) throw new DOMException('', 'NotFoundError');
  }
}

let root: FakeDirectory;
let held: string[];
let space: { quota: number; usage: number };

const hash = (n: number) => String(n).padStart(2, '0').repeat(20);

/** A downloaded torrent with videos of three pieces each. The videos share the pieces at their borders. */
function torrent(name: string, n: number, videos = 1) {
  const files = Array.from({ length: videos }, (_, i) => ({ path: `${name}/${i}.mkv`, offset: i * 250, length: 250, downloaded: 250, done: true }));
  const folder = new FakeDirectory();
  for (let piece = 0; piece * 100 < videos * 250; piece++) folder.entries.set(String(piece), { size: 100 });
  root.entries.set(`${name} - ${hash(n).slice(0, 8)}`, folder);
  return { name, infoHash: hash(n), pieceLength: 100, files: files as never[], _markUnverified: jest.fn(), folder, videos: files };
}

const folders = () => [...root.entries.keys()].map((name) => name.split(' - ')[0]);
const pieces = (folder: FakeDirectory) => [...folder.entries].filter(([, file]) => (file as { size: number }).size > 0).map(([name]) => name);
/** Opens a video and closes its torrent again. */
async function watch(opened: ReturnType<typeof torrent>, video = 0) {
  const release = holdTorrent(opened);
  await keepFiles(opened, [opened.videos[video]]);
  await release();
}

beforeEach(() => {
  localStorage.clear();
  root = new FakeDirectory();
  held = [];
  space = { quota: 1e9, usage: 0 };
  Object.assign(globalThis, { FileSystemFileHandle: class { createWritable() {} } });
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => root, estimate: async () => space } });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      query: async () => ({ held: held.map((name) => ({ name })) }),
      request: async (name: string, a: unknown, b?: () => Promise<unknown>) => {
        held.push(name);
        try {
          return await (b ?? a as () => Promise<unknown>)();
        } finally {
          held.splice(held.indexOf(name), 1);
        }
      },
    },
  });
});
afterEach(() => {
  delete (navigator as { storage?: unknown }).storage;
  delete (navigator as { locks?: unknown }).locks;
  delete (globalThis as { FileSystemFileHandle?: unknown }).FileSystemFileHandle;
});

it('keeps ten videos, and removes the first one for the eleventh', async () => {
  for (let i = 1; i <= KEPT_FILES; i++) await watch(torrent(`Film ${i}`, i));
  expect(folders()).toHaveLength(10);
  await watch(torrent('Film 11', 11));
  expect(folders()).toHaveLength(10);
  expect(folders()).not.toContain('Film 1');
  await watch(torrent('Film 12', 12));
  expect(folders()).not.toContain('Film 2');
});

it('counts a video that is opened again as the newest', async () => {
  const first = torrent('Film 1', 1);
  await watch(first);
  for (let i = 2; i <= KEPT_FILES; i++) await watch(torrent(`Film ${i}`, i));
  await watch(first);
  await watch(torrent('Film 11', 11));
  expect(folders()).toContain('Film 1');
  expect(folders()).not.toContain('Film 2');
});

it('counts the videos of one torrent one by one, and spares pieces that they share', async () => {
  const show = torrent('Show', 1, 11);
  const release = holdTorrent(show);
  for (let i = 0; i < 11; i++) await keepFiles(show, [show.videos[i]]);
  // Piece 2 also holds the start of the second video.
  expect(pieces(show.folder)).not.toContain('0');
  expect(pieces(show.folder)).not.toContain('1');
  expect(pieces(show.folder)).toContain('2');
  // The torrent is open and has to know that they are missing.
  expect(show._markUnverified.mock.calls.flat().sort()).toEqual([0, 1]);
  expect(show.videos.map(({ done }) => done)).toEqual([false, ...Array(10).fill(true)]);
  await release();
  expect(folders()).toEqual(['Show']);
});

it('removes older videos early when the new one needs their space', async () => {
  await watch(torrent('Film 1', 1));
  await watch(torrent('Film 2', 2));
  space = { quota: 1000, usage: 900 };
  const big = torrent('Film 3', 3);
  big.videos[0].downloaded = 0;
  await watch(big);
  expect(folders()).toEqual(['Film 3']);
});

it('keeps the open video while another one of its torrent is saved', async () => {
  const show = torrent('Show', 1, 2);
  show.videos[1].downloaded = 0;
  const release = holdTorrent(show);
  await keepFiles(show, [show.videos[0]]);
  space = { quota: 1000, usage: 900 };
  await keepFiles(show, [show.videos[1], show.videos[0]]);
  expect(show._markUnverified).not.toHaveBeenCalled();
  expect(pieces(show.folder)).toHaveLength(5);
  await release();
});

it('leaves a torrent alone that another tab has open', async () => {
  const other = torrent('Film 1', 1);
  await watch(other);
  const release = holdTorrent(other);
  for (let i = 2; i <= 11; i++) await watch(torrent(`Film ${i}`, i));
  expect(folders()).toContain('Film 1');
  expect(folders()).not.toContain('Film 2');
  await release();
});

it('removes the data of a torrent from which nothing was played', async () => {
  const release = holdTorrent(torrent('Film', 1));
  await release();
  expect(folders()).toEqual([]);
});

it('does nothing where the data is kept in memory', async () => {
  delete (navigator as { storage?: unknown }).storage;
  await watch(torrent('Film', 1));
  expect(localStorage.length).toBe(0);
});

it('survives a damaged list and data that is already gone', async () => {
  localStorage.setItem('lightbird-torrent-files', '{');
  for (let i = 1; i <= KEPT_FILES; i++) await watch(torrent(`Film ${i}`, i));
  root.entries.clear();
  await expect(watch(torrent('Film 11', 11))).resolves.toBeUndefined();
  expect(JSON.parse(localStorage.getItem('lightbird-torrent-files')!)).toHaveLength(10);
});

it('finds the pieces of a video on disk, but not one that is incomplete', async () => {
  const show = torrent('Show', 1, 2);
  // The second video starts in the middle of piece 2, and piece 4 is the last one.
  const second = show.videos[1];
  expect(await storedPart(show, second, 0)).toEqual({ name: '2', start: 50, end: 100 });
  expect(await storedPart(show, second, 50)).toEqual({ name: '3', start: 0, end: 100 });
  expect(await storedPart(show, show.videos[0], 200)).toEqual({ name: '2', start: 0, end: 50 });
  show.folder.entries.set('3', { size: 40 });
  expect(await storedPart(show, second, 50)).toBeUndefined();
  show.folder.entries.delete('3');
  expect(await storedPart(show, second, 50)).toBeUndefined();
});
