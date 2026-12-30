"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import {
  isMagnetUri,
  isVideoFile,
  getVideoFiles,
  getWebTorrentClient,
  destroyWebTorrentClient,
  DEFAULT_TRACKERS,
} from "../magnet-player";
import { TorrentPlayer } from "../players/torrent-player";
import { TorrentSource } from "../source/torrent-source";
import type { HashableSource } from "../subtitles/opensubtitles-hash";
import { saveTorrentFile, type SaveOptions, type SaveResult } from "../save-torrent-file";
import { holdTorrent, keepFiles, storedPart } from "../torrent-storage";
import { subtitlesFor } from "../torrent-subtitles";
import type { PlaylistItem, TorrentStatus } from "../types";
import type { VideoPlayer } from "../video-processor";

type Torrent = import("webtorrent").Torrent;
type TorrentFile = import("webtorrent").TorrentFile;

/** The wait for the file list ends when nobody has been connected for this long. */
const NO_PEERS_TIMEOUT_MS = 60_000;
/** Pieces arrive many times a second. The numbers are for reading. */
const STATUS_INTERVAL_MS = 500;

const INITIAL_STATUS: TorrentStatus = {
  status: "idle",
  torrentName: "",
  numPeers: 0,
  downloadSpeed: 0,
  uploadSpeed: 0,
  progress: 0,
  error: null,
};

/** The name in the link itself, which is there before anyone has answered. */
const nameInLink = (uri: string) => new URLSearchParams(uri.trim().slice(uri.trim().indexOf("?"))).get("dn") ?? "";

const cancelledError = () => new DOMException("The torrent was stopped.", "AbortError");

export interface UseMagnetReturn {
  torrentStatus: TorrentStatus;
  /**
   * Resolves with the playlist items (one per video file in the torrent).
   * Throws an Error with a user-facing message on failure, and an AbortError when the
   * torrent is stopped or replaced before it has started.
   */
  addMagnet: (uri: string) => Promise<PlaylistItem[]>;
  /** Destroys the active torrent. */
  destroyMagnet: () => void;
  /**
   * The player for the item with this URL, or `null` when it is not a file of the active
   * torrent. From then on this is the file that is downloaded, and the one that `progress`
   * describes.
   */
  createPlayer: (url: string) => VideoPlayer | null;
  /** The bytes of the item with this URL, for a subtitle search by file. */
  getSource: (url: string) => HashableSource | undefined;
  /**
   * Saves the item with this URL on the viewer's device. Resolves to `saved` when the file is
   * at the place that the viewer chose, to `downloading` where the browser cannot ask and
   * takes the complete video over as a download, and to `cancelled` when the viewer closes
   * the dialog.
   */
  saveFile: (url: string, options: SaveOptions) => Promise<SaveResult>;
}

export function useMagnet(): UseMagnetReturn {
  const [torrentStatus, setTorrentStatus] = useState<TorrentStatus>(INITIAL_STATUS);

  const activeTorrentRef = useRef<Torrent | null>(null);
  /** The video that is downloaded. */
  const activeFileRef = useRef<TorrentFile | null>(null);
  const savingRef = useRef(new Set<TorrentFile>());
  const releaseRef = useRef<(() => Promise<void>) | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval>>();
  /** Ends the wait for a torrent that has not started yet. */
  const cancelRef = useRef<(() => void) | null>(null);
  /** Settles once the storage of the last torrent is closed. */
  const closingRef = useRef<Promise<void> | null>(null);

  const stopTorrent = useCallback(() => {
    const torrent = activeTorrentRef.current;
    const release = releaseRef.current;
    activeTorrentRef.current = activeFileRef.current = releaseRef.current = null;
    clearInterval(timerRef.current);
    cancelRef.current?.();
    if (!torrent || torrent.destroyed) return void release?.();
    const closing = new Promise<void>((resolve) => torrent.destroy(resolve))
      .then(release)
      .catch(() => {})
      .then(() => {
        if (closingRef.current === closing) closingRef.current = null;
      });
    closingRef.current = closing;
  }, []);

  // Destroy the client on unmount
  useEffect(() => {
    return () => {
      stopTorrent();
      destroyWebTorrentClient();
    };
  }, [stopTorrent]);

  const destroyMagnet = useCallback(() => {
    stopTorrent();
    setTorrentStatus(INITIAL_STATUS);
  }, [stopTorrent]);

  const updateStatus = useCallback(() => {
    const torrent = activeTorrentRef.current;
    if (!torrent) return;
    const now = {
      numPeers: torrent.numPeers ?? 0,
      downloadSpeed: torrent.downloadSpeed ?? 0,
      uploadSpeed: torrent.uploadSpeed ?? 0,
      progress: activeFileRef.current?.progress ?? 0,
    };
    setTorrentStatus((s) =>
      (Object.keys(now) as Array<keyof typeof now>).some((key) => s[key] !== now[key]) ? { ...s, ...now } : s);
  }, []);

  const findFile = useCallback((url: string) => {
    const torrent = activeTorrentRef.current;
    return torrent && !torrent.destroyed ? torrent.files.find((file) => file.streamURL === url) : undefined;
  }, []);

  /** Nothing removes the data of the video that is open or of one that is being saved. */
  const keepFilesInUse = useCallback(() => {
    const torrent = activeTorrentRef.current!;
    const files = new Set(savingRef.current);
    if (activeFileRef.current) files.add(activeFileRef.current);
    void keepFiles(torrent, [...files].filter((file) => torrent.files.includes(file))).catch(() => {});
  }, []);

  const createPlayer = useCallback((url: string): VideoPlayer | null => {
    const file = findFile(url);
    if (!file) return null;
    const torrent = activeTorrentRef.current!;
    const { files } = torrent;
    if (activeFileRef.current !== file) {
      activeFileRef.current = file;
      torrent.deselect(0, torrent.pieces.length - 1);
      file.select();
      updateStatus();
    }
    keepFilesInUse();
    return new TorrentPlayer(url, file, subtitlesFor(file, files, files.filter(({ name }) => isVideoFile(name))));
  }, [findFile, keepFilesInUse, updateStatus]);

  const getSource = useCallback((url: string): HashableSource | undefined => {
    const file = findFile(url);
    return file && new TorrentSource(file);
  }, [findFile]);

  const saveFile = useCallback(async (url: string, options: SaveOptions): Promise<SaveResult> => {
    const file = findFile(url);
    if (!file) throw new Error("The torrent was stopped.");
    const torrent = activeTorrentRef.current!;
    savingRef.current.add(file);
    keepFilesInUse();
    try {
      return await saveTorrentFile(file, options, (start) => storedPart(torrent, file, start));
    } finally {
      savingRef.current.delete(file);
    }
  }, [findFile, keepFilesInUse]);

  const addMagnet = useCallback(async (uri: string): Promise<PlaylistItem[]> => {
    if (!isMagnetUri(uri)) {
      throw new Error("Not a valid magnet link");
    }

    // Tear down any previous torrent first so rapid successive calls don't
    // leave orphaned torrents downloading in the background.
    stopTorrent();

    setTorrentStatus({
      ...INITIAL_STATUS,
      status: "loading-metadata",
      torrentName: nameInLink(uri),
      error: null,
    });

    // The same link can be added again, and would find its storage half closed.
    let cancelled = false;
    cancelRef.current = () => { cancelled = true; };
    const checkCancelled = () => {
      if (cancelled) throw cancelledError();
    };
    if (closingRef.current) await closingRef.current;
    checkCancelled();

    let client: Awaited<ReturnType<typeof getWebTorrentClient>>;
    try {
      client = await getWebTorrentClient();
    } catch {
      checkCancelled();
      const msg = "Could not initialise torrent client";
      setTorrentStatus((s) => ({ ...s, status: "error", error: msg }));
      throw new Error(msg);
    }
    checkCancelled();

    return new Promise<PlaylistItem[]>((resolve, reject) => {
      let settled = false;
      let torrent: Torrent | undefined;

      // Guard: ensures only the first resolution/rejection path runs
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cancelRef.current = null;
        fn();
      };
      cancelRef.current = () => {
        settle(() => {
          clearTimeout(timeout);
          reject(cancelledError());
        });
      };

      const giveUp = () => {
        // Someone is connected, so the list can still arrive.
        if (torrent?.numPeers) {
          timeout = setTimeout(giveUp, NO_PEERS_TIMEOUT_MS);
          return;
        }
        settle(() => {
          stopTorrent();
          const msg = "Could not connect to peers. Check the link and try again.";
          setTorrentStatus((s) => ({ ...s, status: "error", error: msg }));
          reject(new Error(msg));
        });
      };
      let timeout = setTimeout(giveUp, NO_PEERS_TIMEOUT_MS);

      try {
        torrent = client.add(uri.trim(), { announce: DEFAULT_TRACKERS, deselect: true });
        activeTorrentRef.current = torrent;
        timerRef.current = setInterval(updateStatus, STATUS_INTERVAL_MS);
      } catch (err) {
        settle(() => {
          clearTimeout(timeout);
          const msg = "Failed to add torrent";
          setTorrentStatus((s) => ({ ...s, status: "error", error: msg }));
          reject(new Error(msg));
        });
        return;
      }

      torrent.on("error", (err: Error) => {
        // Also breaks off a torrent that is playing. One that was replaced has nothing to say.
        if (activeTorrentRef.current !== torrent) return;
        const msg = err?.message ?? "Torrent error";
        const wait = cancelRef.current;
        cancelRef.current = null;
        stopTorrent();
        setTorrentStatus((s) => ({ ...s, numPeers: 0, downloadSpeed: 0, uploadSpeed: 0, status: "error", error: msg }));
        if (!wait) return;
        settle(() => {
          clearTimeout(timeout);
          reject(new Error(msg));
        });
      });

      torrent.on("ready", () => {
        if (settled) return;
        clearTimeout(timeout);
        releaseRef.current = holdTorrent(torrent);

        const videoFiles = getVideoFiles(torrent);
        // Only files with a service-worker-backed stream URL can actually
        // play; an empty URL would fail silently in the <video> element.
        const streamable = videoFiles.filter(
          (file) => Boolean((file as { streamURL?: string }).streamURL),
        );

        if (streamable.length === 0) {
          settle(() => {
            stopTorrent();
            const msg = videoFiles.length === 0
              ? "No video files found in this torrent"
              : "Video files in this torrent could not be made streamable";
            setTorrentStatus((s) => ({ ...s, status: "error", error: msg }));
            reject(new Error(msg));
          });
          return;
        }

        settle(() => {
          setTorrentStatus((s) => ({
            ...s,
            status: "ready",
            torrentName: torrent.name || s.torrentName,
          }));

          // Build playlist items using the SW-backed stream URL for each file
          // (guaranteed present — `streamable` was filtered on it above).
          const items: PlaylistItem[] = streamable.map((file) => ({
            id: crypto.randomUUID(),
            name: file.name,
            url: (file as { streamURL?: string }).streamURL!,
            type: "stream" as const,
            source: "torrent" as const,
            duration: undefined,
          }));

          resolve(items);
        });

        updateStatus();
      });
    });
  }, [stopTorrent, updateStatus]);

  return { torrentStatus, addMagnet, destroyMagnet, createPlayer, getSource, saveFile };
}
