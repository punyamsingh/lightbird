import type { Torrent, TorrentFile } from "webtorrent";

/** Videos whose downloaded data stays in the browser. Opening one more removes the oldest. */
export const KEPT_FILES = 10;

const STORAGE_KEY = "lightbird-torrent-files";
const LIST_LOCK = "lightbird-torrent-files";
const TORRENT_LOCK = "lightbird-torrent:";
/** Pieces emptied at the same time. */
const PARALLEL = 8;

/** One video in WebTorrent's store, which has a folder for each torrent with a file for each piece. */
interface KeptFile {
  folder: string;
  path: string;
  first: number;
  last: number;
}

type StoredTorrent = Pick<Torrent, "name" | "infoHash" | "pieceLength" | "files" | "_markUnverified">;
type StoredFile = Pick<TorrentFile, "path" | "length" | "offset" | "downloaded">;

/** The folder that WebTorrent uses. */
const folderOf = (torrent: Pick<Torrent, "name" | "infoHash">) => `${torrent.name} - ${torrent.infoHash.slice(0, 8)}`;

/** Without these WebTorrent keeps the data in memory, which goes with the torrent. */
const isOnDisk = () =>
  "getDirectory" in (globalThis.navigator?.storage ?? {}) && "createWritable" in (globalThis.FileSystemFileHandle?.prototype ?? {});

function readList(): KeptFile[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeList(list: KeptFile[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Not kept between visits.
  }
}

/** One change of the list at a time, over all tabs. */
async function withList<T>(change: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(LIST_LOCK, change) as Promise<T> : change();
}

/** How many tabs have each torrent open. */
async function openTorrents(): Promise<Map<string, number>> {
  const open = new Map<string, number>();
  for (const { name } of (await navigator.locks?.query())?.held ?? []) {
    if (!name?.startsWith(TORRENT_LOCK)) continue;
    const folder = name.slice(TORRENT_LOCK.length);
    open.set(folder, (open.get(folder) ?? 0) + 1);
  }
  return open;
}

async function freeSpace(): Promise<number> {
  const { quota, usage } = await navigator.storage.estimate?.().catch(() => undefined) ?? {};
  return quota === undefined || usage === undefined ? Infinity : quota - usage;
}

/** Deletes the data of one video, except for pieces that it shares with a video that stays. */
async function removeData(root: FileSystemDirectoryHandle, file: KeptFile, kept: KeptFile[], open?: StoredTorrent): Promise<void> {
  const neighbours = kept.filter(({ folder }) => folder === file.folder);
  if (!open && neighbours.length === 0) {
    await root.removeEntry(file.folder, { recursive: true });
    return;
  }
  const pieces: number[] = [];
  for (let piece = file.first; piece <= file.last; piece++) {
    if (!neighbours.some(({ first, last }) => piece >= first && piece <= last)) pieces.push(piece);
  }
  const folder = await root.getDirectoryHandle(file.folder);
  const video = open?.files.find(({ path }) => path === file.path);
  if (video) video.done = false;
  const empty = async () => {
    for (let piece; (piece = pieces.pop()) !== undefined;) {
      // An open torrent holds on to its files, so they are emptied and not deleted.
      open?._markUnverified(piece);
      try {
        await (await (await folder.getFileHandle(String(piece))).createWritable()).close();
      } catch {
        // Never downloaded.
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, empty));
}

/**
 * Marks the videos in use as the newest ones, and removes the oldest ones that are over the
 * limit or whose space they need. `torrent` is the one that is open in this tab.
 */
export async function keepFiles(torrent: StoredTorrent, files: StoredFile[]): Promise<void> {
  if (!isOnDisk()) return;
  const own = folderOf(torrent);
  const { pieceLength } = torrent;
  const inUse = files.map(({ path, offset, length }): KeptFile => ({
    folder: own,
    path,
    first: Math.floor(offset / pieceLength),
    last: Math.floor((offset + Math.max(length, 1) - 1) / pieceLength),
  }));
  const missing = files.reduce((sum, { length, downloaded }) => sum + length - downloaded, 0);
  await withList(async () => {
    const older = readList().filter(({ folder, path }) => folder !== own || !inUse.some((file) => file.path === path));
    let list = [...older, ...inUse];
    writeList(list);
    const open = await openTorrents();
    const root = await navigator.storage.getDirectory();
    for (const oldest of older) {
      if (list.length <= KEPT_FILES && await freeSpace() >= missing) break;
      const isOwn = oldest.folder === own;
      // Another tab plays from this torrent.
      if ((open.get(oldest.folder) ?? 0) > (isOwn ? 1 : 0)) continue;
      list = list.filter((other) => other !== oldest);
      writeList(list);
      // The data can be gone already: the viewer can clear it in the browser.
      await removeData(root, oldest, list, isOwn ? torrent : undefined).catch(() => {});
    }
  });
}

/** The downloaded data of a video from `start` to the end of its piece, as a reference to the file on disk. */
export async function storedPart(torrent: StoredTorrent, file: StoredFile, start: number): Promise<Blob | undefined> {
  if (!isOnDisk()) return undefined;
  const { pieceLength } = torrent;
  const piece = Math.floor((file.offset + start) / pieceLength);
  const pieceStart = piece * pieceLength;
  const end = Math.min(pieceLength, file.offset + file.length - pieceStart);
  try {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle(folderOf(torrent));
    const data = await (await folder.getFileHandle(String(piece))).getFile();
    // Smaller while it is still being written.
    return data.size < end ? undefined : data.slice(file.offset + start - pieceStart, end);
  } catch {
    return undefined;
  }
}

/** Tells other tabs that this torrent is open. Returns the function to call once it is closed. */
export function holdTorrent(torrent: Pick<Torrent, "name" | "infoHash">): () => Promise<void> {
  const folder = folderOf(torrent);
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const held = navigator.locks?.request(TORRENT_LOCK + folder, { mode: "shared" }, () => released);
  return async () => {
    release();
    await held;
    if (!isOnDisk()) return;
    // Of a torrent from which nothing was played there is nothing to keep.
    await withList(async () => {
      if (readList().some((file) => file.folder === folder) || (await openTorrents()).has(folder)) return;
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(folder, { recursive: true }).catch(() => {});
    });
  };
}
