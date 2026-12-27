"use client";

import { useEffect, useRef } from "react";
import type { PlaygroundTarget } from "@/lib/playground-snippet";
import { useTarget } from "./target";

const TARGETS: readonly { id: PlaygroundTarget; label: string }[] = [
  { id: "react", label: "React" },
  { id: "web-component", label: "Web Component" },
];

/** Lay the pill over the pressed button. */
function movePill(group: HTMLElement, pill: HTMLElement, slide: boolean) {
  const pressed = group.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!pressed) return;
  // A pill that is just appearing has nowhere to slide from.
  pill.style.transitionDuration = slide && "placed" in pill.dataset ? "" : "0s";
  pill.style.width = `${pressed.offsetWidth}px`;
  pill.style.height = `${pressed.offsetHeight}px`;
  pill.style.transform = `translate(${pressed.offsetLeft}px, ${pressed.offsetTop}px)`;
  pill.dataset.placed = "";
}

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

  useEffect(() => {
    if (groupRef.current && pillRef.current) movePill(groupRef.current, pillRef.current, true);
  }, [target]);

  // The buttons change size when the web font arrives or the text is resized, and wrap when
  // it is very large: follow without sliding.
  useEffect(() => {
    const group = groupRef.current;
    const pill = pillRef.current;
    if (!group || !pill) return;
    const observer = new ResizeObserver(() => movePill(group, pill, false));
    observer.observe(group);
    for (const button of group.querySelectorAll("button")) observer.observe(button);
    return () => observer.disconnect();
  }, []);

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
          className="relative min-h-11 whitespace-nowrap rounded-lg px-[1.125rem] text-sm font-medium text-subtle transition-[color] duration-300 hover:text-white aria-pressed:bg-white/[0.11] aria-pressed:text-white peer-data-[placed]:bg-transparent"
        >
          {label}
        </button>
      ))}
    </div>
  );
}
