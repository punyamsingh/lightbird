import type { ReactNode } from "react";

/**
 * A small label in the mono face, as the player sets file names and track names. It keeps to
 * one line until it is alone on a line that is still too short for it.
 */
export function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex min-h-[1.625rem] max-w-full items-center rounded-full border border-hairline-strong bg-black/55 px-2.5 font-mono text-xs text-foreground [overflow-wrap:anywhere]">
      {children}
    </span>
  );
}
