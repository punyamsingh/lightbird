"use client";

import { useRef } from "react";
import { LightBirdLogo } from "@/components/lightbird-logo";
import { useOnScreen } from "@/lib/use-on-screen";

/**
 * The glowing mark of a guide. From 45em it is centred in a column beside the text, the two
 * sharing the row 1 to 0.7; on a narrower screen it sits above the text, and is left out where
 * that would push the title off a short one. The square around it is what the background scene
 * keeps its icons clear of, so it stays still while the mark drifts. Once the column has
 * scrolled off screen it is marked `data-offscreen`, which holds the drift still.
 */
export function GuideMark() {
  const column = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(column);
  return (
    // The column's minimum is in pixels, like the mark: a minimum that grew with the text would take the row from the title.
    <div
      ref={column}
      aria-hidden="true"
      className="order-first mb-14 mt-6 flex w-full shrink-0 justify-center self-center [@media(max-width:44.99em)_and_(max-height:37.49em)]:hidden [@media(min-width:45em)]:order-none [@media(min-width:45em)]:my-0 [@media(min-width:45em)]:w-auto [@media(min-width:45em)]:min-w-[240px] [@media(min-width:45em)]:basis-[calc((100%-2.5rem)*0.7/1.7)]"
      data-offscreen={onScreen ? undefined : ""}
    >
      {/* In pixels, like the mark inside it: decoration does not grow with the reader's text size. */}
      <span data-scene-keeper className="grid size-[96px] place-items-center">
        <LightBirdLogo size={84} priority className="guide-mark [filter:drop-shadow(0_0_30px_hsl(var(--brand)/0.6))]" />
      </span>
    </div>
  );
}
