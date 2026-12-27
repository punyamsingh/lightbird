"use client";

import { useEffect, useRef } from "react";
import { mountScene } from "./background-scene/mount";

/**
 * The decorative background behind every page: small LightBird icons drifting over a black
 * ground. The drawing code and its renderer load on their own once the page is up and the
 * browser is idle, so they add nothing to the first load. Without WebGL the layer stays empty.
 *
 * The layer fills the viewport underneath everything else, the page's own negative layers
 * included. It takes no input and holds nothing a keyboard or a screen reader can reach.
 * `data-background-scene` names the layer for a stylesheet that waits for its canvas.
 */
export function BackgroundScene() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => (host.current ? mountScene(host.current) : undefined), []);

  return <div ref={host} aria-hidden="true" data-background-scene="" className="pointer-events-none fixed inset-0 -z-10" />;
}
