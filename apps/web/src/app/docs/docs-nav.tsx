"use client";

import { useEffect, useId, useRef, useState, type FocusEvent } from "react";
import { NpmLink } from "@/components/docs/npm-link";
import { currentSection, scrollTopToShow, toc, tocIds, type TocEntry } from "@/components/docs/toc";
import { Eyebrow } from "@/components/eyebrow";
import { ChevronUpIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

// An anchor can stop a fraction of a pixel short of the line it scrolls to.
const LINE_SLACK = 4;

type ReadingPosition = {
  /** The section at the top of the reading area. */
  section: string;
  /** The last section has ended above the bottom of the screen: the footer is coming in. */
  pastEnd: boolean;
};

function useReadingPosition(): ReadingPosition {
  const [position, setPosition] = useState<ReadingPosition>({ section: tocIds[0], pastEnd: false });

  useEffect(() => {
    const sections = tocIds.flatMap((id) => document.getElementById(id) ?? []);
    const last = sections[sections.length - 1];
    let frame = 0;
    const measure = () => {
      frame = 0;
      // Anchors scroll to the root's scroll padding, the height that clears the navigation.
      const line = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const tops = sections.map((section) => ({ id: section.id, top: section.getBoundingClientRect().top }));
      const section = currentSection(tops, line + LINE_SLACK) ?? tocIds[0];
      const pastEnd = last !== undefined && last.getBoundingClientRect().bottom < window.innerHeight;
      setPosition((previous) =>
        previous.section === section && previous.pastEnd === pastEnd ? previous : { section, pastEnd },
      );
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  return position;
}

/** Scroll a list that scrolls on its own, and nothing else, so that `item` shows. */
function showInList(list: HTMLElement, item: HTMLElement) {
  const { top, bottom } = item.getBoundingClientRect();
  // From the viewport to the top of the list's content.
  const offset = list.scrollTop - list.getBoundingClientRect().top - list.clientTop;
  list.scrollTop = scrollTopToShow(
    { scrollTop: list.scrollTop, height: list.clientHeight },
    { top: top + offset, bottom: bottom + offset },
    bottom - top,
  );
}

type SectionLinkProps = { entry: TocEntry; current: string; nested?: boolean; onNavigate: () => void };

function SectionLink({ entry, current, nested = false, onNavigate }: SectionLinkProps) {
  return (
    <a
      href={`#${entry.id}`}
      aria-current={current === entry.id ? "location" : undefined}
      onClick={onNavigate}
      // The ring is drawn inside the link: the list clips whatever spills over its edge. Forced
      // colours drop the tint of the current section, so there it is underlined.
      className={cn(
        "flex min-h-11 items-center rounded-lg pr-3.5 text-subtle transition-colors duration-300 hover:text-white focus-visible:-outline-offset-2 aria-[current]:bg-brand/[0.12] aria-[current]:text-white forced-colors:aria-[current]:underline forced-colors:aria-[current]:decoration-2 forced-colors:aria-[current]:underline-offset-4",
        nested ? "pl-7 text-[0.8125rem]" : "pl-3.5 text-sm",
      )}
    >
      {entry.label}
    </a>
  );
}

/**
 * The "On this page" navigation. On a wide screen it is a rail beside the content that stays
 * below the site navigation. On a narrow one the same list opens from a pill floating at the
 * bottom of the screen, which leaves the top to the site navigation and steps aside when
 * the footer comes in. Either way the section being read is marked as current and kept in
 * view where the list has to scroll. The rail ends with a link to the package on npm.
 */
export function DocsNav() {
  const { section, pastEnd } = useReadingPosition();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const listId = useId();

  // While the list is open over the page, Escape or a press anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (pastEnd) setOpen(false);
  }, [pastEnd]);

  // The rail on a short screen and the open list on a small one scroll on their own, so the
  // section being read could sit out of sight. `scrollIntoView` would move the page as well.
  useEffect(() => {
    const link = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (!link) return;
    for (const scroller of [nav.current, list.current]) {
      if (scroller && scroller.scrollHeight > scroller.clientHeight) showInList(scroller, link);
    }
  }, [section, open]);

  // Tabbing out closes the list. A press that focuses nothing is left to the handlers above.
  const closeWhenFocusLeaves = (event: FocusEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  };
  const close = () => setOpen(false);

  return (
    <nav
      ref={nav}
      aria-labelledby={titleId}
      onBlur={closeWhenFocusLeaves}
      // `docs-toc` is the hook of the page's stylesheet, which keeps focused content clear of the pill.
      className={cn(
        "docs-toc lg:sticky lg:top-island lg:max-h-[calc(100dvh-var(--island-clearance)-1.5rem)] lg:self-start lg:overflow-y-auto",
        "max-lg:pointer-events-none max-lg:fixed max-lg:inset-x-4 max-lg:bottom-[max(1rem,env(safe-area-inset-bottom))] max-lg:z-20 max-lg:mx-auto max-lg:flex max-lg:max-w-[18rem] max-lg:flex-col-reverse max-lg:items-center max-lg:gap-2 max-lg:transition-[opacity,visibility] max-lg:duration-300",
        pastEnd && "max-lg:invisible max-lg:opacity-0",
      )}
    >
      {/* Opening the list takes a script, so without one the pill is left out. It is left off paper as well. */}
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        className="pointer-events-auto inline-flex min-h-11 items-center gap-2.5 rounded-full border border-white/[0.12] bg-surface-1/90 pl-4 pr-3.5 text-sm font-medium text-white shadow-[0_12px_40px_rgb(0_0_0/0.55),inset_0_1px_0_rgb(255_255_255/0.07)] backdrop-blur-[18px] backdrop-saturate-150 lg:hidden print:hidden [@media(scripting:none)]:hidden"
      >
        On this page
        <ChevronUpIcon
          className={cn("size-4 text-subtle transition-transform duration-300 ease-brand", open && "rotate-180")}
        />
      </button>
      <div
        ref={list}
        id={listId}
        className={cn(
          "max-lg:pointer-events-auto max-lg:max-h-[calc(100dvh-var(--island-bottom)-4.5rem-max(1rem,env(safe-area-inset-bottom)))] max-lg:w-full max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:rounded-2xl max-lg:border max-lg:border-white/[0.12] max-lg:bg-surface-1 max-lg:p-2 max-lg:shadow-[0_16px_48px_rgb(0_0_0/0.7)] max-lg:duration-300 max-lg:animate-in max-lg:fade-in max-lg:slide-in-from-bottom-2",
          !open && "max-lg:hidden",
        )}
      >
        <Eyebrow id={titleId} className="mb-3.5 max-lg:hidden">
          On this page
        </Eyebrow>
        <ul className="flex flex-col gap-0.5">
          {toc.map((entry) => (
            <li key={entry.id}>
              <SectionLink entry={entry} current={section} onNavigate={close} />
              {entry.children && (
                <ul className="mt-0.5 flex flex-col gap-0.5">
                  {entry.children.map((child) => (
                    <li key={child.id}>
                      <SectionLink entry={child} current={section} nested onNavigate={close} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        {/* The narrow list only jumps around the page: there the link under Installation serves. */}
        <p className="mt-2 border-t border-hairline pt-2 max-lg:hidden">
          <NpmLink className="rounded-lg px-3.5 focus-visible:-outline-offset-2" />
        </p>
      </div>
    </nav>
  );
}
