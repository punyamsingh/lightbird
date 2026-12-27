"use client";

import { useEffect, useRef, useState } from "react";
import { useOnScreen } from "@/lib/use-on-screen";
import { cn } from "@/lib/utils";
import { artSurface } from "./art-surface";

const renditions = ["1080p", "720p", "480p"];
/** What Auto settles on, in turn: it steps down when the connection dips, and recovers. */
const sequence = ["1080p", "720p", "1080p", "480p"];
const STEP_MS = 2400;

// A row is one line; where the panel is too narrow for that, the rendition moves under its label.
const row =
  "flex min-h-9 flex-wrap items-center justify-between gap-x-2 rounded-lg px-3 py-1 text-[0.8125rem] transition-colors duration-500 ease-brand";

/**
 * The quality menu of a stream, with Auto moving between renditions. Decorative: it holds
 * still off screen and when motion is reduced.
 */
export function QualityLadder() {
  const ladder = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(ladder);
  const [step, setStep] = useState(0);
  const playing = sequence[step];

  useEffect(() => {
    if (!onScreen || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setStep((current) => (current + 1) % sequence.length), STEP_MS);
    return () => clearInterval(timer);
  }, [onScreen]);

  return (
    <div
      ref={ladder}
      aria-hidden="true"
      className={cn(artSurface, "flex min-h-[11.875rem] flex-col justify-center gap-1 p-4")}
    >
      <div className={cn(row, "bg-brand/[0.16] text-white")}>
        <span className="font-medium">Auto</span>
        <span className="font-mono text-xs text-link">{playing}</span>
      </div>
      {renditions.map((rendition) => (
        <div key={rendition} className={cn(row, rendition === playing ? "text-white" : "text-subtle")}>
          <span className="inline-flex items-center gap-2 font-medium">
            {rendition}
            {rendition === playing && <span className="size-1.5 rounded-full bg-brand shadow-[0_0_10px_hsl(var(--brand))]" />}
          </span>
        </div>
      ))}
    </div>
  );
}
