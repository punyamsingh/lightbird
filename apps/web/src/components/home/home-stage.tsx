"use client";

import { PlaybackDiagnostics } from "@lightbird/core/diagnostics";
import { LightBirdPlayer, PlayerErrorBoundary } from "@lightbird/player-react";
import { useEffect, useRef, useState } from "react";
import { clearOldDownloads } from "@/lib/clear-old-downloads";
import { STAGE_FOCUS_RATIO, stageHasFocus, TOUCH_ONLY } from "./stage-focus";
import { HERO_DESCRIPTION, HeroFootnotes, HeroLogo, HeroTitle } from "./stage-hero";
import { useMediaQuery } from "./use-media-query";

/** What the player's video reports when playback starts, stops or is given up. */
const PLAYBACK_EVENTS = ["play", "playing", "pause", "ended", "emptied"];

/**
 * The first screen: the player, one viewport tall, with the hero as its empty state. While a
 * video has the page to itself (see stage-focus.ts), the root element carries
 * `data-focus-mode`, which makes the island step aside and the background scene fade.
 */
export function HomeStage() {
  const stage = useRef<HTMLElement>(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [visibleRatio, setVisibleRatio] = useState(1);
  const touchOnly = useMediaQuery(TOUCH_ONLY);
  // The hero makes its entrance once per visit, not every time a video is closed.
  const [entrance, setEntrance] = useState(true);
  // Stays in this tab. Viewers see it, and can save it, under "Video information".
  const [diagnostics] = useState(() => new PlaybackDiagnostics());

  useEffect(() => {
    const element = stage.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => setVisibleRatio(entries[entries.length - 1].intersectionRatio),
      { threshold: [0, STAGE_FOCUS_RATIO] },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Tidying up is not worth an error. It is tried again on the next visit.
  useEffect(() => void clearOldDownloads().catch(() => {}), []);

  // Media events do not bubble, so they are caught on their way down to the player's video.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const follow = ({ target }: Event) => {
      if (target instanceof HTMLMediaElement) setPlaying(!target.paused && !target.ended);
    };
    for (const name of PLAYBACK_EVENTS) element.addEventListener(name, follow, true);
    return () => {
      for (const name of PLAYBACK_EVENTS) element.removeEventListener(name, follow, true);
    };
  }, []);

  const focused = stageHasFocus(videoOpen ? (playing ? "playing" : "paused") : "none", visibleRatio, touchOnly);
  useEffect(() => {
    if (!focused) return;
    const root = document.documentElement;
    root.dataset.focusMode = "true";
    return () => {
      delete root.dataset.focusMode;
    };
  }, [focused]);

  return (
    <section
      ref={stage}
      aria-label="Online video player"
      className="home-stage"
      data-entrance={entrance ? "" : undefined}
      data-offscreen={visibleRatio === 0 ? "" : undefined}
    >
      <PlayerErrorBoundary>
        <LightBirdPlayer
          emptyStateIcon={<HeroLogo />}
          emptyStateTitle={<HeroTitle />}
          emptyStateDescription={HERO_DESCRIPTION}
          emptyStateHint={<HeroFootnotes />}
          hideEmptyPlaylist
          diagnostics={diagnostics}
          onCurrentItemChange={(item) => {
            setVideoOpen(item !== null);
            if (item) setEntrance(false);
          }}
        />
      </PlayerErrorBoundary>
    </section>
  );
}
