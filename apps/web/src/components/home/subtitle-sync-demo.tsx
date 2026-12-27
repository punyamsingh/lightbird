"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { artSurface } from "./art-surface";
import { Chip } from "./chip";
import { describeOffset, formatOffset, shiftOffset, SYNC_LIMIT, SYNC_STEP } from "./subtitle-sync";

// A fixed 44px rather than a size in rem: under enlarged text the pair still has to fit a narrow card.
const stepButton =
  "size-[44px] shrink-0 rounded-lg border border-hairline-strong bg-white/5 text-base text-foreground transition-colors hover:bg-white/[0.12] aria-disabled:opacity-40 aria-disabled:hover:bg-white/5";

/**
 * The sync control of the subtitles menu, working on one caption: Earlier and Later move the
 * offset, and the caption slides with it. In a panel too narrow for the control in one row,
 * home.css gives the two buttons a row of their own.
 */
export function SubtitleSyncDemo() {
  // Half a second late is where this caption happens to sit right.
  const [offset, setOffset] = useState(SYNC_STEP);
  const shift = (delta: number) => setOffset((current) => shiftOffset(current, delta));

  return (
    <div
      className={cn(
        artSurface,
        "home-sync flex min-h-[11.875rem] flex-col items-center justify-between gap-3 bg-[radial-gradient(120%_90%_at_50%_20%,#0A1E33,#020406_70%)] p-3.5",
      )}
    >
      <div aria-hidden="true" className="flex flex-wrap gap-1.5 self-start">
        <Chip>SRT</Chip>
        <Chip>VTT</Chip>
        <Chip>ASS / SSA</Chip>
      </div>
      <p
        aria-hidden="true"
        className="rounded-md bg-black/70 px-3 py-1.5 text-[0.9375rem] font-medium text-white transition-transform duration-500 ease-brand"
        style={{ transform: `translateX(${(offset - SYNC_STEP) * 10}px)` }}
      >
        Right on cue.
      </p>
      <div role="group" aria-label="Subtitle sync demo" className="home-sync-controls flex items-center gap-2 font-mono text-xs text-subtle">
        <span>Sync</span>
        <button
          type="button"
          aria-label="Earlier"
          aria-disabled={offset <= -SYNC_LIMIT}
          onClick={() => shift(-SYNC_STEP)}
          className={stepButton}
        >
          −
        </button>
        <output className="min-w-14 text-center text-link">
          <span aria-hidden="true">{formatOffset(offset)}</span>
          <span className="sr-only">{describeOffset(offset)}</span>
        </output>
        <button
          type="button"
          aria-label="Later"
          aria-disabled={offset >= SYNC_LIMIT}
          onClick={() => shift(SYNC_STEP)}
          className={stepButton}
        >
          +
        </button>
      </div>
    </div>
  );
}
