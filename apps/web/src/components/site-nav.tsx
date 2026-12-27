"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { pages } from "@/lib/site";
import { ABOUT_SECTION_ID, activeNavItem, navItems } from "@/lib/site-nav";

/**
 * Whether the About section has reached the middle of the screen and not yet left the top.
 * The root is the upper half of the viewport, so About stays current to the end of the page.
 */
function useAboutInView(onHomePage: boolean): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const section = onHomePage ? document.getElementById(ABOUT_SECTION_ID) : null;
    if (!section) return;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries[entries.length - 1].isIntersecting),
      { rootMargin: "0px 0px -50% 0px" },
    );
    observer.observe(section);
    return () => {
      observer.disconnect();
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

/** Lay the highlight over the current link, or hide it when no link is current. */
function moveHighlight(nav: HTMLElement, pill: HTMLElement, slide: boolean) {
  const current = nav.querySelector<HTMLElement>("[aria-current]");
  if (!current) {
    delete pill.dataset.placed;
    return;
  }
  // A highlight that is just appearing has nowhere to slide from.
  pill.style.transitionDuration = slide && "placed" in pill.dataset ? "" : "0s";
  pill.style.width = `${current.offsetWidth}px`;
  pill.style.height = `${current.offsetHeight}px`;
  pill.style.transform = `translate(${current.offsetLeft}px, ${current.offsetTop}px)`;
  pill.dataset.placed = "";
}

/**
 * The floating navigation island. The server renders the current link already highlighted;
 * once measured, a pill takes over and slides between links. While a video has the stage
 * (`data-focus-mode="true"` on the root element) the island steps aside, and comes back
 * for as long as it holds keyboard focus.
 */
export function SiteNav() {
  const pathname = usePathname();
  const aboutInView = useAboutInView(pathname === pages.home.path);
  const active = activeNavItem(pathname, aboutInView);
  const scrolled = useScrolled();
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (navRef.current && pillRef.current) moveHighlight(navRef.current, pillRef.current, true);
  }, [active]);

  // The links change size when the web font arrives or the text is resized, and wrap when
  // it is very large: follow without sliding, and tell the pages how tall the island is.
  useEffect(() => {
    const nav = navRef.current;
    const pill = pillRef.current;
    if (!nav || !pill) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      moveHighlight(nav, pill, false);
      root.style.setProperty("--island-height", `${nav.getBoundingClientRect().height}px`);
    });
    observer.observe(nav);
    for (const link of nav.querySelectorAll("a")) observer.observe(link);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--island-height");
    };
  }, []);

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
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
