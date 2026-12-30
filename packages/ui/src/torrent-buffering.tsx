import { Loader2 } from "lucide-react";
import { formatSpeed } from "./torrent-format";

interface TorrentBufferingProps {
  numPeers: number;
  /** Bytes per second. */
  downloadSpeed: number;
}

/** Over the picture while a torrent video that has already started waits for more data. */
export function TorrentBuffering({ numPeers, downloadSpeed }: TorrentBufferingProps) {
  return (
    <div className="lb-torrent-buffering pointer-events-none absolute inset-0 z-10 flex items-center justify-center motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
      <div className="flex max-w-[90%] items-center gap-3 rounded-full bg-black/60 px-4 py-2.5 text-sm text-white backdrop-blur-md">
        <Loader2 aria-hidden="true" strokeWidth={1.5} className="size-5 shrink-0 motion-safe:animate-spin" />
        <span role="status">Buffering</span>
        <span className="truncate tabular-nums text-white/70">{numPeers === 0 ? "No peers right now" : formatSpeed(downloadSpeed)}</span>
      </div>
    </div>
  );
}
