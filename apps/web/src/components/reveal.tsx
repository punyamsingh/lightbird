"use client";

import { useEffect, useRef, useState, type ElementType, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// One observer for every Reveal on the page. It watches the whole viewport: with an inset,
// an element near the end of a short page could never scroll far enough to be revealed.
let observer: IntersectionObserver | undefined;
const entering = new WeakMap<Element, () => void>();

function onceInView(element: Element, onEnter: () => void): () => void {
  observer ??= new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer?.unobserve(target);
      entering.get(target)?.();
      entering.delete(target);
    }
  });
  entering.set(element, onEnter);
  observer.observe(element);
  return () => {
    entering.delete(element);
    observer?.unobserve(element);
  };
}

type RevealProps = {
  as?: "div" | "section" | "article" | "li" | "p" | "h2" | "h3";
  /** Milliseconds to hold back, to stagger neighbours. */
  delay?: number;
  className?: string;
  /** The id of the heading that names the element, for one rendered as a section. */
  "aria-labelledby"?: string;
  children: ReactNode;
};

/**
 * Fades its content up the first time it scrolls into view. The server renders it visible,
 * so the page reads without scripts; under reduced motion, and for anything already on
 * screen when the page loads, it simply stays put.
 */
export function Reveal({ as = "div", delay = 0, className, "aria-labelledby": labelledBy, children }: RevealProps) {
  // Widened, because no single ref type satisfies every element in the union.
  const Tag = as as ElementType;
  const ref = useRef<HTMLElement>(null);
  const [phase, setPhase] = useState<"static" | "waiting" | "in">("static");

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Hiding what the visitor can already see would make it blink.
    if (element.getBoundingClientRect().top < window.innerHeight) return;
    setPhase("waiting");
    return onceInView(element, () => setPhase("in"));
  }, []);

  return (
    <Tag
      ref={ref}
      aria-labelledby={labelledBy}
      className={cn(className, phase === "waiting" && "reveal-waiting", phase === "in" && "reveal-in") || undefined}
      style={phase === "in" && delay > 0 ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </Tag>
  );
}
