import { ArrowDown, Users } from "lucide-react";
import { Button } from "./primitives/button";
import { formatSpeed, splitTorrentTitle } from "./torrent-format";
import { cn } from "./utils/cn";

export type TorrentLoadingStage = "connecting" | "metadata" | "buffering";

export interface TorrentLoadingProps {
  /** Name of the film or of the torrent. A release name is split into title and details. */
  title: string;
  stage: TorrentLoadingStage;
  numPeers: number;
  /** Bytes per second. */
  downloadSpeed: number;
  /** Takes the place of the stage text. Peers can still turn up, so it reads as a notice. */
  problem?: { title: string; description: string };
  /** The problem is final. Nothing moves any more, and the button says Close. */
  failed?: boolean;
  onCancel: () => void;
}

const STAGE_TEXT: Record<TorrentLoadingStage, string> = {
  connecting: "Finding people who share this video",
  metadata: "Getting the file list",
  buffering: "Buffering the start of the video",
};

/** The light behind the title comes up from stage to stage. */
const STAGE_LIGHT: Record<TorrentLoadingStage, number> = { connecting: 0.5, metadata: 0.7, buffering: 0.9 };

/** Covers the video surface from a pasted magnet link until the video can play. */
export function TorrentLoading({ title, stage, numPeers, downloadSpeed, problem, failed = false, onCancel }: TorrentLoadingProps) {
  const name = splitTorrentTitle(title);

  return (
    // The surface measures only its width, so this layer is a container of its
    // own. In a low or narrow player the less important lines leave first. A very
    // low one keeps the words at the top left, Cancel below them and the line at its edge.
    <div
      role="group"
      aria-label={`${failed ? "Could not load" : "Loading"} ${name.title || "video"}`}
      className="lb-torrent-loading absolute inset-0 z-10 overflow-hidden bg-black text-white [container:lb-torrent/size] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 transition-opacity duration-1000"
        style={{ opacity: problem ? 0.3 : STAGE_LIGHT[stage] }}
      >
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_65%_at_50%_45%,hsl(var(--accent)/0.3),hsl(var(--accent)/0.1)_50%,transparent)] motion-safe:animate-pulse motion-safe:[animation-duration:6s]" />
      </div>

      <div className="relative flex h-full flex-col items-center px-[max(0.5rem,5cqw)] pb-[max(1rem,env(safe-area-inset-bottom))] pt-14 text-center [@container_lb-torrent_(min-height:30rem)]:pb-14 [@container_lb-torrent_(max-height:9.9rem)]:px-2 [@container_lb-torrent_(max-height:9.9rem)]:pb-2 [@container_lb-torrent_(max-height:9.9rem)]:pt-2 [@container_lb-torrent_(max-height:9.9rem)]:text-left">
        <div className="my-auto flex min-h-0 w-full flex-col items-center [@container_lb-torrent_(max-height:9.9rem)]:my-0 [@container_lb-torrent_(max-height:9.9rem)]:flex-1 [@container_lb-torrent_(max-height:9.9rem)]:items-start [@container_lb-torrent_(max-height:9.9rem)]:justify-between">
          <div className="flex min-h-0 w-full flex-col items-center overflow-y-auto [scrollbar-width:none] [@container_lb-torrent_(max-height:9.9rem)]:overflow-visible">
            {name.title && (
              <div className="w-full max-w-[max(20rem,64cqw)] shrink-0 [@container_lb-torrent_(max-height:11.9rem)]:hidden [@container_lb-torrent_(max-width:12.4rem)_and_(max-height:17rem)]:hidden">
                <p
                  title={title}
                  className={cn(
                    "line-clamp-3 px-[0.1em] text-balance font-semibold leading-[1.12] tracking-tight [overflow-wrap:anywhere] [@container_lb-torrent_(min-height:17rem)_and_(max-height:24.9rem)]:line-clamp-2 [@container_lb-torrent_(max-height:16.9rem)]:line-clamp-1",
                    name.title.length > 48
                      ? "text-[length:clamp(1rem,0.8rem+2.6cqmin,4rem)]"
                      : "text-[length:clamp(1.125rem,0.8rem+4.6cqmin,6.5rem)]"
                  )}
                >
                  {name.title}
                </p>
                {name.details && (
                  <p className="mt-[clamp(0.5rem,1.6cqh,1.5rem)] truncate font-mono text-[length:clamp(0.6875rem,0.6rem+0.25cqmin,1.125rem)] uppercase tracking-[0.14em] text-white/60 [@container_lb-torrent_(max-height:17rem)]:hidden [@container_lb-torrent_(max-width:15rem)]:hidden">
                    {name.details}
                  </p>
                )}
              </div>
            )}

            {/* The height fits a notice too, so the title stays where it is when one comes or goes. */}
            <div className="mt-[clamp(0.75rem,4cqh,4rem)] flex w-full max-w-[max(22rem,30cqw)] shrink-0 flex-col items-center text-[length:clamp(0.875rem,0.75rem+0.55cqmin,1.5rem)] leading-normal [@container_lb-torrent_(min-height:19rem)]:min-h-[6.7em] [@container_lb-torrent_(min-height:25rem)]:min-h-[8em] [@container_lb-torrent_(max-height:11.9rem)]:mt-0 [@container_lb-torrent_(max-width:12.4rem)_and_(max-height:17rem)]:mt-0 [@container_lb-torrent_(max-height:9.9rem)]:items-start [@container_lb-torrent_(max-width:15rem)]:text-xs">
              <p className="text-balance text-white/90 [@container_lb-torrent_(max-height:9.9rem)]:line-clamp-2 [@container_lb-torrent_(max-height:9.9rem)]:pr-16 [@container_lb-torrent_(max-height:9.9rem)]:text-xs [@container_lb-torrent_(max-height:6.4rem)]:sr-only">
                {/* Only these words are a live region. The numbers below change all the time. */}
                <span role="status">
                  <span key={problem ? problem.title : stage} className={cn("inline-block motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700", problem && "font-medium text-white")}>
                    {problem ? problem.title : STAGE_TEXT[stage]}
                  </span>
                </span>
              </p>

              {problem && (
                <p className="mt-[0.4em] line-clamp-3 text-balance text-[0.875em] text-white/70 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700 [@container_lb-torrent_(max-height:15rem)]:hidden">
                  {problem.description}
                </p>
              )}

              {!failed && (
                <>
                  <LoadingLine />
                  <div
                    className={cn(
                      "mt-[1.1em] flex shrink-0 items-center justify-center gap-[1.25em] text-[0.8125em] tabular-nums text-white/65 [@container_lb-torrent_(max-height:15rem)]:hidden",
                      problem && "[@container_lb-torrent_(max-height:24.9rem)]:hidden"
                    )}
                  >
                    <span className="inline-flex items-center gap-[0.45em] whitespace-nowrap">
                      <Users aria-hidden="true" strokeWidth={1.5} className="size-[1.15em]" />
                      {numPeers} {numPeers === 1 ? "peer" : "peers"}
                    </span>
                    <span className="inline-flex items-center gap-[0.45em] whitespace-nowrap [@container_lb-torrent_(max-width:11rem)]:hidden">
                      <ArrowDown aria-hidden="true" strokeWidth={1.5} className="size-[1.15em]" />
                      {formatSpeed(downloadSpeed)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          <Button
            variant="ghost"
            onClick={onCancel}
            className="mt-[clamp(0.75rem,3cqh,2.5rem)] h-auto min-h-[max(44px,2.75rem)] min-w-[44px] shrink-0 rounded-full bg-white/10 px-[1.6em] text-[length:clamp(0.875rem,0.75rem+0.45cqmin,1.375rem)] font-normal text-white backdrop-blur-md transition-colors duration-300 hover:bg-white/20 hover:text-white [@container_lb-torrent_(max-height:9.9rem)]:mt-0 [@container_lb-torrent_(max-height:9.9rem)]:px-2 [@container_lb-torrent_(max-height:9.9rem)]:text-xs"
          >
            {failed ? "Close" : "Cancel"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A light passing along a line. How much is still missing is not known, so there is no value. */
function LoadingLine() {
  return (
    <div
      role="progressbar"
      aria-label="Loading"
      className="relative mt-[1em] h-[max(3px,0.18em)] w-full shrink-0 overflow-hidden rounded-full bg-white/15 [@container_lb-torrent_(max-height:9.9rem)]:absolute [@container_lb-torrent_(max-height:9.9rem)]:inset-x-0 [@container_lb-torrent_(max-height:9.9rem)]:bottom-0 [@container_lb-torrent_(max-height:9.9rem)]:rounded-none"
    >
      {/* Slides in from the left of the line and ends past its right edge. Without motion it rests in the middle. */}
      <div className="absolute inset-y-0 left-0 w-2/5 translate-x-[250%] bg-gradient-to-r from-transparent via-accent to-transparent motion-safe:animate-in motion-safe:slide-in-from-left-full motion-safe:repeat-infinite motion-safe:ease-in-out motion-safe:[animation-duration:2.2s] motion-reduce:w-full motion-reduce:translate-x-0" />
    </div>
  );
}
