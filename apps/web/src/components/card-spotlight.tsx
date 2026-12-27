"use client";

import { useEffect } from "react";

/**
 * Points the hover highlight of every `.surface-card` at the pointer. One passive listener
 * serves the whole document, so cards stay plain markup. Skipped on touch screens and under
 * reduced motion, where the highlight rests at the top edge of the card.
 */
export function CardSpotlight() {
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;
    const follow = (event: PointerEvent) => {
      const card = event.target instanceof Element ? event.target.closest<HTMLElement>(".surface-card") : null;
      if (!card) return;
      const { left, top } = card.getBoundingClientRect();
      card.style.setProperty("--spot-x", `${event.clientX - left}px`);
      card.style.setProperty("--spot-y", `${event.clientY - top}px`);
    };
    document.addEventListener("pointermove", follow, { passive: true });
    return () => document.removeEventListener("pointermove", follow);
  }, []);
  return null;
}
