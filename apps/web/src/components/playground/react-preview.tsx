"use client";

import { useState } from "react";
import { LightBirdPlayer, PlayerErrorBoundary } from "@lightbird/player-react";
import { cn } from "@/lib/utils";
import { PreviewFrame, PreviewTag } from "./preview-frame";

/**
 * A live `<LightBirdPlayer />`, exactly as the snippet renders it. The frame keeps a minimum
 * height, because on a phone 16:9 is too short for the player's empty state and controls.
 * The player tightens that empty state on a screen that is short and wider than it is tall,
 * so the same media query asks for less there: enough for the tightened state with a line
 * to spare. On a screen too short for either minimum the page scrolls; nothing is cut off.
 */
export function ReactPreview() {
  const [hasVideo, setHasVideo] = useState(false);
  return (
    <PreviewFrame className="min-h-[26.25rem] [@media(max-height:480px)_and_(orientation:landscape)]:min-h-[14rem]">
      <div className="absolute inset-0">
        <PlayerErrorBoundary>
          <LightBirdPlayer onCurrentItemChange={(item) => setHasVideo(item !== null)} />
        </PlayerErrorBoundary>
      </div>
      {/*
        The tag gives way where the player needs the room: to the title of the video that is
        open, and on the narrowest screens to the player's own Playlist button. That width is
        in rem so that it follows the reader's text size, which `max-*` cannot do beside the
        pixel breakpoints of the theme.
      */}
      <PreviewTag
        className={cn("transition-opacity duration-300 [@media(max-width:23rem)]:hidden", hasVideo && "opacity-0")}
      >
        {"<LightBirdPlayer />"}
      </PreviewTag>
    </PreviewFrame>
  );
}
