"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { pages } from "@/lib/site";
import { ABOUT_SECTION_ID, activeNavItem, navItems } from "@/lib/site-nav";
import { useSlidingHighlight } from "@/lib/use-sliding-highlight";

/**
 * Whether the About section has reached the middle of the screen and not yet left the top, or
 * the page is at its end. The section is the last on the page, and in a window taller than the
 * section and the footer together it never rises into the upper half.
 */
function useAboutInView(onHomePage: boolean): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const section = onHomePage ? document.getElementById(ABOUT_SECTION_ID) : null;
    if (!section) return;
    let inUpperHalf = false;
    const atEnd = () => {
      const { scrollHeight } = document.documentElement;
      // A page too short to scroll is at its end from the start, with nothing of About in view.
      return scrollHeight > window.innerHeight && window.innerHeight + window.scrollY >= scrollHeight - 1;
    };
    const update = () => setInView(inUpperHalf || atEnd());
    const observer = new IntersectionObserver(
      (entries) => {
        inUpperHalf = entries[entries.length - 1].isIntersecting;
        update();
      },
      { rootMargin: "0px 0px -50% 0px" },
    );
    observer.observe(section);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      setInView(false);
    };
  }, [onHomePage]);
  return inView;
}

function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 24);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return scrolled;
}

const ISLAND_HEIGHT = "--island-height";

/**
 * Tell the pages how tall the island is, where that is not what the stylesheet already says.
 * A custom property written on the root element restyles the whole page, and the height of
 * one row of links is in the stylesheet, so most visits write nothing.
 */
function reportHeight(nav: HTMLElement) {
  const root = document.documentElement;
  const height = nav.getBoundingClientRect().height;
  const measured = `${height}px`;
  if (root.style.getPropertyValue(ISLAND_HEIGHT) === measured) return;
  root.style.removeProperty(ISLAND_HEIGHT);
  // The property is registered as a length (globals.css), so this is the stylesheet's value in
  // pixels. A browser without registered properties gives back the expression, and is told.
  const resting = parseFloat(getComputedStyle(root).getPropertyValue(ISLAND_HEIGHT));
  if (Math.abs(resting - height) < 0.5) return;
  root.style.setProperty(ISLAND_HEIGHT, measured);
}

/**
 * The floating navigation island. The server renders the current link already highlighted;
 * once measured, a pill takes over and slides between links. While a video has the stage
 * (`data-focus-mode="true"` on the root element) the island steps aside, and comes back
 * for as long as it holds keyboard focus.
 *
 * The island is on screen on every page, so its links do not fetch their pages for being in
 * view: a page is fetched when the visitor reaches for its link, with the pointer or the keyboard.
 */
export function SiteNav() {
  const router = useRouter();
  const pathname = usePathname();
  const aboutInView = useAboutInView(pathname === pages.home.path);
  const active = activeNavItem(pathname, aboutInView);
  const scrolled = useScrolled();
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);

  // The highlight lies on the current link and is hidden on a page that has none. Whenever the
  // links change size, as when enlarged text wraps them, the pages hear how tall the island is.
  useSlidingHighlight(navRef, pillRef, { items: "a", current: "[aria-current]", selection: active, onResize: reportHeight });
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty(ISLAND_HEIGHT);
    },
    [],
  );

  return (
    <nav ref={navRef} aria-label="Main navigation" className="island" data-scrolled={scrolled ? "" : undefined}>
      <span ref={pillRef} aria-hidden="true" className="island-pill" />
      <ul className="island-list">
        {navItems.map(({ id, label, href }) => (
          <li key={id}>
            <Link
              href={href}
              // About is a place on the home page rather than a page of its own.
              aria-current={active === id ? (id === "about" ? "location" : "page") : undefined}
              className="island-link"
              prefetch={false}
              onPointerEnter={() => router.prefetch(href)}
              onFocus={() => router.prefetch(href)}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
