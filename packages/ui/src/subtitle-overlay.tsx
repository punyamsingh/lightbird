"use client";
import { useEffect, useRef, type RefObject } from "react";
import { CaptionView, type CaptionSettings } from "@lightbird/core/captions";

interface SubtitleOverlayProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  activeSubtitle: string;
  /** What the viewer has set. Captions can then also be dragged, and those of a stream restyled. */
  settings?: CaptionSettings;
}

export function SubtitleOverlay({ videoRef, activeSubtitle, settings }: SubtitleOverlayProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<CaptionView | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !layerRef.current) return;
    const view = viewRef.current = new CaptionView(layerRef.current, video, settings);
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, [videoRef, settings]);

  useEffect(() => {
    const video = videoRef.current;
    const view = viewRef.current;
    if (!video || !view) return;
    const show = () => {
      const element = activeSubtitle === "-1" ? undefined
        : Array.from(video.querySelectorAll("track")).find((track) => track.getAttribute("data-id") === activeSubtitle);
      view.show(element?.track ?? null);
      return element !== undefined || activeSubtitle === "-1";
    };
    if (show()) return;
    // A track inside a file gets its element a moment after it is chosen.
    const observer = new MutationObserver(() => { if (show()) observer.disconnect(); });
    observer.observe(video, { childList: true });
    return () => observer.disconnect();
  }, [videoRef, activeSubtitle, settings]);

  return <div ref={layerRef} className="lb-captions" />;
}
