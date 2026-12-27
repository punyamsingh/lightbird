"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaygroundConfig } from "@/lib/playground-snippet";
import { applyPlayerAttributes } from "./player-attributes";
import { PreviewFrame, PreviewTag } from "./preview-frame";

const message = "place-items-center px-6 text-center text-sm text-subtle";

type WebComponentPreviewProps = {
  config: PlaygroundConfig;
  /** A file is being held over the preview, about to be dropped. */
  dragging: boolean;
};

/**
 * A live `<lightbird-player>`. Importing the package registers the element, which happens
 * once the Web Component is first asked for; from then on the element is driven through
 * its attributes, exactly as the snippet drives it.
 */
export function WebComponentPreview({ config, dragging }: WebComponentPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const hasVideo = Boolean(config.src || config.sources);

  useEffect(() => {
    let cancelled = false;
    void import("@lightbird/player")
      .then(() => {
        if (cancelled || !hostRef.current || playerRef.current) return;
        const player = document.createElement("lightbird-player");
        // No ground of its own: the frame's shows around the picture, and until there is one.
        player.className = "block h-full w-full bg-transparent";
        hostRef.current.appendChild(player);
        playerRef.current = player;
        setState("ready");
      })
      .catch(() => {
        if (!cancelled) setState("failed");
      });
    return () => {
      cancelled = true;
      playerRef.current?.remove();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (playerRef.current) applyPlayerAttributes(playerRef.current, config);
  }, [state, config]);

  return (
    <PreviewFrame
      data-dragging={dragging || undefined}
      className="transition-[border-color,box-shadow] duration-300 data-[dragging]:border-link data-[dragging]:ring-[3px] data-[dragging]:ring-brand/25"
    >
      <div ref={hostRef} className="absolute inset-0" />
      {state !== "ready" ? (
        <p role="status" className={`absolute inset-0 grid ${message}`}>
          {state === "loading"
            ? "Loading the preview…"
            : "Couldn't load the preview. Check your connection and refresh."}
        </p>
      ) : (
        !hasVideo && (
          // Over the player, so it must not take the clicks meant for it. The line shows only
          // where the frame is wide enough, at the reader's text size, for it to stand on one
          // line clear of the tag above it and the control bar below.
          <div className="pointer-events-none absolute inset-0 [container-type:inline-size]">
            <p className={`hidden h-full ${message} [@container_(min-width:16.75rem)]:grid`}>
              Drop a video here, or try a stream.
            </p>
          </div>
        )
      )}
      <PreviewTag>{"<lightbird-player>"}</PreviewTag>
    </PreviewFrame>
  );
}
