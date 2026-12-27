import { useState, useEffect, useCallback, type RefObject } from "react";
import type { Chapter } from "../types";
import type { VideoPlayer } from "../video-processor";

const NO_CHAPTERS: Chapter[] = [];

export function useChapters(
  videoRef: RefObject<HTMLVideoElement>,
  playerRef: RefObject<VideoPlayer | null>,
): {
  chapters: Chapter[];
  currentChapter: Chapter | null;
  goToChapter: (index: number) => void;
} {
  const [chapters, setChapters] = useState<Chapter[]>(NO_CHAPTERS);
  const [currentChapter, setCurrentChapter] = useState<Chapter | null>(null);

  // Pull chapters when the playerRef value changes (new file loaded). A player
  // may only learn them later: a converted MKV has them once its video is
  // attached, and one that plays natively once `tracksReady` resolves.
  useEffect(() => {
    const el = videoRef.current;
    let active = true;

    const load = () => {
      const player = playerRef.current;
      const read = () => {
        if (!active || playerRef.current !== player) return;
        setChapters(player?.getChapters?.() ?? NO_CHAPTERS);
      };
      read();
      // Read here and not once per player: initialize() replaces the promise.
      player?.tracksReady?.then(read, () => {});
    };

    setCurrentChapter(null);
    load();
    el?.addEventListener("loadedmetadata", load);
    return () => {
      active = false;
      el?.removeEventListener("loadedmetadata", load);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerRef.current]);

  // Track the current chapter based on timeupdate events
  useEffect(() => {
    const el = videoRef.current;
    if (!el || chapters.length === 0) {
      setCurrentChapter(null);
      return;
    }

    const onTimeUpdate = () => {
      const t = el.currentTime;
      const active =
        chapters.find((c) => t >= c.startTime && t < c.endTime) ?? null;
      setCurrentChapter(active);
    };

    el.addEventListener("timeupdate", onTimeUpdate);
    return () => el.removeEventListener("timeupdate", onTimeUpdate);
  }, [videoRef, chapters]);

  const goToChapter = useCallback(
    (index: number) => {
      const el = videoRef.current;
      if (!el || !chapters[index]) return;
      el.currentTime = chapters[index].startTime;
    },
    [videoRef, chapters],
  );

  return { chapters, currentChapter, goToChapter };
}
