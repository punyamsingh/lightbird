import { TorrentSource, type TorrentBytes } from "./source/torrent-source";

export interface SaveOptions {
  signal: AbortSignal;
  /** Called with the saved part, from 0 to 1. The first call says that saving has begun. */
  onProgress?: (progress: number) => void;
}

/**
 * `saved`: the complete file is where the viewer wanted it. `downloading`: the browser has
 * the complete video and saves it like any download. `cancelled`: the viewer closed the dialog.
 */
export type SaveResult = "saved" | "downloading" | "cancelled";

export interface SavableFile extends TorrentBytes {
  name: string;
}

/** The part of the file from `start` on that is on disk already, or undefined. */
export type StoredPart = (start: number) => Promise<Blob | undefined>;

type SavePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;

/** Small enough for a slow torrent to show progress. */
const CHUNK = 1024 * 1024;
/** Time for the browser to pick the file up. */
const LINK_LIFETIME_MS = 5 * 60_000;

/**
 * Saves a file of a torrent on the viewer's device, and downloads what is missing first. The
 * viewer chooses the place where the browser can ask for one. Elsewhere the file goes the way
 * of any download.
 */
export async function saveTorrentFile(file: SavableFile, { signal, onProgress }: SaveOptions, storedPart?: StoredPart): Promise<SaveResult> {
  const pick = (window as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  let target: FileSystemWritableFileStream | undefined;
  if (pick) {
    try {
      target = await (await pick.call(window, { suggestedName: file.name })).createWritable();
    } catch (error) {
      if ((error as Error).name === "AbortError") return "cancelled";
      // Not allowed here, in a frame of another site for instance.
    }
  }

  onProgress?.(0);
  const source = new TorrentSource(file);
  // Without a place to write to, the video is put together from what is on disk. The address
  // that it streams from is no use: browsers do not ask the service worker for a download.
  const parts: Blob[] = [];
  let end = 0;
  try {
    for (let offset = 0; offset < source.size;) {
      const bytes = await source.read(offset, CHUNK, signal);
      if (bytes.length === 0) throw new Error("The torrent was stopped.");
      const first = offset;
      offset += bytes.length;
      await target?.write(bytes as Uint8Array<ArrayBuffer>);
      while (!target && end < offset) {
        const part = await storedPart?.(end) ?? new Blob([bytes.subarray(end - first) as Uint8Array<ArrayBuffer>]);
        parts.push(part);
        end += part.size;
      }
      onProgress?.(offset / source.size);
    }
    await target?.close();
  } catch (error) {
    // Leaves no half file behind.
    await target?.abort().catch(() => {});
    throw error;
  }
  if (target) return "saved";
  if (signal.aborted) throw signal.reason;
  download(new Blob(parts, { type: "application/octet-stream" }), file.name);
  return "downloading";
}

function download(blob: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), LINK_LIFETIME_MS);
}
