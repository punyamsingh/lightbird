"use client";
import React, { useRef, useState, type RefObject } from "react";
import type { Chapter } from "@lightbird/core";
import { useSmoothProgress } from "@lightbird/core/react";
import { Slider } from "./primitives/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "./primitives/tooltip";
import { cn } from "./utils/cn";

interface SeekBarProps {
  progress: number;
  duration: number;
  isPlaying: boolean;
  onSeek: (value: number) => void;
  videoRef?: RefObject<HTMLVideoElement | null>;
  chapters?: Chapter[];
  abLoop?: { pointA: number | null; pointB: number | null; isLooping: boolean };
  onSeekHover?: (timeSeconds: number | null) => void;
  seekPreviewThumbnail?: string | null;
}

const formatTime = (time: number) => {
  if (!Number.isFinite(time)) return "00:00";
  const date = new Date(0);
  date.setSeconds(time);
  const timeString = date.toISOString().substr(11, 8);
  return timeString.startsWith("00:") ? timeString.substr(3) : timeString;
};

export const SeekBar = React.memo(function SeekBar({
  progress,
  duration,
  isPlaying,
  onSeek,
  videoRef,
  chapters = [],
  abLoop = { pointA: null, pointB: null, isLooping: false },
  onSeekHover,
  seekPreviewThumbnail = null,
}: SeekBarProps) {
  // When videoRef is provided we drive the thumb from rAF for buttery motion;
  // otherwise we trust the parent-supplied progress.
  const noopRef = useRef<HTMLVideoElement | null>(null);
  const smooth = useSmoothProgress(videoRef ?? noopRef, {
    isPlaying: !!videoRef && isPlaying,
    fallback: progress,
  });
  const displayProgress = videoRef ? smooth : progress;

  // A live stream, or a recording written without a length, reports Infinity,
  // and NaN comes before the metadata. Neither gives the bar a scale, so it
  // then shows the position only and does not seek.
  const known = Number.isFinite(duration);
  const length = known && duration > 0 ? duration : 0;

  const [seekHover, setSeekHover] = useState<{ ratio: number; time: number } | null>(null);
  const [isHovering, setIsHovering] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const active = isHovering || isScrubbing;

  const handleSeekHover = (e: React.MouseEvent<HTMLDivElement>) => {
    if (length <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const time = ratio * length;
    setSeekHover({ ratio, time });
    onSeekHover?.(time);
  };

  // The slider's own key step is a twentieth of a second, far too fine to
  // seek with. Move in the same amounts as the player's seek shortcuts instead.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (length <= 0) return;
    const current = videoRef?.current?.currentTime ?? progress;
    let target: number;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowUp":
        target = current + (e.shiftKey ? 30 : 5);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        target = current - (e.shiftKey ? 30 : 5);
        break;
      case "PageUp":
        target = current + 60;
        break;
      case "PageDown":
        target = current - 60;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = length;
        break;
      default:
        return;
    }
    // Stops the slider's fine step and the document-level seek shortcut.
    e.preventDefault();
    onSeek(Math.max(0, Math.min(length, target)));
  };

  const handleSeekLeave = () => {
    setSeekHover(null);
    setIsHovering(false);
    onSeekHover?.(null);
  };

  return (
    <div
      className="relative w-full py-2"
      data-testid="seek-bar"
      data-scrubbing={isScrubbing || undefined}
      data-hover={isHovering || undefined}
      onMouseEnter={() => setIsHovering(true)}
      onMouseMove={handleSeekHover}
      onMouseLeave={handleSeekLeave}
    >
      {seekHover && (
        <div
          data-testid="seek-preview"
          className="absolute bottom-full mb-3 -translate-x-1/2 pointer-events-none flex flex-col items-center z-20 w-40 max-w-full"
          style={{ left: `clamp(min(5rem, 50%), ${seekHover.ratio * 100}%, max(50%, calc(100% - 5rem)))` }}
        >
          {seekPreviewThumbnail ? (
            <img
              src={seekPreviewThumbnail}
              alt=""
              className="w-full aspect-video rounded border border-white/20 bg-black object-cover shadow-lg"
            />
          ) : (
            <div className="w-full aspect-video rounded border border-white/20 bg-black/80 shadow-lg" />
          )}
          <span className="mt-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-xs text-white">
            {formatTime(seekHover.time)}
          </span>
        </div>
      )}
      <Slider
        aria-label="Seek"
        aria-valuetext={known ? `${formatTime(displayProgress)} of ${formatTime(duration)}` : formatTime(displayProgress)}
        value={[displayProgress]}
        max={length}
        step={0.05}
        onValueChange={([val]) => { if (known) onSeek(val); }}
        onKeyDown={handleKeyDown}
        onPointerDown={() => setIsScrubbing(true)}
        onPointerUp={() => setIsScrubbing(false)}
        onLostPointerCapture={() => setIsScrubbing(false)}
        onPointerCancel={() => setIsScrubbing(false)}
        className="lb-timeline w-full"
        trackClassName={cn(
          "lb-timeline-track rounded-none min-h-[var(--lb-timeline-height,0px)] bg-[color:var(--lb-timeline-track,hsl(var(--secondary)))] transition-[height] duration-150 ease-out",
          active ? "h-1.5" : "h-[3px]"
        )}
        rangeClassName={cn(
          "lb-timeline-range rounded-none bg-[color:var(--lb-timeline-color,hsl(var(--primary)))]",
          active && "shadow-[0_0_6px_hsl(var(--primary)/0.6)]"
        )}
        thumbClassName={cn(
          "lb-timeline-thumb h-3 w-3 border bg-[color:var(--lb-timeline-thumb,hsl(var(--background)))] transition-[transform,opacity] duration-150 focus-visible:scale-100 focus-visible:opacity-100",
          active ? "scale-100 opacity-100" : "scale-0 opacity-0",
          isScrubbing && "scale-125"
        )}
      />
      {chapters.length > 0 && length > 0 && chapters.slice(1).map((chapter) => (
        <Tooltip key={chapter.index}>
          <TooltipTrigger asChild>
            <div
              data-testid="chapter-tick"
              style={{
                position: 'absolute',
                left: `${(chapter.startTime / length) * 100}%`,
                top: '50%',
                width: '2px',
                height: active ? '10px' : '6px',
                background: 'white',
                opacity: 0.55,
                pointerEvents: 'none',
                transform: 'translate(-1px, -50%)',
                transition: 'height 150ms ease-out',
              }}
            />
          </TooltipTrigger>
          <TooltipContent>
            <p>{chapter.title} — {formatTime(chapter.startTime)}</p>
          </TooltipContent>
        </Tooltip>
      ))}
      {length > 0 && abLoop.pointA !== null && abLoop.pointB !== null && (
        <div
          data-testid="ab-loop-region"
          className={cn(
            "pointer-events-none absolute top-1/2 -translate-y-1/2 bg-primary/40 transition-[height] duration-150",
            active ? "h-1.5" : "h-[3px]"
          )}
          style={{
            left: `${(abLoop.pointA / length) * 100}%`,
            width: `${((abLoop.pointB - abLoop.pointA) / length) * 100}%`,
          }}
        />
      )}
      {length > 0 && abLoop.pointA !== null && (
        <div
          data-testid="ab-marker-a"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-4 w-0.5 -translate-x-1/2 bg-primary"
          style={{ left: `${(abLoop.pointA / length) * 100}%` }}
        />
      )}
      {length > 0 && abLoop.pointB !== null && (
        <div
          data-testid="ab-marker-b"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-4 w-0.5 -translate-x-1/2 bg-primary"
          style={{ left: `${(abLoop.pointB / length) * 100}%` }}
        />
      )}
    </div>
  );
});

export default SeekBar;
