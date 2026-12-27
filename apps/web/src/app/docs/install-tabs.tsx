"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CodeBlock } from "@/components/code-block";
import { CopyButton } from "@/components/copy-button";
import { tabForKey } from "@/lib/tab-keys";

const REACT_UI_CODE = `"use client"
import { LightBirdPlayer } from '@lightbird/player-react'

export default function VideoPage() {
  return <LightBirdPlayer />
}`;

const HEADLESS_CODE = `"use client"
import { useRef } from 'react'
import { useVideoPlayback } from '@lightbird/core/react'
import { createVideoPlayer } from '@lightbird/core'

export default function MyPlayer() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const { isPlaying, togglePlay } = useVideoPlayback(videoRef)

  const handleFile = async (file: File) => {
    const player = createVideoPlayer(file)
    await player.initialize(videoRef.current!)
  }

  return (
    <div>
      <video ref={videoRef} />
      <button onClick={togglePlay}>
        {isPlaying ? 'Pause' : 'Play'}
      </button>
    </div>
  )
}`;

const VANILLA_CODE = `import { createVideoPlayer } from '@lightbird/core'

const input = document.querySelector('input[type="file"]')
const video = document.querySelector('video')

input.addEventListener('change', async (e) => {
  const file = e.target.files[0]
  const player = createVideoPlayer(file)
  await player.initialize(video)

  console.log('Subtitles:', player.getSubtitles())
  console.log('Audio tracks:', player.getAudioTracks())
})`;

const targets = [
  {
    id: "react-ui",
    label: "React UI",
    language: "TSX",
    command: "npm install @lightbird/core @lightbird/player-react",
    code: REACT_UI_CODE,
  },
  {
    id: "headless-react",
    label: "Headless React",
    language: "TSX",
    command: "npm install @lightbird/core",
    code: HEADLESS_CODE,
  },
  {
    id: "vanilla-js",
    label: "Vanilla JS",
    language: "JavaScript",
    command: "npm install @lightbird/core",
    code: VANILLA_CODE,
  },
] as const;

const tabId = (id: string) => `install-tab-${id}`;
const panelId = (id: string) => `install-panel-${id}`;

/** Lay the highlight over the selected tab. */
function moveHighlight(list: HTMLElement, pill: HTMLElement, slide: boolean) {
  const selected = list.querySelector<HTMLElement>('[aria-selected="true"]');
  if (!selected) return;
  // A highlight that is just appearing has nowhere to slide from.
  pill.style.transitionDuration = slide && "placed" in pill.dataset ? "" : "0s";
  pill.style.width = `${selected.offsetWidth}px`;
  pill.style.height = `${selected.offsetHeight}px`;
  pill.style.transform = `translate(${selected.offsetLeft}px, ${selected.offsetTop}px)`;
  pill.dataset.placed = "";
}

/**
 * The install command and a first example for each way of using LightBird, as tabs. Every
 * panel is in the server response; the tabs only choose which one shows. The server renders
 * the selected tab already highlighted, and once measured a pill slides between the tabs.
 * Tabs that do not fit one row, as with enlarged text, wrap onto a second.
 */
export function InstallTabs() {
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (list.current && pill.current) moveHighlight(list.current, pill.current, true);
  }, [selected]);

  // The tabs change size when the web font arrives or the row gets narrower: follow without sliding.
  useEffect(() => {
    const tabs = list.current;
    const highlight = pill.current;
    if (!tabs || !highlight) return;
    const observer = new ResizeObserver(() => moveHighlight(tabs, highlight, false));
    observer.observe(tabs);
    return () => observer.disconnect();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabForKey(event.key, selected, targets.length);
    if (next === null) return;
    event.preventDefault();
    setSelected(next);
    document.getElementById(tabId(targets[next].id))?.focus();
  };

  return (
    <div>
      <div className="rounded-t-2xl border border-b-0 border-hairline bg-black py-2 pl-3 pr-2">
        <div
          ref={list}
          role="tablist"
          aria-label="Installation target"
          className="relative flex flex-wrap rounded-[0.625rem] bg-white/5 p-[3px] sm:inline-flex"
        >
          <span
            ref={pill}
            aria-hidden="true"
            className="peer pointer-events-none absolute left-0 top-0 rounded-lg bg-white/[0.11] opacity-0 transition-[transform,width,height,opacity] [transition-duration:450ms] ease-brand data-[placed]:opacity-100"
          />
          {targets.map(({ id, label }, index) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={tabId(id)}
              aria-selected={index === selected}
              aria-controls={panelId(id)}
              tabIndex={index === selected ? 0 : -1}
              onClick={() => setSelected(index)}
              onKeyDown={onKeyDown}
              className="relative z-[1] min-h-11 flex-auto rounded-lg px-2 text-[0.8125rem] font-medium leading-tight text-subtle transition-colors duration-300 hover:text-white focus-visible:-outline-offset-2 aria-selected:bg-white/[0.11] aria-selected:text-white peer-data-[placed]:bg-transparent max-[359px]:px-1.5 max-[359px]:text-xs sm:flex-none sm:px-3.5"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {targets.map(({ id, label, language, command, code }, index) => (
        <div
          key={id}
          role="tabpanel"
          id={panelId(id)}
          aria-labelledby={tabId(id)}
          hidden={index !== selected}
          className="duration-300 animate-in fade-in"
        >
          <div className="flex items-center border border-b-0 border-hairline bg-black">
            {/* Focusable so a keyboard can scroll a command wider than a phone. */}
            <div
              role="group"
              aria-label="Install command"
              tabIndex={0}
              className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap px-4 py-3.5 font-mono text-[0.8125rem] focus-visible:-outline-offset-2"
            >
              <span aria-hidden="true" className="select-none text-link">
                ${" "}
              </span>
              <code>{command}</code>
            </div>
            <CopyButton text={command} label="Copy install command" className="m-0.5 shrink-0" />
          </div>
          <CodeBlock label={language} copyLabel={`Copy ${label} example`} className="rounded-t-none">
            {code}
          </CodeBlock>
          {id === "react-ui" && (
            <p className="mt-4 text-sm text-subtle">
              Add <code>./node_modules/@lightbird/player-react/dist/**/*.js</code> to your Tailwind content config,
              or import <code>@lightbird/player-react/styles.css</code> for zero-config styling.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
