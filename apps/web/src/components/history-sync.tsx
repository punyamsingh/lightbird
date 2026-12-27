"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** How long Back or Forward gets to put the page where it was, in milliseconds. */
const RESTORE_MS = 800;

/**
 * Keeps Back and Forward in step with the pages, in two ways.
 *
 * A plain link to a place on the page (`href="#..."`) makes a history entry the router knows
 * nothing about, and the router ignores a move to such an entry: Back would change the address
 * and leave the page. So each of these entries is handed to the router as it is made.
 *
 * The site scrolls smoothly, which suits a link down the page and not a return to where the
 * visitor was. For a move to one of the router's entries the smooth scroll is off for long
 * enough to put the page back in one step.
 */
export function HistorySync() {
  const router = useRouter();

  useEffect(() => {
    const root = document.documentElement;
    let restoring: number | undefined;
    const restored = () => root.style.removeProperty("scroll-behavior");

    const onPopState = (event: PopStateEvent) => {
      if (event.state === null) {
        // Following the link reports its new entry here too. The browser is already on its way
        // to the place the link names, so the router is told not to scroll.
        const { pathname, search, hash } = window.location;
        router.replace(pathname + search + hash, { scroll: false });
        return;
      }
      root.style.setProperty("scroll-behavior", "auto");
      window.clearTimeout(restoring);
      restoring = window.setTimeout(restored, RESTORE_MS);
    };

    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.clearTimeout(restoring);
      restored();
    };
  }, [router]);

  return null;
}
