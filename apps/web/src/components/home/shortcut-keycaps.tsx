"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/icons";
import { useOnScreen } from "@/lib/use-on-screen";
import { cn } from "@/lib/utils";
import { artSurface } from "./art-surface";
import { keycapFor, keycaps } from "./keycaps";

/** Symbols that are drawn, so they look the same whatever fonts the system has. */
const drawn: Record<string, ReactNode> = {
  "←": <ArrowLeftIcon size={12} />,
  "→": <ArrowRightIcon size={12} />,
};

/** How long a keycap stays lit after its key goes down. */
const LIT_MS = 220;

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

/**
 * Six of the player's shortcuts as keycaps. While the card is on screen, a cap lights up when
 * its key is pressed. It only watches: the key still reaches the player and the page.
 *
 * The keys stand in two columns; in a panel too narrow for the two, home.css makes them one.
 */
export function ShortcutKeycaps() {
  const board = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(board);
  const [lit, setLit] = useState<string | null>(null);

  useEffect(() => {
    if (!onScreen) return;
    let release: ReturnType<typeof setTimeout> | undefined;
    const light = (event: KeyboardEvent) => {
      const { key, ctrlKey, metaKey, altKey } = event;
      const cap = keycapFor({ key, ctrlKey, metaKey, altKey, typing: isTyping(event.target) });
      if (!cap) return;
      setLit(cap.id);
      clearTimeout(release);
      release = setTimeout(() => setLit(null), LIT_MS);
    };
    document.addEventListener("keydown", light);
    return () => {
      document.removeEventListener("keydown", light);
      clearTimeout(release);
      setLit(null);
    };
  }, [onScreen]);

  return (
    <div
      ref={board}
      aria-hidden="true"
      className={cn(artSurface, "home-keycaps flex min-h-[11.875rem] items-center p-[min(1.125rem,5.625vw)] text-[0.8125rem] text-subtle")}
    >
      <div className="home-keycaps-keys grid w-full grid-cols-2 gap-x-3 gap-y-3.5">
        {keycaps.map(({ id, cap, action }) => (
          <span key={id} className="flex items-center gap-2.5">
            <kbd
              className={cn(
                "inline-flex h-[1.875rem] min-w-[2.125rem] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-1.5 font-mono text-xs transition-[transform,background-color,border-color,box-shadow,color] duration-150",
                lit === id
                  ? "translate-y-0.5 border-link bg-brand/30 text-white shadow-[0_0_18px_hsl(var(--brand)/0.5)]"
                  : "border-white/[0.16] bg-white/5 text-foreground shadow-[0_2px_0_rgb(255_255_255/0.12)]",
              )}
            >
              {cap.split(" ").map((symbol) => (
                <Fragment key={symbol}>{drawn[symbol] ?? symbol}</Fragment>
              ))}
            </kbd>
            <span className="min-w-0 [overflow-wrap:anywhere]">{action}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
