"use client";

import { useRef, type ReactNode } from "react";
import { useOnScreen } from "@/lib/use-on-screen";
import { cn } from "@/lib/utils";
import { artSurface } from "./art-surface";

/**
 * The panel of a decorative, animated illustration. Screen readers skip it, and once it has
 * scrolled off screen it is marked `data-offscreen`, which holds its animations still.
 */
export function ArtFrame({ className, children }: { className?: string; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(frame);
  return (
    <div
      ref={frame}
      aria-hidden="true"
      data-offscreen={onScreen ? undefined : ""}
      className={cn(artSurface, className)}
    >
      {children}
    </div>
  );
}
