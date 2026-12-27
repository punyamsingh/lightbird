"use client";

import { useRef } from "react";
import type { PlaygroundTarget } from "@/lib/playground-snippet";
import { useSlidingHighlight } from "@/lib/use-sliding-highlight";
import { useTarget } from "./target";

const TARGETS: readonly { id: PlaygroundTarget; label: string }[] = [
  { id: "react", label: "React" },
  { id: "web-component", label: "Web Component" },
];

/**
 * Chooses between the React component and the Web Component. Two toggle buttons rather than
 * tabs: the choice changes what the whole page shows, not a panel that belongs to the switch.
 * The server renders the pressed button already highlighted; once measured, a pill takes over
 * and slides between the two.
 */
export function TargetSwitch() {
  const [target, setTarget] = useTarget();
  const groupRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);

  useSlidingHighlight(groupRef, pillRef, { items: "button", current: '[aria-pressed="true"]', selection: target });

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label="Integration target"
      className="relative inline-flex flex-wrap rounded-xl border border-hairline bg-white/5 p-1"
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        className="peer pointer-events-none absolute left-0 top-0 rounded-lg bg-white/[0.11] opacity-0 transition-[transform,width,height] [transition-duration:450ms] ease-brand data-[placed]:opacity-100"
      />
      {TARGETS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          aria-pressed={target === id}
          onClick={() => setTarget(id)}
          // Forced colours drop the highlight and the pill, so there the pressed button is underlined.
          className="relative min-h-11 whitespace-nowrap rounded-lg px-[1.125rem] text-sm font-medium text-subtle transition-[color] duration-300 hover:text-white aria-pressed:bg-white/[0.11] aria-pressed:text-white peer-data-[placed]:bg-transparent forced-colors:aria-pressed:underline forced-colors:aria-pressed:decoration-2 forced-colors:aria-pressed:underline-offset-4"
        >
          {label}
        </button>
      ))}
    </div>
  );
}
