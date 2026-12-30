const DONE_KEY = "lightbird-old-downloads-cleared";
/** WebTorrent's folder for a torrent: its name and the start of its hash. */
const TORRENT_FOLDER = / - [0-9a-f]{8}$/;

/**
 * Earlier versions of the site left the data of every torrent in the browser's storage for
 * good. Removes it once. What the player keeps now is on its own list.
 */
export async function clearOldDownloads(): Promise<void> {
  if (!navigator.storage?.getDirectory || localStorage.getItem(DONE_KEY)) return;
  const listed = localStorage.getItem("lightbird-torrent-files") ?? "";
  const root = await navigator.storage.getDirectory();
  // Another tab holds a lock for the torrent that it has open.
  const held = new Set((await navigator.locks?.query())?.held?.map(({ name }) => name));
  const folders: string[] = [];
  for await (const [name, handle] of root as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind !== "directory" || !TORRENT_FOLDER.test(name)) continue;
    if (!listed.includes(JSON.stringify(name)) && !held.has(`lightbird-torrent:${name}`)) folders.push(name);
  }
  for (const folder of folders) await root.removeEntry(folder, { recursive: true });
  localStorage.setItem(DONE_KEY, "true");
}
