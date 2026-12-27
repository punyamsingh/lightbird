"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CodeBlock } from "@/components/code-block";
import { CopyButton } from "@/components/copy-button";
import { tabForKey } from "@/lib/tab-keys";
import { integrations } from "./integrations";

/** Lay the highlight over the selected tab. It slides there only once it has a place to slide from. */
function moveHighlight(frame: HTMLElement, pill: HTMLElement, slide: boolean) {
  const selected = frame.querySelector<HTMLElement>('[aria-selected="true"]');
  if (!selected) return;
  pill.style.transitionDuration = slide && "placed" in frame.dataset ? "" : "0s";
  pill.style.width = `${selected.offsetWidth}px`;
  pill.style.height = `${selected.offsetHeight}px`;
  pill.style.transform = `translate(${selected.offsetLeft}px, ${selected.offsetTop}px)`;
  frame.dataset.placed = "";
}

/**
 * The three integrations as tabs, each with its install command and a first sample. The
 * selected tab is highlighted as the server renders it; once measured, a pill takes over and
 * slides between the tabs.
 *
 * Nothing in the card keeps to one line at any cost: the tabs wrap, a tab's name wraps, and
 * the command wraps with its copy button moving below it, so enlarged text is never cut off.
 */
export function IntegrationTabs() {
  const id = useId();
  const [selected, setSelected] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (frame.current && pill.current) moveHighlight(frame.current, pill.current, true);
  }, [selected]);

  // The tabs change size when the web font arrives, and wrap in a narrow card: follow without sliding.
  useEffect(() => {
    const tabs = frame.current;
    const highlight = pill.current;
    if (!tabs || !highlight || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => moveHighlight(tabs, highlight, false));
    observer.observe(tabs);
    return () => observer.disconnect();
  }, []);

  // Arrow keys move through the tabs and select as they go: every panel is already there.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = tabForKey(event.key, selected, integrations.length);
    if (next === null) return;
    event.preventDefault();
    setSelected(next);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-hairline bg-black">
      <div className="border-b border-hairline p-2">
        <div ref={frame} className="group relative inline-flex max-w-full rounded-[0.625rem] bg-white/5 p-[3px]">
          <span
            ref={pill}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 rounded-lg bg-white/[0.11] opacity-0 transition-[transform,width,height] [transition-duration:450ms] ease-brand group-data-[placed]:opacity-100"
          />
          <div role="tablist" aria-label="Integration" onKeyDown={onKeyDown} className="flex min-w-0 flex-wrap">
            {integrations.map(({ id: key, label }, index) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`${id}${key}-tab`}
                aria-selected={index === selected}
                aria-controls={`${id}${key}-panel`}
                tabIndex={index === selected ? 0 : -1}
                onClick={() => setSelected(index)}
                className="relative min-h-11 min-w-0 rounded-lg px-2 py-1 text-[0.8125rem] font-medium leading-tight text-[#9AA4AF] transition-colors duration-300 [overflow-wrap:anywhere] hover:text-white focus-visible:-outline-offset-2 aria-selected:bg-white/[0.11] aria-selected:text-white group-data-[placed]:bg-transparent min-[480px]:px-3.5"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {integrations.map(({ id: key, label, install, language, code }, index) => (
        <div
          key={key}
          role="tabpanel"
          id={`${id}${key}-panel`}
          aria-labelledby={`${id}${key}-tab`}
          hidden={index !== selected}
        >
          {/* The command asks for a line of its own before it shares one with the button. */}
          <div className="flex flex-wrap items-center justify-end border-b border-hairline">
            <code className="min-w-0 flex-[1_1_14rem] px-4 py-2 font-mono text-[0.8125rem] text-foreground [overflow-wrap:anywhere]">
              <span aria-hidden="true" className="select-none text-link">
                ${" "}
              </span>
              {install}
            </code>
            {/* Placed like the copy button of the sample below it, inside the frame that clips them. */}
            <CopyButton
              text={install}
              label={`Copy ${label} install command`}
              className="m-1 shrink-0 focus-visible:outline-offset-0"
            />
          </div>
          {/* The card is a single frame, so the sample inside it gives up its own. */}
          <CodeBlock label={language} copyLabel={`Copy ${label} example`} className="!rounded-none !border-0">
            {code}
          </CodeBlock>
        </div>
      ))}
    </div>
  );
}
