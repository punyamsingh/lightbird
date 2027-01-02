"use client";
import React, { useMemo, useState, useRef, useEffect, type RefObject } from "react";
import type { Subtitle, VideoFilters, AudioTrack, Chapter, QualityLevel, LiveWindow } from "@lightbird/core";
import type { CaptionSettings } from "@lightbird/core/captions";
import { Slider } from "./primitives/slider";
import { Button } from "./primitives/button";
import { Popover, PopoverContent, PopoverTrigger } from "./primitives/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./primitives/tooltip";
import { SeekBar } from "./seek-bar";
import {
  Play, Pause, Volume2, VolumeX, Maximize, Minimize, SkipBack, SkipForward,
  Settings2, Subtitles, Camera, AudioLines, Plus, X,
  Info, Keyboard, List, PictureInPicture2, Loader2, Gauge, MoreHorizontal, ListVideo,
  Repeat, ArrowLeftRight, CaseSensitive
} from "lucide-react";
import { RadioGroup, RadioGroupRow } from "./primitives/radio-group";
import { SubtitleSearchPanel, type SubtitleSearchPanelProps } from "./subtitle-search-panel";
import { CaptionSettingsPanel } from "./caption-settings-panel";
import { useCompactLayout } from "./hooks/use-compact-layout";
import { useLatestRef } from "./hooks/use-latest-ref";
import { cn } from "./utils/cn";
import { pickIcon, type PlayerIconName, type PlayerIcons } from "./player-icons";
import { trackLabel } from "./utils/track-name";
import { inertProps } from "./utils/inert";

interface PlayerControlsProps {
  isPlaying: boolean;
  progress: number;
  duration: number;
  liveWindow?: LiveWindow | null;
  onLiveSeek?: (time?: number) => void;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  loop: boolean;
  isFullScreen: boolean;
  fullscreenSupported?: boolean;
  filters: VideoFilters;
  zoom: number;
  subtitles: Subtitle[];
  activeSubtitle: string;
  audioTracks: AudioTrack[];
  activeAudioTrack: string;
  chapters?: Chapter[];
  currentChapter?: Chapter | null;
  /** HLS renditions; the quality selector is hidden unless there are 2+. */
  qualityLevels?: QualityLevel[];
  /** Active HLS level index, or -1 for automatic (ABR) selection. */
  currentQualityLevel?: number;
  /**
   * The quality level the user requested: -1 for Auto, otherwise the pinned level index.
   * Defaults to `currentQualityLevel`.
   */
  requestedQualityLevel?: number;
  onSetQualityLevel?: (idx: number) => void;
  onPlayPause: () => void;
  onSeek: (value: number) => void;
  onVolumeChange: (value: number) => void;
  onMuteToggle: () => void;
  onPlaybackRateChange: (rate: number) => void;
  onLoopToggle: () => void;
  onFullScreenToggle: () => void;
  onFrameStep: (direction: 'forward' | 'backward') => void;
  onScreenshot: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onFiltersChange: (filters: VideoFilters) => void;
  onZoomChange: (zoom: number) => void;
  onSubtitleChange: (id: string) => void;
  onAudioTrackChange: (id: string) => void;
  tracksLoading?: boolean;
  onSubtitleUpload?: () => void;
  onSubtitleRemove?: (id: string) => void;
  /** Online subtitle search state and handlers. Omit to hide the search UI. */
  subtitleSearch?: SubtitleSearchPanelProps;
  /** What the viewer sets for captions. Omit to hide the settings. Give `SubtitleOverlay` the same one. */
  captionSettings?: CaptionSettings;
  onShowInfo?: () => void;
  onOpenShortcuts?: () => void;
  onGoToChapter?: (index: number) => void;
  onTogglePiP?: () => void;
  isPiP?: boolean;
  pipSupported?: boolean;
  onSeekHover?: (timeSeconds: number | null) => void;
  seekPreviewThumbnail?: string | null;
  abLoop?: { pointA: number | null; pointB: number | null; isLooping: boolean };
  onABLoopCycle?: () => void;
  videoRef?: RefObject<HTMLVideoElement | null>;
  /** When true, the bar still renders but every control is non-interactive. */
  isDisabled?: boolean;
  onTogglePlaylist?: () => void;
  playlistCount?: number;
  /**
   * Reports whether the bar is showing: on mount, and each time it fades in
   * or out during playback. Use it to fade other chrome together with the bar.
   */
  onVisibilityChange?: (visible: boolean) => void;
  /** Icons of your own, by name. */
  icons?: PlayerIcons;
}

const formatTime = (time: number) => {
  if (!Number.isFinite(time)) return "00:00";
  const date = new Date(0);
  date.setSeconds(time);
  const timeString = date.toISOString().substr(11, 8);
  return timeString.startsWith("00:") ? timeString.substr(3) : timeString;
};

/** Slider positions as a screen reader should speak them. */
const percent = (value: number) => `${Math.round(value)}%`;

const settingsRow = "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-foreground/10";
// The part of a menu that scrolls, so that its heading and actions stay in view.
const menuList = "lb-menu-list max-h-[min(18rem,45dvh)] overflow-y-auto overscroll-contain";
const menuTitle = "px-2.5 text-xs font-medium text-muted-foreground";
// The primary blue is too dark to read as text on the popover (3.67:1).
const activeRow = "text-accent";

/** Class names that a page can style a button by. `--lb-icon-size` sets the size of its icon. */
const button = (name: string, ...more: string[]) =>
  cn("lb-button", `lb-${name}-button`, "[&_svg]:size-[var(--lb-icon-size,1rem)]", ...more);

const formatBitrate = (bitsPerSecond: number) => {
  const mbps = bitsPerSecond / 1_000_000;
  const rounded = mbps >= 10 ? Math.round(mbps) : Math.round(mbps * 10) / 10;
  return `${rounded} Mbps`;
};

/** Human-friendly label for a quality level index, for the active-resolution hint. */
function activeQualityLabel(levelIndex: number, levels: QualityLevel[] = []): string {
  const level = levels.find((l) => l.index === levelIndex);
  return level ? `${level.name}` : `Level ${levelIndex + 1}`;
}

const hasFrame = (video?: HTMLVideoElement | null): boolean =>
  !!video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;

/**
 * Whether the element has come to its place in the source. A live stream is known before that, and the element
 * stands at zero and then at a place that the engine still corrects. Later seeks do not change the answer.
 */
function useHasPlace(videoRef?: RefObject<HTMLVideoElement | null>): boolean {
  const [hasPlace, setHasPlace] = useState(false);
  useEffect(() => {
    const video = videoRef?.current;
    if (!video) return;
    const update = () => { if (hasFrame(video)) setHasPlace(true); };
    const reset = () => setHasPlace(false);
    setHasPlace(hasFrame(video));
    const events = ["loadeddata", "seeked", "timeupdate"];
    events.forEach((name) => video.addEventListener(name, update));
    video.addEventListener("emptied", reset);
    return () => {
      events.forEach((name) => video.removeEventListener(name, update));
      video.removeEventListener("emptied", reset);
    };
  }, [videoRef]);
  // An element that was added later has none of the listeners.
  return hasPlace || hasFrame(videoRef?.current);
}

export const PlayerControls = React.memo(function PlayerControls({
  isPlaying, progress, duration, liveWindow, onLiveSeek, volume, isMuted, playbackRate, loop, isFullScreen,
  filters, zoom, subtitles, activeSubtitle, audioTracks, activeAudioTrack,
  chapters = [], currentChapter = null,
  qualityLevels = [], currentQualityLevel = -1, requestedQualityLevel = currentQualityLevel, onSetQualityLevel,
  onPlayPause, onSeek, onVolumeChange, onMuteToggle, onPlaybackRateChange, onLoopToggle,
  onFullScreenToggle, onFrameStep, onScreenshot, onNext, onPrevious, onFiltersChange,
  onZoomChange, onSubtitleChange, onAudioTrackChange, tracksLoading = false,
  onSubtitleUpload, onSubtitleRemove, subtitleSearch, captionSettings,
  onShowInfo, onOpenShortcuts, onGoToChapter, onTogglePiP, isPiP = false, pipSupported = false,
  onSeekHover, seekPreviewThumbnail = null,
  abLoop = { pointA: null, pointB: null, isLooping: false }, onABLoopCycle,
  videoRef,
  fullscreenSupported = true, isDisabled = false, onTogglePlaylist, playlistCount = 0,
  onVisibilityChange, icons,
}: PlayerControlsProps) {
  const icon = (name: PlayerIconName, usual: React.ReactNode) => pickIcon(icons, name, usual);
  const hasPlace = useHasPlace(videoRef);
  // The window is up to date, while `progress` waits for the next "timeupdate".
  const video = videoRef?.current;
  const knownPlace = video ? (hasPlace ? video.currentTime : null) : progress || null;
  // Until then the stream is about to start where live playback belongs, and nobody is behind.
  const livePlace = knownPlace ?? liveWindow?.target ?? 0;
  const secondsBehind = liveWindow ? Math.max(0, Math.round(liveWindow.edge - livePlace)) : 0;
  const behindLive = !!liveWindow && liveWindow.edge > liveWindow.start && livePlace < liveWindow.target - 0.5;
  const playedLive = liveWindow && liveWindow.edge > liveWindow.start
    ? Math.max(0, Math.min(100, (livePlace - liveWindow.start) / (liveWindow.edge - liveWindow.start) * 100)) : 100;
  const formattedProgress = useMemo(() => formatTime(progress), [progress]);
  // A live stream, or a recording written without a length, has no duration.
  const formattedDuration = useMemo(() => (Number.isFinite(duration) ? formatTime(duration) : "--:--"), [duration]);
  const [chaptersMenuOpen, setChaptersMenuOpen] = useState(false);
  const [captionsPage, setCaptionsPage] = useState<"list" | "settings">("list");
  const captionSettingsButton = useRef<HTMLButtonElement>(null);

  const controlsRef = useRef<HTMLDivElement>(null);
  // The kind of pointer that last pressed on the video surface. A ref, because
  // the effect that reads it starts over whenever playback or a menu changes.
  const surfacePointerType = useRef("");
  const compact = useCompactLayout(controlsRef, 1050);
  const [interacting, setInteracting] = useState(false);
  const [visible, setVisible] = useState(true);
  const [openMenus, setOpenMenus] = useState<Set<string>>(() => new Set());
  useEffect(() => { setOpenMenus(new Set()); setChaptersMenuOpen(false); }, [compact]);
  const setMenuOpen = (name: string, open: boolean) => setOpenMenus((previous) => {
    const next = new Set(previous);
    if (open) next.add(name); else next.delete(name);
    return next;
  });
  useEffect(() => {
    const surface = videoRef?.current?.parentElement;
    if (!surface) return;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      setVisible(true);
      clearTimeout(timer);
      if (isPlaying && openMenus.size === 0 && !interacting) timer = setTimeout(() => setVisible(false), 3000);
    };
    const onPointerDown = (event: PointerEvent) => {
      surfacePointerType.current = event.pointerType;
    };
    // A mouse wakes the bars by moving, and so does a pen that hovers. A finger
    // or a pen tip on the screen does not: its tap wakes them, in onClick.
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && event.buttons > 0) return;
      wake();
    };
    // The browser picks the target of a tap's click after pointerup. Bars that
    // wake before the click would put a button that was hidden under the same
    // tap, and the tap would press it. By the click the target is settled, and
    // only a tap that landed on the picture wakes them.
    const onClick = (event: MouseEvent) => {
      if (surfacePointerType.current !== "mouse" && event.target === videoRef?.current) wake();
    };
    wake();
    surface.addEventListener("pointerdown", onPointerDown);
    surface.addEventListener("pointermove", onPointerMove);
    surface.addEventListener("click", onClick);
    surface.addEventListener("focusin", wake);
    return () => {
      clearTimeout(timer);
      surface.removeEventListener("pointerdown", onPointerDown);
      surface.removeEventListener("pointermove", onPointerMove);
      surface.removeEventListener("click", onClick);
      surface.removeEventListener("focusin", wake);
    };
  }, [videoRef, isPlaying, openMenus, interacting]);
  useEffect(() => {
    if (!interacting) return;
    const release = () => setInteracting(false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
    };
  }, [interacting]);
  const controlsVisible = !isPlaying || visible || openMenus.size > 0 || interacting;
  const onVisibilityChangeRef = useLatestRef(onVisibilityChange);
  useEffect(() => {
    onVisibilityChangeRef.current?.(controlsVisible);
  }, [controlsVisible, onVisibilityChangeRef]);
  const secondaryControls = (<>
            {audioTracks.length > 0 && (
              <Popover modal onOpenChange={(open) => setMenuOpen("secondary-0", open)}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="icon" className={button("audio", "relative")} aria-label="Audio track">
                        {icon("audio", <AudioLines aria-hidden="true" />)}
                        {tracksLoading && <Loader2 aria-hidden="true" className="absolute top-0 right-0 h-2.5 w-2.5 animate-spin text-primary" />}
                      </Button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent><p>Audio track</p></TooltipContent>
                </Tooltip>
                <PopoverContent aria-label="Audio track" className="w-72">
                  <p className={cn(menuTitle, "pb-1.5 pt-1")}>Audio</p>
                  <div className={menuList}>
                    <RadioGroup aria-label="Audio track" value={activeAudioTrack} onValueChange={onAudioTrackChange}>
                      {audioTracks.map(track => {
                        const { label, detail } = trackLabel(track.name);
                        return <RadioGroupRow key={track.id} value={track.id} title={track.name} detail={detail}>{label}</RadioGroupRow>;
                      })}
                    </RadioGroup>
                  </div>
                </PopoverContent>
              </Popover>
            )}
            {qualityLevels.length > 1 && (
              <Popover modal onOpenChange={(open) => setMenuOpen("secondary-1", open)}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="icon" className={button("quality")} aria-label="Quality">
                        {icon("quality", <Gauge aria-hidden="true" />)}
                      </Button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent><p>Quality</p></TooltipContent>
                </Tooltip>
                <PopoverContent aria-label="Quality" className="w-64">
                  <p className={cn(menuTitle, "pb-1.5 pt-1")}>Quality</p>
                  <div className={menuList}>
                    <RadioGroup
                      aria-label="Quality"
                      value={String(requestedQualityLevel)}
                      onValueChange={(val) => onSetQualityLevel?.(Number(val))}
                    >
                      <RadioGroupRow
                        value="-1"
                        detail={currentQualityLevel >= 0 && requestedQualityLevel === -1
                          ? `(playing ${activeQualityLabel(currentQualityLevel, qualityLevels)})`
                          : undefined}
                      >
                        Auto
                      </RadioGroupRow>
                      {qualityLevels.map((level) => (
                        <RadioGroupRow
                          key={level.index}
                          value={String(level.index)}
                          detail={currentQualityLevel !== level.index
                            ? undefined
                            : requestedQualityLevel === level.index ? "(active)" : `(playing ${level.name})`}
                        >
                          {level.name} · {formatBitrate(level.bitrate)}
                        </RadioGroupRow>
                      ))}
                    </RadioGroup>
                    {requestedQualityLevel !== -1 &&
                      !qualityLevels.some((level) => level.index === requestedQualityLevel) && (
                      <p className="px-2.5 py-2 text-xs text-muted-foreground">
                        Requested quality no longer available — Auto is active.
                      </p>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            )}
            <Popover modal onOpenChange={(open) => { setMenuOpen("secondary-2", open); if (open) setCaptionsPage("list"); }}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon" className={button("subtitles", "relative")} aria-label="Subtitles">
                      {icon("subtitles", <Subtitles aria-hidden="true" />)}
                      {tracksLoading
                        ? <Loader2 aria-hidden="true" className="absolute top-0 right-0 h-2.5 w-2.5 animate-spin text-primary" />
                        : activeSubtitle !== '-1' && <span aria-hidden="true" className="absolute top-0 right-0 block h-2 w-2 rounded-full bg-primary ring-2 ring-background" />}
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent><p>Subtitles</p></TooltipContent>
              </Tooltip>
              <PopoverContent aria-label="Subtitles" className={subtitleSearch ? "w-80" : "w-72"}>
                {captionSettings && captionsPage === "settings" ? (
                  <CaptionSettingsPanel settings={captionSettings} onBack={() => {
                    setCaptionsPage("list");
                    // Once the list is there again.
                    requestAnimationFrame(() => captionSettingsButton.current?.focus());
                  }} />
                ) : (<>
                <div className="flex items-center justify-between pb-1">
                  <p className={menuTitle}>Subtitles</p>
                  {onSubtitleUpload && (
                    <button type="button" onClick={onSubtitleUpload} className="flex items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-accent transition-colors hover:bg-foreground/10">
                      <Plus aria-hidden="true" className="h-4 w-4" />Add
                    </button>
                  )}
                </div>
                {subtitles.length > 0 ? (
                  <div className={menuList}>
                    <RadioGroup aria-label="Subtitles" value={activeSubtitle} onValueChange={onSubtitleChange}>
                      <RadioGroupRow value="-1">Off</RadioGroupRow>
                      {subtitles.map(sub => {
                        const { label, detail } = trackLabel(sub.name, sub.forced);
                        return (
                          <div key={sub.id} className="flex min-w-0 items-center gap-0.5">
                            <RadioGroupRow value={sub.id} title={sub.name} detail={detail} className="flex-1">{label}</RadioGroupRow>
                            {sub.type === 'external' && onSubtitleRemove && (
                              <button type="button" aria-label={`Remove subtitle ${sub.name}`} onClick={() => onSubtitleRemove(sub.id)} className="lb-menu-remove flex items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground">
                                <X aria-hidden="true" className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </RadioGroup>
                  </div>
                ) : (
                  <p className="px-2.5 py-3 text-sm text-muted-foreground">No subtitles available</p>
                )}
                {captionSettings && (
                  <button ref={captionSettingsButton} type="button" onClick={() => setCaptionsPage("settings")} className={cn(settingsRow, "mt-1")}>
                    <CaseSensitive aria-hidden="true" className="h-4 w-4" />Subtitle settings
                  </button>
                )}
                {subtitleSearch && <SubtitleSearchPanel {...subtitleSearch} />}
                </>)}
              </PopoverContent>
            </Popover>

            <Popover modal onOpenChange={(open) => setMenuOpen("secondary-3", open)}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button aria-label="Playback speed" variant="ghost" className={button("speed", "font-mono w-12 h-9 px-2 text-xs")}>{playbackRate}x</Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent><p>Playback speed</p></TooltipContent>
              </Tooltip>
              <PopoverContent aria-label="Playback speed" className="w-44">
                <p className={cn(menuTitle, "pb-1.5 pt-1")}>Speed</p>
                <RadioGroup aria-label="Playback speed" value={String(playbackRate)} onValueChange={(val) => onPlaybackRateChange(Number(val))}>
                  {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map(rate => (
                    <RadioGroupRow key={rate} value={String(rate)} className="tabular-nums">{rate}x</RadioGroupRow>
                  ))}
                </RadioGroup>
              </PopoverContent>
            </Popover>

            {/* Settings gear — consolidates everything secondary */}
            <Popover modal onOpenChange={(open) => setMenuOpen("secondary-4", open)}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon" className={button("settings")} aria-label="Settings">{icon("settings", <Settings2 aria-hidden="true" />)}</Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent><p>Settings</p></TooltipContent>
              </Tooltip>
              <PopoverContent aria-label="Settings" className="w-72" align="end">
                {/* Secondary action rows */}
                <div className="space-y-0.5">
                  {pipSupported && (
                    <button
                      onClick={onTogglePiP}
                      aria-label={isPiP ? "Exit picture-in-picture" : "Enter picture-in-picture"}
                      className={cn(settingsRow, isPiP && activeRow)}
                    >
                      {icon("pip", <PictureInPicture2 aria-hidden="true" className="h-4 w-4" />)}
                      Picture-in-Picture
                    </button>
                  )}
                  <button onClick={onLoopToggle} aria-pressed={loop} className={cn(settingsRow, loop && activeRow)}>
                    <Repeat aria-hidden="true" className="h-4 w-4" />
                    Loop
                    <span aria-hidden="true" className="ml-auto text-xs text-muted-foreground">{loop ? "On" : "Off"}</span>
                  </button>
                  {onABLoopCycle && (
                    <button onClick={onABLoopCycle} className={cn(settingsRow, abLoop.isLooping && activeRow)}>
                      <ArrowLeftRight aria-hidden="true" className="h-4 w-4" />
                      {abLoop.pointA === null
                        ? "A-B loop: set start"
                        : abLoop.pointB === null
                          ? `A-B loop: set end (starts at ${formatTime(abLoop.pointA)})`
                          : `A-B loop: clear (${formatTime(abLoop.pointA)} to ${formatTime(abLoop.pointB)})`}
                    </button>
                  )}
                  <button onClick={onScreenshot} className={settingsRow}>
                    <Camera aria-hidden="true" className="h-4 w-4" />
                    Screenshot
                  </button>
                  {onShowInfo && (
                    <button onClick={onShowInfo} className={settingsRow}>
                      <Info aria-hidden="true" className="h-4 w-4" />
                      Video information
                    </button>
                  )}
                  {onOpenShortcuts && (
                    <button onClick={onOpenShortcuts} className={settingsRow}>
                      <Keyboard aria-hidden="true" className="h-4 w-4" />
                      Keyboard shortcuts
                    </button>
                  )}
                </div>

                {/* Filters & zoom: bars thick enough to grab anywhere */}
                <div className="mt-1.5 border-t border-foreground/10 px-2.5 pb-1 pt-3">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Display</p>
                  {([
                    ["Brightness", `${filters.brightness}%`, percent(filters.brightness), { value: [filters.brightness], max: 200, onValueChange: ([val]) => onFiltersChange({ ...filters, brightness: val }) }],
                    ["Contrast", `${filters.contrast}%`, percent(filters.contrast), { value: [filters.contrast], max: 200, onValueChange: ([val]) => onFiltersChange({ ...filters, contrast: val }) }],
                    ["Saturation", `${filters.saturate}%`, percent(filters.saturate), { value: [filters.saturate], max: 200, onValueChange: ([val]) => onFiltersChange({ ...filters, saturate: val }) }],
                    ["Hue", `${filters.hue}°`, `${filters.hue} degrees`, { value: [filters.hue], max: 360, onValueChange: ([val]) => onFiltersChange({ ...filters, hue: val }) }],
                    ["Zoom", percent(zoom * 100), percent(zoom * 100), { value: [zoom], min: 1, max: 3, step: 0.1, onValueChange: ([val]) => onZoomChange(val) }],
                  ] as Array<[string, string, string, React.ComponentProps<typeof Slider>]>).map(([name, shown, spoken, slider]) => (
                    <div key={name} className="space-y-2 pt-3">
                      <p className="text-xs font-medium text-muted-foreground">{name}: {shown}</p>
                      <Slider aria-label={name} aria-valuetext={spoken} {...slider} trackClassName="h-8" thumbClassName="h-8 w-3 border" />
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>

            {/* Chapters (conditional, kept visible since users want quick jumps) */}
            {chapters.length > 0 && (
              <Popover modal open={chaptersMenuOpen} onOpenChange={(open) => { setChaptersMenuOpen(open); setMenuOpen("chapters", open); }}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="icon" className={button("chapters")} aria-label="Chapters">
                        {icon("chapters", <List aria-hidden="true" className="h-4 w-4" />)}
                      </Button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent><p>Chapters</p></TooltipContent>
                </Tooltip>
                <PopoverContent aria-label="Chapters" className="w-80" align="end">
                  <p className={cn(menuTitle, "pb-1.5 pt-1")}>Chapters</p>
                  <div className={cn(menuList, "flex flex-col gap-0.5")}>
                    {chapters.map((chapter) => (
                      <button
                        key={chapter.index}
                        aria-current={currentChapter?.index === chapter.index ? "true" : undefined}
                        className={cn(
                          settingsRow,
                          currentChapter?.index === chapter.index && "bg-foreground/10 font-medium",
                        )}
                        onClick={() => {
                          onGoToChapter?.(chapter.index);
                          setChaptersMenuOpen(false);
                          setMenuOpen("chapters", false);
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate">{chapter.title}</span>
                        <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                          {formatTime(chapter.startTime)}
                        </span>
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            )}

  </>);

  return (
    <TooltipProvider>
      <div
        ref={controlsRef}
        onPointerDown={() => setInteracting(true)}
        onPointerUp={() => setInteracting(false)}
        onPointerCancel={() => setInteracting(false)}
        onLostPointerCapture={() => setInteracting(false)}
        data-visible={controlsVisible}
        {...inertProps(isDisabled)}
        aria-disabled={isDisabled || undefined}
        className={cn(
          "lb-controls absolute bottom-0 left-0 right-0 px-2 sm:px-4 pb-3 pt-10 flex flex-col gap-1.5",
          "bg-gradient-to-t from-black/80 via-black/40 to-transparent transition-opacity duration-300 ease-in-out",
          isDisabled
            ? "opacity-60 pointer-events-none"
            : "opacity-0 data-[visible=true]:opacity-100 focus-within:opacity-100",
        )}
      >
        {liveWindow ? (
          <div className="flex items-center gap-3">
            {liveWindow.canSeek && (
              <input
                type="range"
                className="lb-timeline min-w-0 flex-1"
                style={{ "--_played": `${playedLive}%` } as React.CSSProperties}
                aria-label="Live seek position"
                aria-valuetext={behindLive ? secondsBehind + " seconds behind live" : "LIVE"}
                min={liveWindow.start}
                max={liveWindow.edge}
                step="any"
                value={Math.max(liveWindow.start, Math.min(liveWindow.edge, livePlace))}
                onChange={(event) => onLiveSeek?.(Number(event.currentTarget.value))}
                onKeyDown={(event) => {
                  const step = event.shiftKey ? 30 : 5;
                  const current = videoRef?.current?.currentTime ?? progress;
                  const positions: Record<string, number> = {
                    ArrowLeft: current - step, ArrowDown: current - step,
                    ArrowRight: current + step, ArrowUp: current + step,
                    Home: liveWindow.start, End: liveWindow.target,
                    PageUp: current + 60, PageDown: current - 60,
                  };
                  if (!Object.prototype.hasOwnProperty.call(positions, event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
                  event.preventDefault();
                  onLiveSeek?.(positions[event.key]);
                }}
              />
            )}
            {behindLive ? (
              <Button variant="ghost" size="sm" className={button("live")} aria-label="Go Live" onClick={() => onLiveSeek?.()}>
                {secondsBehind}s behind · Go Live
              </Button>
            ) : <span className="text-xs font-semibold">LIVE</span>}
          </div>
        ) : <SeekBar
          progress={progress}
          duration={duration}
          isPlaying={isPlaying}
          onSeek={onSeek}
          videoRef={videoRef}
          chapters={chapters}
          abLoop={abLoop}
          onSeekHover={onSeekHover}
          seekPreviewThumbnail={seekPreviewThumbnail}
        />}

        {currentChapter && (
          <span className="text-xs text-muted-foreground -mt-0.5">{currentChapter.title}</span>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-1 text-white">
          {/* ── Left: transport + volume + time ─────────────────── */}
          <div className="flex min-w-0 items-center">
            <Tooltip>
              <TooltipTrigger asChild><Button variant="ghost" size="icon" className={button("previous")} aria-label="Previous video" onClick={onPrevious}>{icon("previous", <SkipBack aria-hidden="true" />)}</Button></TooltipTrigger>
              <TooltipContent><p>Previous (P)</p></TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild><Button variant="ghost" size="icon" className={button("play")} aria-label={isPlaying ? "Pause" : "Play"} onClick={onPlayPause}>{isPlaying ? icon("pause", <Pause aria-hidden="true" />) : icon("play", <Play aria-hidden="true" />)}</Button></TooltipTrigger>
              <TooltipContent><p>{isPlaying ? 'Pause' : 'Play'} (Space)</p></TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild><Button variant="ghost" size="icon" className={button("next")} aria-label="Next video" onClick={onNext}>{icon("next", <SkipForward aria-hidden="true" />)}</Button></TooltipTrigger>
              <TooltipContent><p>Next (N)</p></TooltipContent>
            </Tooltip>
            <div className="lb-volume flex items-center gap-2 ml-1">
              <Tooltip>
                <TooltipTrigger asChild><Button variant="ghost" size="icon" className={button("volume")} aria-label={isMuted ? "Unmute" : "Mute"} onClick={onMuteToggle}>{isMuted || volume === 0 ? icon("muted", <VolumeX aria-hidden="true" />) : icon("volume", <Volume2 aria-hidden="true" />)}</Button></TooltipTrigger>
                <TooltipContent><p>{isMuted ? "Unmute" : "Mute"} (M)</p></TooltipContent>
              </Tooltip>
              <Slider
                value={[isMuted ? 0 : volume]}
                max={1}
                step={0.05}
                onValueChange={([val]) => onVolumeChange(val)}
                aria-label="Volume"
                aria-valuetext={percent((isMuted ? 0 : volume) * 100)}
                className="lb-volume-slider w-24"
                trackClassName="h-[3px]"
                thumbClassName="h-3 w-3 border"
              />
            </div>
            <span className="lb-time font-mono text-xs tabular-nums ml-1 text-white/90 whitespace-nowrap">
              {!liveWindow && <>{formattedProgress} <span className="text-white/50">/ {formattedDuration}</span></>}
            </span>
          </div>

          {/* ── Right: audio + subs + speed + gear + chapters + fullscreen ─── */}
          <div className="flex min-w-0 items-center">
            {compact ? (
              <Popover modal onOpenChange={(open) => setMenuOpen("more", open)}>
                <PopoverTrigger asChild><Button variant="ghost" size="icon" className={button("more")} aria-label="More controls">{icon("more", <MoreHorizontal aria-hidden="true" />)}</Button></PopoverTrigger>
                <PopoverContent aria-label="More controls" className="lb-more-controls w-72" align="end">
                  <p className={cn(menuTitle, "pb-1.5 pt-1")}>Playback options</p>
                  <div className="flex flex-col gap-0.5">
                    <Button variant="ghost" onClick={onPrevious}>Previous video</Button>
                    <Button variant="ghost" onClick={onNext}>Next video</Button>
                    <Button variant="ghost" onClick={onMuteToggle}>{isMuted ? "Unmute video" : "Mute video"}</Button>
                    {secondaryControls}
                  </div>
                </PopoverContent>
              </Popover>
            ) : secondaryControls}
            {onTogglePlaylist && <Button variant="ghost" size="icon" className={button("playlist")} onClick={onTogglePlaylist} aria-label={`Playlist (${playlistCount} items)`}>{icon("playlist", <ListVideo aria-hidden="true" />)}</Button>}

            <Tooltip>
              <TooltipTrigger asChild><Button variant="ghost" size="icon" className={button("fullscreen")} disabled={!fullscreenSupported} aria-label={isFullScreen ? "Exit fullscreen" : "Fullscreen"} onClick={onFullScreenToggle}>{isFullScreen ? icon("exit-fullscreen", <Minimize aria-hidden="true" />) : icon("fullscreen", <Maximize aria-hidden="true" />)}</Button></TooltipTrigger>
              <TooltipContent><p>{isFullScreen ? "Exit fullscreen" : "Fullscreen"} (F)</p></TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
});

export default PlayerControls;
