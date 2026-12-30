import { ArrowDown, Check, Users } from "lucide-react";
import { formatSpeed, toPercent } from "./torrent-format";
import { cn } from "./utils/cn";

export interface TorrentStatsProps {
  numPeers: number;
  /** Bytes per second. */
  downloadSpeed: number;
  /** Downloaded part of the whole file, from 0 to 1. */
  progress: number;
  /** Places the pill. It has no position of its own. */
  className?: string;
}

/** Small pill for the playing video. The top bar of a phone hides it. */
export function TorrentStats({ numPeers, downloadSpeed, progress, className }: TorrentStatsProps) {
  return (
    <div
      className={cn(
        "lb-torrent-stats pointer-events-none inline-flex h-7 shrink-0 select-none items-center gap-3 whitespace-nowrap rounded-full bg-black/60 px-3 text-xs tabular-nums text-white/90 backdrop-blur-md [&_svg]:size-3.5 [&_svg]:shrink-0",
        className
      )}
    >
      {progress >= 1 ? (
        <span className="inline-flex items-center gap-1.5">
          <Check aria-hidden="true" strokeWidth={1.5} />
          Downloaded
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1.5">
            <Users aria-hidden="true" strokeWidth={1.5} />
            {numPeers}
            <span className="sr-only"> {numPeers === 1 ? "peer" : "peers"}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ArrowDown aria-hidden="true" strokeWidth={1.5} />
            {formatSpeed(downloadSpeed)}
          </span>
          <span>
            {toPercent(progress)}%<span className="sr-only"> downloaded</span>
          </span>
        </>
      )}
    </div>
  );
}
