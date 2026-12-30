// Minimal ambient declaration for webtorrent v2 (no official @types package).
// Only the parts used by magnet-player.ts are declared.
declare module "webtorrent" {
  import type { EventEmitter } from "events";

  interface TorrentFile extends EventEmitter {
    name: string;
    path: string;
    length: number;
    /** Where the file starts in the torrent. */
    offset: number;
    downloaded: number;
    progress: number;
    done: boolean;
    streamURL: string;
    /** Downloads the range first where it is missing. `end` is inclusive. */
    [Symbol.asyncIterator](range?: { start?: number; end?: number }): AsyncIterator<Uint8Array>;
    /** Downloads the whole file. */
    select(priority?: number): void;
    renderTo(elem: HTMLElement): void;
  }

  interface Torrent extends EventEmitter {
    infoHash: string;
    name: string;
    files: TorrentFile[];
    numPeers: number;
    downloadSpeed: number;
    uploadSpeed: number;
    progress: number;
    downloaded: number;
    length: number;
    destroyed: boolean;
    pieceLength: number;
    pieces: unknown[];
    /** Takes back what `select` asked for. */
    deselect(start: number, end: number): void;
    /** @internal Makes a piece count as missing. */
    _markUnverified(piece: number): void;
    destroy(cb?: () => void): void;
  }

  interface WebTorrentOptions {
    peerId?: string | Uint8Array;
    nodeId?: string | Uint8Array;
    maxConns?: number;
    tracker?: boolean | object;
    lsd?: boolean;
    dht?: boolean | object;
    webSeeds?: boolean;
    downloadLimit?: number;
    uploadLimit?: number;
  }

  interface AddTorrentOptions {
    announce?: string[];
    path?: string;
    skipVerify?: boolean;
    /** Downloads nothing until a file is selected or read. */
    deselect?: boolean;
  }

  interface ServerOptions {
    controller: ServiceWorkerRegistration;
  }

  class WebTorrent extends EventEmitter {
    constructor(opts?: WebTorrentOptions);
    torrents: Torrent[];
    destroyed: boolean;
    downloadSpeed: number;
    uploadSpeed: number;
    /** @internal */
    _server?: unknown;
    add(
      torrentId: string | Uint8Array | object,
      opts?: AddTorrentOptions,
      cb?: (torrent: Torrent) => void,
    ): Torrent;
    createServer(options: ServerOptions): unknown;
    destroy(cb?: () => void): void;
  }

  export default WebTorrent;
  export type { Torrent, TorrentFile, WebTorrentOptions, AddTorrentOptions };
}

// The same API, bundled for browsers with no imports left.
declare module "webtorrent/dist/webtorrent.min.js" {
  export { default } from "webtorrent";
}
