import { TorrentSource, type TorrentBytes } from "./source/torrent-source";

export interface SaveOptions {
  signal: AbortSignal;
  /** Called with the saved part, from 0 to 1. */
  onProgress?: (progress: number) => void;
}

export interface SavableFile extends TorrentBytes {
  name: string;
  done: boolean;
  streamURL: string;
}

type SavePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;

const CHUNK = 4 * 1024 * 1024;

/**
 * Saves a file of a torrent on the viewer's device, and downloads what is missing first. The
 * viewer chooses the place where the browser can ask for one. Elsewhere the file goes the way
 * of any download. Returns false when the viewer closes the dialog.
 */
export async function saveTorrentFile(file: SavableFile, { signal, onProgress }: SaveOptions): Promise<boolean> {
  const pick = (window as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  let target: FileSystemWritableFileStream | undefined;
  if (pick) {
    try {
      target = await (await pick.call(window, { suggestedName: file.name })).createWritable();
    } catch (error) {
      if ((error as Error).name === "AbortError") return false;
      // Not allowed here, in a frame of another site for instance.
    }
  }

  const source = new TorrentSource(file);
  try {
    if (target || !file.done) {
      for (let offset = 0; offset < source.size;) {
        const bytes = await source.read(offset, CHUNK, signal);
        if (bytes.length === 0) throw new Error("The torrent was stopped.");
        await target?.write(bytes as Uint8Array<ArrayBuffer>);
        offset += bytes.length;
        onProgress?.(offset / source.size);
      }
    }
    await target?.close();
  } catch (error) {
    // Leaves no half file behind.
    await target?.abort().catch(() => {});
    throw error;
  }
  if (!target) {
    const link = document.createElement("a");
    link.href = file.streamURL;
    link.download = file.name;
    link.click();
  }
  return true;
}
