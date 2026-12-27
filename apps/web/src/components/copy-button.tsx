"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

type CopyState = "idle" | "copied" | "failed";

const captions: Record<CopyState, string> = { idle: "Copy", copied: "Copied", failed: "Not copied" };
const announcements: Record<CopyState, string> = {
  idle: "",
  copied: "Copied to the clipboard.",
  failed: "Copying is blocked here. Select the text to copy it.",
};

type CopyButtonProps = {
  /** The text placed on the clipboard. */
  text: string;
  /**
   * Accessible name when a bare "Copy" would be ambiguous, e.g. "Copy install command".
   * Start it with "Copy" so it still contains the visible caption.
   */
  label?: string;
  className?: string;
};

/** Copies `text`, confirms on the button for a moment and tells screen readers the outcome. */
export function CopyButton({ text, label, className }: CopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  const reset = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(reset.current), []);

  const copy = async () => {
    let outcome: CopyState = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // No clipboard access (an insecure page, or the permission was refused).
      outcome = "failed";
    }
    setState(outcome);
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setState("idle"), 1600);
  };

  return (
    <>
      <button
        type="button"
        onClick={copy}
        // While the caption reports the outcome, the caption is the name.
        aria-label={state === "idle" ? label : undefined}
        className={cn(
          "inline-flex min-h-11 min-w-[4.75rem] items-center justify-center rounded-lg px-3.5 text-[0.8125rem] font-medium text-subtle transition-colors hover:bg-white/[0.08] hover:text-white",
          className,
        )}
      >
        {captions[state]}
      </button>
      <span role="status" className="sr-only">
        {announcements[state]}
      </span>
    </>
  );
}
