"use client";
import React, { useState, useRef, useEffect, useCallback, useMemo, useSyncExternalStore } from "react";
import type { PlaylistItem, AudioTrack, Subtitle, SubtitleSearchResult } from "@lightbird/core";
import { cn } from "./utils/cn";
import PlayerControls from "./player-controls";
import PlaylistPanel, { type PlaylistSize } from "./playlist-panel";
import { VideoOverlay } from "./video-overlay";
import { GestureFeedback } from "./gesture-feedback";
import { PlayerErrorDisplay } from "./player-error-display";
import { VideoInfoPanel } from "./video-info-panel";
import { ShortcutSettingsDialog } from "./shortcut-settings-dialog";
import { useToast } from "./hooks/use-toast";
import { useSaveVideo } from "./hooks/use-save-video";
import { useDelayed } from "./hooks/use-delayed";
import { SaveVideoButton } from "./save-video-button";
import { BufferingIndicator } from "./buffering-indicator";
import { TorrentLoading } from "./torrent-loading";
import { TorrentStats } from "./torrent-stats";
import { formatSpeed } from "./torrent-format";
import { createVideoPlayer, prepareVideoPlayer, type VideoPlayer } from "@lightbird/core";
import {
  inferMediaSourceType, resolveMediaSourceType,
  type MediaRenewalOptions, type MediaRequestPolicy, type MediaSourceType, type RenewMediaSource,
} from "@lightbird/core/source";
import type { PlaybackDiagnostics } from "@lightbird/core/diagnostics";
import { CaptionSettings } from "@lightbird/core/captions";
import { LOAD_STAGE_TEXT, type LoadState } from "@lightbird/core/load-state";
import {
  useVideoPlayback,
  useVideoFilters,
  useSubtitles,
  usePlaylist,
  useKeyboardShortcuts,
  useFullscreen,
  usePictureInPicture,
  useProgressPersistence,
  useVideoInfo,
  useMediaSession,
  useChapters,
  useMagnet,
  useSeekPreview,
  useABLoop,
  useTouchGestures,
  useHlsQuality,
  useLoadState,
  useSubtitleSearch,
  type FullscreenRequest,
  type ShortcutHandlers,
  type SubtitleSearchRequest,
} from "@lightbird/core/react";
// From the /search entry, not the base one: the base bundle has a size budget
// (issue #54) and this helper is only needed where search is used.
import { fileNameToSearchQuery } from "@lightbird/core/search";
import { isMagnetUri, captureVideoThumbnail, exportVideoFrame, downloadDataUrl, frameExportFilename, describeNativePlaybackError, describePlaybackError, validateFile, type PlaybackErrorDetail, type PlaybackBackend, type PlaybackWarning, loadShortcuts, type ShortcutAction, type ShortcutBinding, ProgressEstimator, hasAcceptedDisclaimer, acceptDisclaimer, FLAG_MAGNET_LINK } from "@lightbird/core";
import { useBooleanFlagValue } from "@openfeature/react-sdk";
import { SubtitleOverlay } from "./subtitle-overlay";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./primitives/alert-dialog";
import { Button } from "./primitives/button";
import { useCompactLayout } from "./hooks/use-compact-layout";
import { useAnnouncer, spokenTime } from "./hooks/use-announcer";
import { useFileDrop } from "./hooks/use-file-drop";
import { useLatestRef } from "./hooks/use-latest-ref";
import { NowPlaying } from "./now-playing";
import type { PlayerIcons } from "./player-icons";
import { OverlayContainer } from "./primitives/overlay-container";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./primitives/dialog";
import { Film, ListVideo, FilePlus, Link as LinkIcon, X } from "lucide-react";

const MAX_RETRIES = 3;
/** Longer than other toasts: a warning explains something and suggests what to do. */
const WARNING_DURATION_MS = 10_000;

/**
 * Shortcuts that work with no video open: the shortcut list and fullscreen.
 * The rest act on the video or move on from it, so without one their keys
 * (Space, the arrow keys, N and P) are left to the page.
 */
const SHORTCUTS_WITHOUT_VIDEO: ReadonlySet<ShortcutAction> = new Set<ShortcutAction>([
  "show-shortcuts",
  "fullscreen",
]);
const NOT_HANDLED = () => false;
const PLAY_BUTTON = '.lb-controls button[aria-label="Play"], .lb-controls button[aria-label="Pause"]';
const ARTWORK_SECONDS = 5;
const NOBODY_REACHABLE_MS = 12_000;
const NOBODY_REACHABLE = {
  title: "Nobody reachable yet",
  description: "Still looking. A browser only reaches people who share through WebTorrent, so many links made for desktop apps find nobody here.",
};

/** What `renderLoading` can show. */
export interface LoadingContent {
  /** What the video waits for, and how far a conversion is. */
  state: LoadState;
  /** The words of the player for it. It announces them itself. */
  text: string;
  /** Stops a video that is being opened, and closes it. Not there for a wait during playback. */
  cancel?: () => void;
}

/** What `renderError` can show. */
export interface ErrorContent {
  /** The player announces its `message` itself. */
  error: PlaybackErrorDetail;
  /** Opens the video again. Not there when that cannot help. */
  retry?: () => void;
  /** Goes on with the next video of the playlist. Not there without one. */
  skip?: () => void;
  /** Takes the error away. */
  dismiss: () => void;
}

/** Props of the drop-in player. Every one is optional. */
export interface LightBirdPlayerProps {
  /** Decorative illustration shown before a video is loaded. */
  emptyStateIcon?: React.ReactNode;
  /** Heading shown before a video is loaded. Defaults to "No video loaded". */
  emptyStateTitle?: React.ReactNode;
  /**
   * Text under the empty state heading. Defaults to "Open a video from your
   * device or paste a stream URL.".
   */
  emptyStateDescription?: React.ReactNode;
  /**
   * Small print under the empty state buttons, shown on wider screens only.
   * Defaults to "You can also drop video and subtitle files here.".
   */
  emptyStateHint?: React.ReactNode;
  /**
   * Keeps the playlist out of the way while no video is open. With an empty
   * playlist the sidebar takes up no space and the compact "Playlist" button
   * is not shown; "Open URL" still opens it. Opening a video brings the
   * sidebar in, and closing the video folds it to its strip, which is hidden
   * again once the last item is removed. Defaults to false.
   */
  hideEmptyPlaylist?: boolean;
  /** Default routing hint for opened URLs. Playlist entries can override it. */
  sourceType?: MediaSourceType;
  /**
   * Headers and credentials for the requests of opened URLs, by origin and kind. Requests that
   * no rule matches keep the browser's defaults. Give it from the start: a later value applies
   * to the requests that follow, and a function in `headers` can return a fresh token each time.
   */
  requests?: MediaRequestPolicy;
  /**
   * Called when the address of an opened URL may have expired. Playback goes on at the address it
   * resolves to. `null` shows the error. `mediaId` is the `id` of the playlist item, which
   * `onCurrentItemChange` also gives.
   */
  renewSource?: RenewMediaSource;
  /**
   * Milliseconds that loading, seeking or buffering takes before the player shows it. Shorter waits
   * pass without a word. 0 shows them at once, `Infinity` never. Errors always show at once.
   * Defaults to 500.
   */
  loadingDelay?: number;
  /**
   * Takes the place of the loading screen and of the notice during playback. It is mounted while a
   * wait shows, in a box over the video. During playback that box lets the pointer through. Magnet
   * links keep their own screen. Do not make the content a live region: the player announces each wait.
   */
  renderLoading?: (content: LoadingContent) => React.ReactNode;
  /** Takes the place of the error screen, from a failure until the viewer retries, skips or dismisses it. */
  renderError?: (content: ErrorContent) => React.ReactNode;
  /** Icons of your own for the control bar, by name. */
  icons?: PlayerIcons;
  /**
   * Called when the viewer wants to enter or leave fullscreen. `preventDefault()` keeps the browser's
   * fullscreen out of it. The page then does it in its own way, and sets `fullscreen`.
   */
  onFullscreenRequest?: (request: FullscreenRequest) => void;
  /**
   * Whether the page makes the player fill the screen right now. The player then shows Exit
   * fullscreen, and Escape asks to leave. Leave it out for the browser's fullscreen.
   */
  fullscreen?: boolean;
  /**
   * Called when the current playlist item changes: a video starts loading,
   * another one is selected, or the video is closed (`null`). Removing the
   * current item from the playlist closes it too. Not called on mount.
   */
  onCurrentItemChange?: (item: PlaylistItem | null) => void;
  /**
   * Records how playback goes, from `@lightbird/core/diagnostics`. Each video becomes a
   * session, and "Video information" shows its numbers and can save them as a file.
   * Give every player its own, and keep the same one between renders.
   * @experimental
   */
  diagnostics?: PlaybackDiagnostics;
}

const LightBirdPlayer = ({
  emptyStateIcon,
  emptyStateTitle = "No video loaded",
  emptyStateDescription = "Open a video from your device or paste a stream URL.",
  emptyStateHint = "You can also drop video and subtitle files here.",
  hideEmptyPlaylist = false,
  sourceType: defaultSourceType,
  requests: requestPolicy,
  renewSource,
  loadingDelay,
  renderLoading,
  renderError,
  icons,
  onFullscreenRequest,
  fullscreen: pageFullscreen,
  onCurrentItemChange,
  diagnostics,
}: LightBirdPlayerProps = {}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const subtitleCanvasRef = useRef<HTMLCanvasElement>(null);
  const [captionSettings] = useState(() => new CaptionSettings());
  /** Whether the viewer's caption style replaces the one that a subtitle brings. */
  const restyle = useSyncExternalStore(
    captionSettings.subscribe, () => captionSettings.getState().preferences.restyle, () => false,
  );
  /** Whether the subtitle that is on is stored as pictures. */
  const pictureSubtitleRef = useRef(false);
  /** Where the player draws styled and picture subtitles, unless the text of styled ones is shown like that of others. */
  const drawnCanvas = useCallback(
    () => captionSettings.getState().preferences.restyle && !pictureSubtitleRef.current ? null : subtitleCanvasRef.current, [captionSettings],
  );
  const diagnosticsRef = useRef(diagnostics);
  useEffect(() => { diagnosticsRef.current = diagnostics; }, [diagnostics]);
  const requestPolicyRef = useLatestRef(requestPolicy);
  const renewSourceRef = useLatestRef(renewSource);
  const containerRef = useRef<HTMLDivElement>(null);
  const compact = useCompactLayout(containerRef);
  const phone = useCompactLayout(containerRef, 640);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const attachContainer = useCallback((element: HTMLDivElement | null) => {
    (containerRef as React.MutableRefObject<HTMLDivElement | null>).current = element;
    setPortalContainer(element);
  }, []);
  const openFileRef = useRef<HTMLInputElement>(null);
  const openVideoButtonRef = useRef<HTMLButtonElement>(null);
  /** True from a keyboard activation of Open video until a pointer is used in the player. */
  const openedFromKeyboardRef = useRef(false);
  const openUrlButtonRef = useRef<HTMLButtonElement>(null);
  const playlistTriggerRef = useRef<HTMLButtonElement>(null);
  const playlistOpenerRef = useRef<HTMLElement | null>(null);
  const surfacePointerType = useRef("");
  const [mobilePlaylistOpen, setMobilePlaylistOpen] = useState(false);
  const [focusUrl, setFocusUrl] = useState(false);
  /** Remember the actual opening control so modal dismissal restores its focus. */
  const openMobilePlaylist = (url = false) => {
    playlistOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFocusUrl(url);
    setMobilePlaylistOpen(true);
  };
  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => {
      document.documentElement.style.setProperty("--lb-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
      document.documentElement.style.setProperty("--lb-viewport-top", `${viewport?.offsetTop ?? 0}px`);
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const playerRef = useRef<VideoPlayer | null>(null);
  // Companion map: preserves external subtitle files for re-loading playlist items
  const subtitleFilesMapRef = useRef<Map<string, File[]>>(new Map());
  const retryCountRef = useRef(0);
  const retrySourceRef = useRef<(() => void) | null>(null);
  const sourceDiscoveryRef = useRef<AbortController | null>(null);
  const playbackBackendRef = useRef<PlaybackBackend>("native");
  /** Items in a row that could not be played, counted by the automatic skip. */
  const failedInARowRef = useRef(0);
  const loadVideoRef = useRef<((index: number) => void) | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamStallDetectorRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isStreamRef = useRef(false);

  const { toast } = useToast();
  const playlist = usePlaylist();
  // Read after an await, where the playlist of the render that started the
  // work may be out of date.
  const playlistRef = useLatestRef(playlist);
  const playback = useVideoPlayback(videoRef);
  const { state: loadState, tracker: loadTracker } = useLoadState(videoRef, { delay: loadingDelay });
  const filters = useVideoFilters(videoRef);
  const subtitles = useSubtitles({
    onError: (msg) => toast({ title: msg, variant: "destructive" }),
    onSuccess: (msg) => toast({ title: msg }),
  });
  const subtitleSearch = useSubtitleSearch({
    onError: (msg) => toast({ title: msg, variant: "destructive" }),
    onSuccess: (msg) => toast({ title: msg }),
  });
  const fullscreen = useFullscreen(containerRef, { onRequest: onFullscreenRequest, fullscreen: pageFullscreen });
  const pip = usePictureInPicture(videoRef);
  const seekPreview = useSeekPreview(videoRef);
  const abLoop = useABLoop(videoRef);
  const seekTo = useCallback((time: number): number | null => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(time)) return null;
    const player = playerRef.current;
    const live = player?.getLiveWindow?.();
    if (live) {
      if (!live.canSeek || !player?.seekLive) return null;
      player.seekLive(time);
    } else {
      playback.seek(time);
    }
    return video.currentTime;
  }, [playback.seek]);
  const gestures = useTouchGestures(videoRef, {
    seekBy: (seconds) => {
      const el = videoRef.current;
      if (el) seekTo(el.currentTime + seconds);
    },
    getVolume: () => videoRef.current?.volume ?? 1,
    setVolume: (v) => playback.setVolume(v),
    getBrightness: () => filters.filters.brightness / 200,
    setBrightness: (v) =>
      filters.setFilters({ ...filters.filters, brightness: Math.round(v * 200) }),
  });
  const { metadata: videoMetadata, enrichMetadata } = useVideoInfo(videoRef, playlist.currentItem?.file ?? null);
  const { qualityLevels, currentLevel: currentQualityLevel, requestedLevel: requestedQualityLevel, setLevel: setQualityLevel } = useHlsQuality(playerRef);
  useProgressPersistence(videoRef, playlist.currentItem?.name ?? null);
  const { chapters, currentChapter, goToChapter } = useChapters(videoRef, playerRef);
  // Default to enabled: the feature shows unless Unleash explicitly turns it off.
  const magnetLinkEnabled = useBooleanFlagValue(FLAG_MAGNET_LINK, true);
  const magnet = useMagnet();
  const { saving, saveVideo, stopSaving } = useSaveVideo(magnet.saveFile);
  const [disclaimerPendingUri, setDisclaimerPendingUri] = useState<string | null>(null);

  const [shortcuts, setShortcuts] = useState<ShortcutBinding[]>(() => loadShortcuts());
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [showShortcutsDialog, setShowShortcutsDialog] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  const progressEstimatorRef = useRef<ProgressEstimator | null>(null);
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [streamSubtitles, setStreamSubtitles] = useState<Subtitle[]>([]);
  const [activeStreamSubtitle, setActiveStreamSubtitle] = useState("-1");
  const [activeAudioTrack, setActiveAudioTrack] = useState("0");
  /** Set while a file opens that may have to be converted first. */
  const [mayProcess, setMayProcess] = useState(false);
  const [processingEta, setProcessingEta] = useState<number | null>(null);
  const [processingThroughput, setProcessingThroughput] = useState<number | null>(null);
  const [mediaThumbnail, setMediaThumbnail] = useState<string | null>(null);
  const [tracksLoading, setTracksLoading] = useState(false);

  // Refs that hold the latest of these callbacks so keyboard handlers
  // (declared before the callbacks are defined) can still invoke them.
  const abLoopCycleRef = useRef<() => void>(() => {});

  // Shortcuts act without moving focus, so each one says what it did in a
  // polite live region. Buttons and sliders already speak for themselves.
  const { message: announcement, announce } = useAnnouncer();

  // Fullscreen can be refused, so the shortcut only asks for an announcement.
  // The effect makes it once the browser reports the change.
  const announceFullscreenRef = useRef(false);
  useEffect(() => {
    if (!announceFullscreenRef.current) return;
    announceFullscreenRef.current = false;
    announce(fullscreen.isFullscreen ? "Fullscreen" : "Exited fullscreen");
  }, [fullscreen.isFullscreen, announce]);

  const shortcutHandlers = useMemo(() => {
    const seekBy = (seconds: number) => {
      const el = videoRef.current;
      if (!el) return;
      const target = seekTo(el.currentTime + seconds);
      if (target === null) return;
      announce(`${seconds > 0 ? "Forward" : "Back"} to ${spokenTime(target)}`);
    };
    const changeVolume = (delta: number) => {
      const el = videoRef.current;
      if (!el) return;
      const next = Math.max(0, Math.min(1, el.volume + delta));
      playback.setVolume(next);
      announce(`Volume ${Math.round(next * 100)}%`);
    };
    return {
    // The Play button uses this too. VoiceOver does not read a focused
    // button's new name, so without the announcement pressing it is silent.
    'play-pause': () => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) {
        // play() rejects for an unplayable source. Say "Playing" only once it starts.
        void Promise.resolve(el.play()).then(() => announce("Playing"), () => {});
      } else {
        el.pause();
        announce("Paused");
      }
    },
    'seek-forward-5': () => seekBy(5),
    'seek-backward-5': () => seekBy(-5),
    'seek-forward-30': () => seekBy(30),
    'seek-backward-30': () => seekBy(-30),
    'volume-up': () => changeVolume(0.05),
    'volume-down': () => changeVolume(-0.05),
    'mute': () => {
      const el = videoRef.current;
      if (el) announce(el.muted ? "Unmuted" : "Muted");
      playback.toggleMute();
    },
    'fullscreen': () => {
      announceFullscreenRef.current = true;
      fullscreen.toggle();
    },
    // Through refs: these handlers are built once for many renders, and the
    // step to the next item depends on the playlist of the latest one.
    'next-item': () => handleNextRef.current(),
    'prev-item': () => handlePreviousRef.current(),
    'screenshot': () => captureScreenshot(),
    'show-shortcuts': () => setShowShortcutsHelp((v: boolean) => !v),
    'next-chapter': () => {
      const el = videoRef.current;
      if (!el || chapters.length === 0) return;
      const next = chapters.find((c) => c.startTime > el.currentTime);
      if (next) {
        el.currentTime = next.startTime;
        announce(`Chapter: ${next.title}`);
      }
    },
    'prev-chapter': () => {
      const el = videoRef.current;
      if (!el || chapters.length === 0) return;
      const cur = currentChapter;
      if (!cur) return;
      // If we're more than 3s into the current chapter, restart it
      if (el.currentTime > cur.startTime + 3) {
        el.currentTime = cur.startTime;
        announce(`Chapter: ${cur.title}`);
      } else {
        const prev = chapters[cur.index - 1];
        if (prev) {
          el.currentTime = prev.startTime;
          announce(`Chapter: ${prev.title}`);
        }
      }
    },
    'frame-step-forward': () => { playback.frameStep('forward'); announce("Next frame"); },
    'frame-step-backward': () => { playback.frameStep('backward'); announce("Previous frame"); },
    'loop-toggle': () => { announce(playback.loop ? "Loop off" : "Loop on"); playback.toggleLoop(); },
    'ab-loop-cycle': () => abLoopCycleRef.current(),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seekTo, playback.setVolume, playback.toggleMute, playback.frameStep, playback.toggleLoop, playback.loop, fullscreen.toggle, chapters, currentChapter, announce]);

  const handleFullscreenButton = useCallback(() => {
    // Its new name says it. A shortcut before it may have been refused.
    announceFullscreenRef.current = false;
    fullscreen.toggle();
  }, [fullscreen.toggle]);

  const hasVideo = Boolean(playlist.currentItem);
  const activeShortcutHandlers = useMemo<ShortcutHandlers>(() => {
    if (hasVideo) return shortcutHandlers;
    const idle: ShortcutHandlers = {};
    for (const action of Object.keys(shortcutHandlers) as ShortcutAction[]) {
      idle[action] = SHORTCUTS_WITHOUT_VIDEO.has(action) ? shortcutHandlers[action] : NOT_HANDLED;
    }
    return idle;
  }, [hasVideo, shortcutHandlers]);

  // Scoped to the player, so a focused button, link or scrollable region
  // elsewhere on the host page keeps its own keys.
  useKeyboardShortcuts(shortcuts, activeShortcutHandlers, { scope: containerRef });

  const stallRecoveryRef = useRef<(() => void) | null>(null);
  const cancelStallRecovery = () => {
    if (!stallRecoveryRef.current) return;
    videoRef.current?.removeEventListener("canplay", stallRecoveryRef.current);
    stallRecoveryRef.current = null;
  };

  const stopStallDetection = () => {
    if (streamStallDetectorRef.current) {
      clearInterval(streamStallDetectorRef.current);
      streamStallDetectorRef.current = null;
    }
    // A reload that is still waiting to resume belongs to the stream that
    // stalled. Left in place, it would start the next video at that position.
    cancelStallRecovery();
  };

  const startStallDetection = () => {
    stopStallDetection();
    let lastTime = -1;
    streamStallDetectorRef.current = setInterval(() => {
      const el = videoRef.current;
      if (!el) return;
      // The host is being asked for a new address, which the same one would get in the way of.
      if (el.error && renewSourceRef.current) return;
      const current = el.currentTime;
      if (!el.paused && current === lastTime) {
        // Stream appears stalled — attempt reload from current position
        const resumeAt = current;
        cancelStallRecovery();
        const resume = () => {
          stallRecoveryRef.current = null;
          el.currentTime = resumeAt;
          el.play().catch(() => {});
        };
        stallRecoveryRef.current = resume;
        el.load();
        el.addEventListener("canplay", resume, { once: true });
      }
      lastTime = current;
    }, 5000);
  };

  // Counts video transitions. Declared here because loadVideo() below bumps it
  // synchronously; see the effect further down for why a counter and not an id.
  const selectionRef = useRef(0);
  const audioSwitchRef = useRef(0);

  const clearRetryTimer = () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  const [playlistOpen, setPlaylistOpen] = useState(!hideEmptyPlaylist);
  const [playlistPinned, setPlaylistPinned] = useState(false);
  const [playlistSize, setPlaylistSize] = useState<PlaylistSize>("md");
  // Tracks whether the sidebar was auto-hidden due to playback (vs. user action)
  const wasAutoHiddenRef = useRef(false);

  /**
   * Lets go of the active player and of anything it is still loading. Every
   * path that closes or replaces a video comes through here, so a load that is
   * left behind cannot hold on to the loading screen.
   */
  const releasePlayer = useCallback(() => {
    // Closing and failing end the session with their own reason first.
    diagnosticsRef.current?.end("replaced");
    const player = playerRef.current;
    sourceDiscoveryRef.current?.abort();
    sourceDiscoveryRef.current = null;
    clearRetryTimer();
    retrySourceRef.current = null;
    playbackBackendRef.current = "native";
    playerRef.current = null;
    // Cancelling first keeps a file that is still being converted from
    // falling back to plain playback when it is destroyed.
    player?.cancel?.();
    player?.destroy();
    setStreamSubtitles([]);
    setActiveStreamSubtitle("-1");
    setTracksLoading(false);
  }, []);

  const warningToastRef = useRef<ReturnType<typeof toast> | null>(null);
  /** The player also reports `null` when it is destroyed, so a message does not outlive its video. */
  const showWarning = useCallback((warning: PlaybackWarning | null) => {
    warningToastRef.current?.dismiss();
    warningToastRef.current = warning && toast({
      title: warning.code === "audio_unsupported" ? "No sound" : "Playback is slow",
      description: warning.message,
      duration: WARNING_DURATION_MS,
    });
  }, [toast]);

  const showUnrecoverableError = useCallback((error: PlaybackErrorDetail) => {
    loadTracker.fail(error);
    failedInARowRef.current += 1;
    const { currentIndex, playlist: items } = playlistRef.current;
    if (currentIndex === null || items.length <= 1) return;
    // Try each item once without looping through a playlist of unplayable items.
    if (failedInARowRef.current < items.length) {
      toast({ title: "Skipping unplayable file", description: error.message });
      loadVideoRef.current?.((currentIndex + 1) % items.length);
    } else if (failedInARowRef.current === items.length) {
      toast({
        title: "No item in the playlist could be played",
        description: "Skipping has stopped.",
        variant: "destructive",
      });
    }
  }, [loadTracker, playlistRef, toast]);

  const processFile = useCallback(async function loadFile(file: File, subtitleFiles: File[] = []) {
    // The loading screen covers the video that was open. Paused here, it does
    // not play on with sound while the file loads.
    if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
    releasePlayer();
    loadTracker.start();
    const backend = inferMediaSourceType(file) === "mkv" ? "mkv" : "native";
    playbackBackendRef.current = backend;
    setMayProcess(backend === "mkv");
    progressEstimatorRef.current = new ProgressEstimator(file.size);
    setProcessingEta(null);
    setProcessingThroughput(null);
    retryCountRef.current = 0;
    isStreamRef.current = false;
    stopStallDetection();
    let processingError: PlaybackErrorDetail | undefined;
    let player: VideoPlayer | undefined;
    try {
      subtitles.reset();
      player = createVideoPlayer(file, subtitleFiles, (progress) => {
        if (!player || playerRef.current !== player) return;
        progressEstimatorRef.current?.update(progress);
        const est = progressEstimatorRef.current?.getEstimate();

        loadTracker.setProgress(progress);
        if (progress < 1) {
          setProcessingEta(est?.etaSeconds ?? null);
          setProcessingThroughput(est && est.speedMBps > 0 ? est.speedMBps : null);
        }
      });
      playerRef.current = player;
      player.onPlaybackWarning?.(showWarning);
      player.setSubtitleCanvas?.(drawnCanvas());
      if (!videoRef.current) throw new Error("Video element not available");
      diagnosticsRef.current?.start(videoRef.current, { player, backend });
      await player.initialize(videoRef.current);
      if (playerRef.current !== player) return;
      subtitles.initManager(videoRef.current);
      subtitles.importSubtitles(player.getSubtitles());
      const openedPlayer = player;
      // An MP4 file lists the subtitles inside it later on.
      player.onMetadataChange?.(() => {
        if (playerRef.current === openedPlayer) subtitles.importSubtitles(openedPlayer.getSubtitles());
      });
      const newAudioTracks = player.getAudioTracks();
      setAudioTracks(newAudioTracks);
      setActiveAudioTrack(player.getActiveAudioTrackId?.() ?? newAudioTracks[0]?.id ?? "0");

      // On the MKV native path the probe runs after initialize() returns.
      // Show a small loader on the audio/subtitle buttons while it's in flight.
      if (player.tracksReady) {
        const probingPlayer = player;
        setTracksLoading(true);
        player.tracksReady.then(() => {
          if (playerRef.current !== probingPlayer) return;
          subtitles.importSubtitles(probingPlayer.getSubtitles());
          const updatedTracks = probingPlayer.getAudioTracks();
          setAudioTracks(updatedTracks);
          setActiveAudioTrack(probingPlayer.getActiveAudioTrackId?.() ?? updatedTracks[0]?.id ?? "0");
          setTracksLoading(false);
        }).catch(() => {
          if (playerRef.current === player) setTracksLoading(false);
        });
      }
    } catch (error) {
      if (player && playerRef.current !== player) return;
      processingError = describePlaybackError(error, "decode", backend);
      diagnosticsRef.current?.recordError(processingError);
      diagnosticsRef.current?.end(processingError.code === "aborted" ? "closed" : "failed");
      releasePlayer();
      if (processingError.code === "aborted") {
        loadTracker.reset();
        return;
      }
      if (processingError.code === "unknown") {
        const message = "The video file could not be processed.";
        processingError = { ...processingError, message, recoverable: false, retryable: false };
        if (playlistRef.current.playlist.length <= 1) {
          toast({ title: "Failed to process video", description: message, variant: "destructive" });
        }
      }
      retrySourceRef.current = () => { void loadFile(file, subtitleFiles); };
    }
    progressEstimatorRef.current = null;
    setProcessingEta(null);
    setProcessingThroughput(null);
    if (!processingError) loadTracker.attached();
    else if (processingError.recoverable) loadTracker.fail(processingError);
    else showUnrecoverableError(processingError);
  }, [loadTracker, playlistRef, releasePlayer, showUnrecoverableError, showWarning, subtitles, toast]);

  /**
   * Plays a stream URL in the video element. Every stream starts here: one
   * picked from the playlist, and one that is added while nothing is open.
   */
  const startStream = useCallback(function loadStream(url: string, sourceType = defaultSourceType, mediaId?: string) {
    // An error of the video that was open, and its pending retry, end with it.
    clearRetryTimer();
    retryCountRef.current = 0;
    releasePlayer();
    loadTracker.start();
    setMayProcess(false);
    subtitles.reset();
    setAudioTracks([]);
    setActiveAudioTrack("0");
    isStreamRef.current = true;
    stopStallDetection();
    const el = videoRef.current;
    if (!el) return;
    subtitles.initManager(el);
    const torrentPlayer = magnet.createPlayer(url);
    if (torrentPlayer) {
      // Without stall detection: a reload would drop what a slow torrent has buffered.
      playerRef.current = torrentPlayer;
      torrentPlayer.onPlaybackWarning?.(showWarning);
      torrentPlayer.setSubtitleCanvas?.(drawnCanvas());
      const isOpen = () => playerRef.current === torrentPlayer;
      const showTracks = () => {
        if (!isOpen()) return;
        subtitles.importSubtitles(torrentPlayer.getSubtitles());
        setAudioTracks(torrentPlayer.getAudioTracks());
        setActiveAudioTrack(torrentPlayer.getActiveAudioTrackId?.() ?? "0");
      };
      torrentPlayer.onMetadataChange?.(showTracks);
      setTracksLoading(true);
      diagnosticsRef.current?.start(el, { player: torrentPlayer, network: true });
      void (async () => {
        await torrentPlayer.initialize(el);
        if (isOpen()) loadTracker.attached();
        // The viewer has waited for this video, so it starts by itself where the browser allows it.
        void el.play()?.catch(() => {});
        await torrentPlayer.tracksReady;
        if (!isOpen()) return;
        showTracks();
        setTracksLoading(false);
        for await (const file of torrentPlayer.getSubtitleFiles?.() ?? []) {
          if (!isOpen()) return;
          await subtitles.addSubtitleFiles([file], { quiet: true });
        }
      })();
      return;
    }
    const load = new AbortController();
    sourceDiscoveryRef.current = load;
    const fail = (error: PlaybackErrorDetail) => {
      if (error.code === "aborted") return;
      stopStallDetection();
      diagnosticsRef.current?.recordError(error);
      diagnosticsRef.current?.end("failed");
      releasePlayer();
      retrySourceRef.current = () => loadStream(url, sourceType, mediaId);
      if (error.recoverable) loadTracker.fail(error);
      else showUnrecoverableError(error);
    };
    // A view of the prop, so that a stream that is playing uses the latest value.
    const requests = requestPolicyRef.current && {
      get rules() { return requestPolicyRef.current?.rules ?? []; },
    };
    const renewal: MediaRenewalOptions | undefined = renewSourceRef.current && {
      mediaId,
      renewSource: (request) => renewSourceRef.current?.(request) ?? null,
    };
    /** What the host set up for the requests of this URL. Without it, the browser's defaults apply. */
    const access = (requests || renewal) && { requests, ...renewal };
    /** Ends the video that was open, which would play on until the new one is ready. */
    const clearVideo = () => {
      if (!el.hasAttribute("src")) return;
      el.removeAttribute("src");
      el.load();
    };
    const startNative = () => {
      // The policy is read first, and can refuse the video.
      if (access) clearVideo();
      startStallDetection();
      const player = createVideoPlayer(url, [], undefined, { type: "native", ...access });
      playerRef.current = player;
      player.onPlaybackWarning?.(showWarning);
      diagnosticsRef.current?.start(el, { player, network: true });
      player.onPlaybackError?.((error) => {
        if (playerRef.current === player) fail(error);
      });
      player.initialize(el).then(() => {
        if (playerRef.current === player) loadTracker.attached();
      }, (error) => {
        if (playerRef.current === player) fail(describePlaybackError(error, "source", "native"));
      });
    };
    const startEngine = (player: VideoPlayer, type: "hls" | "dash" | "mkv") => {
      if (load.signal.aborted) {
        player.destroy();
        return;
      }
      playerRef.current = player;
      playbackBackendRef.current = type;
      retrySourceRef.current = () => loadStream(url, sourceType, mediaId);
      const reportError = (error: PlaybackErrorDetail) => {
        if (playerRef.current === player) fail(error);
      };
      player.onPlaybackError?.(reportError);
      player.onPlaybackWarning?.(showWarning);
      player.setSubtitleCanvas?.(drawnCanvas());
      // An MKV that had to be downloaded first plays from a file, so the network has no part in its stalls.
      diagnosticsRef.current?.start(el, { player, backend: type, network: type !== "mkv" || !!player.renew });
      player
        .initialize(el)
        .then(() => {
          if (playerRef.current !== player) return;
          loadTracker.attached();
          const refresh = () => {
            if (playerRef.current !== player) return;
            enrichMetadata(player.getMetadata?.() ?? {});
            if (type !== "mkv") {
              setStreamSubtitles(player.getSubtitles());
              setActiveStreamSubtitle(player.getActiveSubtitleTrackId?.() ?? "-1");
            } else {
              subtitles.importSubtitles(player.getSubtitles());
            }
            const tracks = player.getAudioTracks();
            setAudioTracks(tracks);
            // A manifest update can drop or renumber the old track, and the engine
            // picks the replacement. Show its choice. Without one, keep the
            // previous selection while it is still listed.
            const engineTrack = player.getActiveAudioTrackId?.();
            setActiveAudioTrack((prev) =>
              [engineTrack, prev].find((id) => tracks.some((track) => track.id === id))
                ?? tracks[0]?.id ?? "0");
          };
          // Re-enrich on manifest parse, quality switch, and audio updates.
          player.onMetadataChange?.(refresh);
          if (type === "mkv") {
            void player.tracksReady?.then(refresh).catch(() => {});
          }
          refresh();
        })
        .catch((error) => {
          reportError(describePlaybackError(error, type === "mkv" ? "decode" : "manifest", type));
        });
    };
    const route = (type: MediaSourceType) => {
      if (load.signal.aborted) return;
      if (type === "hls" || type === "dash") {
        const player = inferMediaSourceType(url) === type && !access
          ? createVideoPlayer(url) : createVideoPlayer(url, [], undefined, { type, ...access });
        startEngine(player, type);
      } else if (type === "mkv") {
        // Some servers only send a whole file, which is downloaded first.
        clearVideo();
        void prepareVideoPlayer(url, { type, signal: load.signal, ...access })
          .then(player => startEngine(player, type))
          .catch(error => {
            if (load.signal.aborted) return;
            const detail = describePlaybackError(error, "source", type);
            if (detail.code !== "unavailable" || detail.httpStatus !== undefined) {
              diagnosticsRef.current?.start(el, { backend: type, network: true });
              fail(detail);
              return;
            }
            // No response to read, as from a server without CORS headers. The video
            // element may still play such a URL.
            startNative();
          });
      } else {
        startNative();
      }
    };
    const inferred = inferMediaSourceType(url, sourceType);
    if (inferred) route(inferred);
    else {
      clearVideo();
      void resolveMediaSourceType(url, { signal: load.signal, requests }).then(route, (error) => {
        if (load.signal.aborted) return;
        diagnosticsRef.current?.start(el, { network: true });
        fail(describePlaybackError(error, "source", "native"));
      });
    }
  }, [loadTracker, releasePlayer, subtitles, enrichMetadata, magnet.createPlayer, showUnrecoverableError, showWarning, defaultSourceType, requestPolicyRef, renewSourceRef]);

  const loadVideo = useCallback((index: number) => {
    const item = playlist.playlist[index];
    if (!item) return;
    // Invalidate before the transition, not after it commits — see the
    // selectionRef declaration below. This is the only path that moves between
    // two items; the other selectItem() calls all run with nothing playing.
    selectionRef.current += 1;
    playlist.selectItem(index);
    clearRetryTimer();
    retryCountRef.current = 0;
    if (item.type === "stream") {
      startStream(item.url, item.sourceType, item.id);
    } else if (item.file) {
      isStreamRef.current = false;
      stopStallDetection();
      const subs = subtitleFilesMapRef.current.get(item.name) ?? [];
      processFile(item.file, subs);
    }
  }, [playlist.playlist, playlist.selectItem, processFile, startStream]);

  useEffect(() => {
    loadVideoRef.current = loadVideo;
  }, [loadVideo]);

  const handleSkipToNext = useCallback(() => {
    clearRetryTimer();
    failedInARowRef.current = 0;
    if (playlist.currentIndex !== null && playlist.playlist.length > 1) {
      loadVideo((playlist.currentIndex + 1) % playlist.playlist.length);
    } else {
      loadTracker.reset();
    }
  }, [loadTracker, playlist.currentIndex, playlist.playlist.length, loadVideo]);

  const handleRetry = useCallback(() => {
    clearRetryTimer();
    retryCountRef.current = 0;
    failedInARowRef.current = 0;
    if (retrySourceRef.current) {
      retrySourceRef.current();
      return;
    }
    videoRef.current?.load();
    loadTracker.start();
    loadTracker.attached();
  }, [loadTracker]);

  const handleDismissError = useCallback(() => {
    loadTracker.reset();
    clearRetryTimer();
  }, [loadTracker]);

  // Handle video errors
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onError = () => {
      const backend = playbackBackendRef.current;
      // The players of streams own the errors of the browser and the engine for their session.
      if (backend === "hls" || backend === "dash") return;
      const parsed = el.error
        ? describeNativePlaybackError(el.error, backend)
        : describePlaybackError(null, "playback", backend);
      if (parsed.code === "aborted") return;
      clearRetryTimer();
      if (!parsed.recoverable) {
        showUnrecoverableError(parsed);
        return;
      }
      loadTracker.fail(parsed);

      if (parsed.retryable && retryCountRef.current < MAX_RETRIES) {
        const delay = Math.pow(2, retryCountRef.current) * 1000;
        retryTimerRef.current = setTimeout(() => {
          retryCountRef.current += 1;
          el.load();
        }, delay);
      }
    };
    const onLoadedData = () => { failedInARowRef.current = 0; };
    el.addEventListener("error", onError);
    el.addEventListener("loadeddata", onLoadedData);
    return () => {
      el.removeEventListener("error", onError);
      el.removeEventListener("loadeddata", onLoadedData);
    };
  }, [loadTracker, showUnrecoverableError]);

  // Handle video ended: loop or advance playlist
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onEnded = () => {
      if (playback.loop) {
        el.currentTime = 0;
        el.play().catch(() => {});
      } else if (playlist.currentIndex !== null && playlist.playlist.length > 1) {
        loadVideo((playlist.currentIndex + 1) % playlist.playlist.length);
      }
    };
    el.addEventListener("ended", onEnded);
    return () => el.removeEventListener("ended", onEnded);
  }, [playback.loop, playlist.currentIndex, playlist.playlist.length, loadVideo]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      diagnosticsRef.current?.end();
      sourceDiscoveryRef.current?.abort();
      const player = playerRef.current;
      playerRef.current = null;
      player?.destroy();
      clearRetryTimer();
      stopStallDetection();
    };
  }, []);

  // Capture thumbnail for media session artwork, scoped to the current playlist item
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !playlist.currentItem) {
      setMediaThumbnail(null);
      return;
    }
    setMediaThumbnail(null);
    let cancelled = false;
    const capture = (atSeconds?: null) => {
      void captureVideoThumbnail(el, atSeconds).then((dataUrl) => {
        if (!cancelled) setMediaThumbnail(dataUrl);
      });
    };
    const isTorrent = playlist.currentItem.source === "torrent";
    const stop = new AbortController();
    const onEvent = ({ type }: Event) => {
      // A seek would make a torrent download that part first. In a file that plays piece by piece it can
      // take long enough to get in the way of the viewer. So their picture is taken in passing.
      const inPassing = isTorrent || playerRef.current?.getPlaybackPath?.()?.engine === "incremental";
      if (inPassing ? el.currentTime < ARTWORK_SECONDS || el.seeking : type !== "loadeddata") return;
      // Once. A file can load again while it plays, and the seek would disturb it.
      stop.abort();
      capture(inPassing ? null : undefined);
    };
    // Before the other listeners, so that the load state counts the seek as part of opening the video.
    for (const event of ["loadeddata", "timeupdate"]) {
      el.addEventListener(event, onEvent, { capture: true, signal: stop.signal });
    }
    return () => {
      cancelled = true;
      stop.abort();
    };
  }, [playlist.currentItem]);

  // Auto-hide the playlist sidebar when playing (unless pinned); restore when paused
  useEffect(() => {
    if (compact) return;
    if (playback.isPlaying) {
      if (!playlistPinned) {
        setPlaylistOpen((current: boolean) => {
          if (current) wasAutoHiddenRef.current = true;
          return current ? false : current;
        });
      }
    } else if (wasAutoHiddenRef.current) {
      setPlaylistOpen(true);
      wasAutoHiddenRef.current = false;
    }
  }, [playback.isPlaying, playlistPinned, compact]);

  // "Open URL" asks for the URL field for one opening of the playlist. Once
  // the playlist closes the request is over, so a sidebar that returns on
  // pause, or that opens for the first item, leaves focus where it is.
  const playlistShown = compact ? mobilePlaylistOpen : playlistOpen;
  useEffect(() => {
    if (!playlistShown) setFocusUrl(false);
  }, [playlistShown]);
  // The sidebar focuses the field in its own effect, which runs before this
  // one. Dropping the request then lets a second press of "Open URL" ask
  // again. The sheet of a narrow player needs the request until it has opened.
  useEffect(() => {
    if (focusUrl && !compact && playlistOpen) setFocusUrl(false);
  }, [focusUrl, compact, playlistOpen]);

  // With hideEmptyPlaylist the sidebar follows the video: it opens when a
  // video opens and folds to its strip when the video is closed. An empty
  // playlist hides it completely.
  const playlistEmpty = playlist.playlist.length === 0;
  const showPlaylistTrigger = !(hideEmptyPlaylist && playlistEmpty);
  useEffect(() => {
    if (!hideEmptyPlaylist) return;
    // A sidebar that playback folded away stays folded once the video is closed.
    wasAutoHiddenRef.current = false;
    setPlaylistOpen(hasVideo);
  }, [hideEmptyPlaylist, hasVideo]);

  // Set from the moment an added file is opened until the selection has rendered.
  const openingRef = useRef(false);
  useEffect(() => { openingRef.current = false; }, [playlist.currentIndex]);

  /**
   * Opens an added file if no video is open. Adding waits for each file's
   * length, so two additions can finish in either order: the playlist is read
   * as it is now, and the item is found by its id.
   */
  const openAddedFile = useCallback(async (item: PlaylistItem, file: File, subtitleFiles?: File[]) => {
    const now = playlistRef.current;
    if (openingRef.current || now.currentIndex !== null) return;
    openingRef.current = true;
    const index = now.playlist.findIndex(({ id }) => id === item.id);
    // Not rendered yet: it was appended last.
    now.selectItem(index === -1 ? now.playlist.length : index);
    await processFile(file, subtitleFiles);
  }, [playlistRef, processFile]);

  /** `onAdded` receives the number of videos added, before the first one starts loading. */
  const handleFileChange = async (files: FileList, onAdded?: (videoCount: number) => void) => {
    const { videoFiles, subtitleFiles } = playlist.parseFiles(files);
    if (videoFiles.length === 0) return;

    const validVideoFiles: File[] = [];
    for (const file of videoFiles) {
      const validation = validateFile(file);
      if (!validation.valid) {
        toast({ title: "Cannot load file", description: validation.reason, variant: "destructive" });
      } else {
        validVideoFiles.push(file);
      }
    }
    if (validVideoFiles.length === 0) return;

    if (subtitleFiles.length > 0) {
      subtitleFilesMapRef.current.set(validVideoFiles[0].name, subtitleFiles);
    }

    const [added] = await playlist.addFiles(validVideoFiles);
    onAdded?.(validVideoFiles.length);

    // If no video is open, the first added file is opened. It does not start
    // playing on its own.
    await openAddedFile(added, validVideoFiles[0], subtitleFiles);
  };

  // A drop leaves focus where it was. A link or button elsewhere on the page
  // that holds it from an earlier click would keep every key for itself, so
  // the player lets that focus go when it takes the dropped files. The
  // shortcuts then work as they do after Open video.
  const releaseFocusOutsidePlayer = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !containerRef.current?.contains(active)) {
      active.blur();
    }
  };

  // Dropped files take the same path as files from the picker. Subtitles
  // dropped on their own go to the video that is already loaded.
  const handleFileDrop = (files: FileList) => {
    const { videoFiles, subtitleFiles } = playlist.parseFiles(files);
    // A drop is made with the pointer, whatever opened the file picker before it.
    openedFromKeyboardRef.current = false;
    if (videoFiles.length > 0) {
      releaseFocusOutsidePlayer();
      if (compact) setMobilePlaylistOpen(false);
      void handleFileChange(files, (count) => announce(`Added ${count} ${count === 1 ? "video" : "videos"}`));
    } else if (subtitleFiles.length === 0) {
      toast({ title: "Cannot open these files", description: "Drop video or subtitle files.", variant: "destructive" });
    } else if (subtitles.managerRef.current) {
      releaseFocusOutsidePlayer();
      void subtitles.addSubtitleFiles(subtitleFiles);
    } else {
      toast({
        title: "Cannot add subtitles",
        description: playlist.currentItem
          ? "Subtitles can be added once the video has loaded."
          : "Open a video first, then drop its subtitles.",
        variant: "destructive",
      });
    }
  };
  const { isDraggingFiles, dropZoneProps } = useFileDrop<HTMLDivElement>(handleFileDrop);

  const handleFolderFilesAdded = useCallback(
    async (files: File[]) => {
      const [added] = await playlist.addFiles(files);
      if (added) await openAddedFile(added, files[0]);
    },
    [playlist, openAddedFile]
  );

  const handleReorder = useCallback(
    (newPlaylist: PlaylistItem[]) => {
      playlist.reorderItems(newPlaylist);
    },
    [playlist]
  );

  const handleImportM3U = useCallback(
    (items: Omit<PlaylistItem, "id">[]) => {
      const added = items.map((item) => ({ ...item, id: crypto.randomUUID() }));
      added.forEach((item) => playlist.appendItem(item));
      // With nothing open, the first imported stream starts. The imported
      // items follow the ones that were already in the playlist.
      const firstStream = items.findIndex((i) => i.type === "stream");
      if (playlist.currentIndex === null && firstStream !== -1) {
        playlist.selectItem(playlist.playlist.length + firstStream);
        startStream(added[firstStream].url, added[firstStream].sourceType, added[firstStream].id);
      }
    },
    [playlist, startStream]
  );

  const handleAddStream = useCallback((url: string, name?: string) => {
    const newIndex = playlist.playlist.length;
    const newItem: PlaylistItem = {
      id: crypto.randomUUID(),
      name: name || `Stream ${newIndex + 1}`,
      url,
      type: "stream",
    };
    playlist.appendItem(newItem);
    if (playlist.currentIndex === null) {
      playlist.selectItem(newIndex);
      startStream(url, undefined, newItem.id);
    }
  }, [playlist, startStream]);

  /**
   * Puts the files of the torrent that is alive in the place of the torrent
   * items in the playlist. Only one torrent is alive at a time, and the items
   * of a stopped one cannot play. The first new file starts when nothing is
   * open, or when the open video belonged to the torrent that was replaced.
   */
  const replaceTorrentItems = useCallback((items: PlaylistItem[]) => {
    const now = playlistRef.current;
    const kept = now.playlist.filter((item) => item.source !== "torrent");
    if (items.length === 0 && kept.length === now.playlist.length) return;
    const currentWasTorrent = now.currentItem?.source === "torrent";
    // Keeps the current index on the item that is open if it moved up.
    now.reorderItems([...kept, ...items]);
    if (now.currentIndex !== null && !currentWasTorrent) return;
    if (items.length > 0) {
      now.selectItem(kept.length);
      startStream(items[0].url);
    } else if (currentWasTorrent) {
      now.setCurrentIndex(null);
    }
  }, [playlistRef, startStream]);

  const resetSubtitles = subtitles.reset;
  /** Stops and releases everything that belonged to the video that was current. */
  const unloadVideo = useCallback(() => {
    clearRetryTimer();
    retryCountRef.current = 0;
    failedInARowRef.current = 0;
    stopStallDetection();
    isStreamRef.current = false;
    diagnosticsRef.current?.end("closed");
    releasePlayer();
    resetSubtitles();
    setAudioTracks([]);
    setActiveAudioTrack("0");
    loadTracker.reset();
    const el = videoRef.current;
    if (!el) return;
    // A video in picture-in-picture keeps its window when it is emptied.
    if (document.pictureInPictureElement === el) void document.exitPictureInPicture().catch(() => {});
    if (el.hasAttribute("src")) {
      el.removeAttribute("src");
      el.load();
    }
    // load() pauses the element without firing "pause", here and when a
    // stalled or failed stream was reloaded earlier. Playback state follows
    // "pause" and "emptied", and not every environment fires "emptied" when
    // the source is removed, so the pause is reported whatever the element says.
    el.dispatchEvent(new Event("pause"));
  }, [loadTracker, releasePlayer, resetSubtitles]);

  /** Whether a video plays that has nothing to do with a torrent. */
  const otherVideoOpen = useCallback(() => {
    const { currentItem } = playlistRef.current;
    return Boolean(currentItem) && currentItem!.source !== "torrent";
  }, [playlistRef]);

  const handleAddMagnet = useCallback(async (uri: string): Promise<boolean> => {
    if (!hasAcceptedDisclaimer()) {
      setDisclaimerPendingUri(uri);
      return false;
    }
    if (isMagnetUri(uri)) {
      stopSaving();
      // The torrent before it stops, and its video would report that as an error.
      if (playlistRef.current.currentItem?.source === "torrent") unloadVideo();
      // The loading screen takes over, unless another video is open.
      if (compact && !otherVideoOpen()) setMobilePlaylistOpen(false);
    }
    let items: PlaylistItem[];
    try {
      items = await magnet.addMagnet(uri);
    } catch (error) {
      // Stopped by the viewer, or by another link that has taken over.
      if ((error as Error).name === "AbortError") return false;
      // A valid link stops the torrent before it, also when the new one fails.
      if (isMagnetUri(uri)) replaceTorrentItems([]);
      throw error;
    }
    replaceTorrentItems(items);
    if (items.length > 1) {
      toast({ title: `${items.length} videos added from torrent` });
    }
    return true;
  }, [compact, magnet, otherVideoOpen, playlistRef, replaceTorrentItems, stopSaving, toast, unloadVideo]);

  const handleDisclaimerAccepted = useCallback(async () => {
    acceptDisclaimer();
    const uri = disclaimerPendingUri;
    setDisclaimerPendingUri(null);
    if (uri) {
      try {
        const added = await handleAddMagnet(uri);
        if (added && compact) setMobilePlaylistOpen(false);
      } catch (err) {
        // The loading screen says it otherwise.
        if (otherVideoOpen()) toast({ title: "Magnet link failed", description: err instanceof Error ? err.message : "Unknown error", variant: "destructive" });
      }
    }
  }, [compact, disclaimerPendingUri, handleAddMagnet, otherVideoOpen, toast]);

  const handleSubtitleChange = useCallback(async (id: string) => {
    const player = playerRef.current;
    const isStream = Boolean(player?.getActiveSubtitleTrackId);
    const fromStream = streamSubtitles.some((track) => track.id === id);
    if (!isStream) subtitles.switchSubtitle(id);
    if (player) {
      try {
        // Forced subtitles stay when all others are off, but not under an added file.
        await (isStream
          ? player.switchSubtitle(fromStream ? id : "-1", { forced: fromStream || id === "-1" })
          : player.switchSubtitle(id));
        if (playerRef.current === player && isStream) {
          setActiveStreamSubtitle(player.getActiveSubtitleTrackId?.() ?? "-1");
          // The engine has just turned off every caption track but its own, so an added file comes last.
          subtitles.switchSubtitle(fromStream ? "-1" : id);
        }
      } catch (error) {
        console.error("Player subtitle switch failed:", error);
      }
    }
  }, [streamSubtitles, subtitles]);

  const embeddedSubtitle = subtitles.subtitles.find(({ id, type }) => id === subtitles.activeSubtitle && type === "embedded");
  const styledSubtitle = embeddedSubtitle?.format === "ass";
  const pictureSubtitle = embeddedSubtitle?.picture === true;

  useEffect(() => {
    pictureSubtitleRef.current = pictureSubtitle;
    playerRef.current?.setSubtitleCanvas?.(drawnCanvas());
  }, [restyle, pictureSubtitle, drawnCanvas]);

  // The timing belongs to one subtitle of one video, so the settings have to know both.
  const captionMedia = playlist.currentItem?.file ?? playlist.currentItem?.url ?? null;
  useEffect(() => { captionSettings.setMedia(captionMedia); }, [captionSettings, captionMedia]);
  const streamTrack = streamSubtitles.find(({ id }) => id === activeStreamSubtitle);
  const captionTracks = streamTrack ? streamSubtitles : subtitles.subtitles;
  const captionTrack = streamTrack ?? captionTracks.find(({ id }) => id === subtitles.activeSubtitle);
  // Two subtitles can have the same name.
  const captionName = captionTrack && [captionTrack.lang, captionTrack.name, captionTracks.filter(({ lang, name }) =>
    lang === captionTrack.lang && name === captionTrack.name).indexOf(captionTrack)].join("\n");
  const browserOnly = streamTrack !== undefined && playerRef.current?.getPlaybackPath?.()?.engine === "native-hls";
  useEffect(() => {
    captionSettings.setTrack(captionName === undefined ? null : { name: captionName, styled: styledSubtitle, picture: pictureSubtitle, browserOnly });
  }, [captionSettings, captionName, styledSubtitle, pictureSubtitle, browserOnly]);

  const handleSubtitleRemove = useCallback((id: string) => {
    subtitles.removeSubtitle(id);
    if (subtitles.activeSubtitle === id) void handleSubtitleChange("-1");
  }, [handleSubtitleChange, subtitles]);

  const handleAudioTrackChange = useCallback(async (id: string) => {
    const player = playerRef.current;
    if (!player) return;
    loadTracker.start("switching");
    const request = ++audioSwitchRef.current;
    const isCurrent = () => playerRef.current === player && audioSwitchRef.current === request;
    try {
      await player.switchAudioTrack(id);
      if (!isCurrent()) return;
      setActiveAudioTrack(id);
    } catch (error) {
      if (!isCurrent()) return;
      const failure = describePlaybackError(error, "decode", "mkv");
      if (failure.code !== "aborted") {
        const description = failure.code === "unknown" ? {} : { description: failure.message };
        toast({ title: "Failed to switch audio track", variant: "destructive", ...description });
      }
    }
    loadTracker.attached();
  }, [loadTracker, toast]);

  const captureScreenshot = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const dataUrl = exportVideoFrame(video, { filter: video.style.filter });
    if (!dataUrl) {
      toast({
        title: "Screenshot failed",
        description: "The frame could not be captured (the video may be cross-origin protected).",
        variant: "destructive",
      });
      return;
    }
    downloadDataUrl(dataUrl, frameExportFilename("png"));
    toast({ title: "Screenshot Saved" });
  }, [toast]);

  const handleABLoopCycle = useCallback(() => {
    const now = videoRef.current?.currentTime ?? 0;
    const at = spokenTime(now);
    if (abLoop.pointA === null) {
      abLoop.setPointA();
      announce(`A-B loop start set at ${at}`);
    } else if (abLoop.pointB === null) {
      // setPointB() ignores a position that is not after the start.
      if (now > abLoop.pointA) {
        abLoop.setPointB();
        announce(`A-B loop end set at ${at}`);
      } else {
        announce("Move past the loop start to set the end");
      }
    } else {
      abLoop.clear();
      announce("A-B loop cleared");
    }
  }, [abLoop.pointA, abLoop.pointB, abLoop.setPointA, abLoop.setPointB, abLoop.clear, announce]);

  // Keep the keyboard-shortcut ref pointed at the latest cycle handler.
  useEffect(() => {
    abLoopCycleRef.current = handleABLoopCycle;
  }, [handleABLoopCycle]);

  const abLoopState = useMemo(
    () => ({ pointA: abLoop.pointA, pointB: abLoop.pointB, isLooping: abLoop.isLooping }),
    [abLoop.pointA, abLoop.pointB, abLoop.isLooping]
  );

  const handleNext = useCallback(() => {
    failedInARowRef.current = 0;
    if (playlist.currentIndex !== null && playlist.playlist.length > 1) {
      loadVideo((playlist.currentIndex + 1) % playlist.playlist.length);
    }
  }, [playlist.currentIndex, playlist.playlist.length, loadVideo]);

  const handlePrevious = useCallback(() => {
    failedInARowRef.current = 0;
    if (playlist.currentIndex !== null && playlist.playlist.length > 1) {
      loadVideo((playlist.currentIndex - 1 + playlist.playlist.length) % playlist.playlist.length);
    }
  }, [playlist.currentIndex, playlist.playlist.length, loadVideo]);

  // Read by the N and P shortcuts, which are declared before these callbacks.
  const handleNextRef = useLatestRef(handleNext);
  const handlePreviousRef = useLatestRef(handlePrevious);

  const handleSubtitleUpload = useCallback(() => {
    subtitleInputRef.current?.click();
  }, []);

  // Clear stale results when the video changes — subtitles found for the
  // previous file are meaningless for this one.
  const currentItemId = playlist.currentItem?.id ?? null;
  // selectionRef (declared above) counts transitions rather than tracking the
  // item id, because the id is only observable through state React has already
  // committed. loadVideo() bumps it synchronously at the moment of the
  // transition, so a download resolving between selectItem() and this effect
  // still sees the change; comparing ids here would compare two
  // pre-transition values and let the previous film's subtitles attach.
  const resetSubtitleSearch = subtitleSearch.reset;
  useEffect(() => {
    // Also bumped here to cover any transition that does not route through
    // loadVideo(). Bumping twice for one change is harmless — only inequality
    // is ever tested.
    selectionRef.current += 1;
    resetSubtitleSearch();
  }, [currentItemId, resetSubtitleSearch]);

  // Runs once for each change of the current item, never on mount. An effect
  // because the item also changes inside the playlist hook, and because
  // unloading must wait for the commit: the playback position is saved as the
  // item goes away, and unloading resets it to zero.
  const onCurrentItemChangeRef = useLatestRef(onCurrentItemChange);
  const previousItemIdRef = useRef(currentItemId);
  useEffect(() => {
    if (previousItemIdRef.current === currentItemId) return;
    previousItemIdRef.current = currentItemId;
    if (currentItemId === null) unloadVideo();
    onCurrentItemChangeRef.current?.(playlist.currentItem);
  }, [currentItemId, playlist.currentItem, unloadVideo, onCurrentItemChangeRef]);

  const { torrentStatus, destroyMagnet } = magnet;
  const torrentFailed = torrentStatus.status === "error";
  const torrentOpen = playlist.currentItem?.source === "torrent";
  const playerError = loadState.error;
  const isOpening = loadState.stage === "opening" || loadState.stage === "processing";
  const torrentStarting = torrentOpen && torrentStatus.status === "ready" && isOpening;
  // From the pasted link to the first picture. Another video that is open plays on in the meantime.
  const torrentLoading = (torrentOpen || !playlist.currentItem) &&
    (torrentStatus.status === "loading-metadata" || torrentFailed || torrentStarting);
  const nobodyReachable = useDelayed(torrentLoading && !torrentFailed && torrentStatus.numPeers === 0, NOBODY_REACHABLE_MS);
  // The failure of a link is old news once another video is open.
  useEffect(() => {
    if (torrentFailed && playlist.currentItem && !torrentOpen) destroyMagnet();
  }, [destroyMagnet, playlist.currentItem, torrentFailed, torrentOpen]);

  /** Returns to the empty state. The playlist is kept. */
  const closeVideo = (torrentStopped = false) => {
    // "Open URL" of the empty state asks for the URL field afresh, also when
    // the sidebar has stayed open since it was last used.
    setFocusUrl(false);
    playlist.setCurrentIndex(null);
    announce(!torrentStopped ? "Video closed" : playlist.currentItem ? "Video closed. Torrent stopped." : "Torrent stopped");
  };

  // The Close video button goes away with the video, so focus moves to the
  // first action of the empty state once that has rendered.
  const focusOpenVideoRef = useRef(false);
  const handleCloseVideo = () => {
    focusOpenVideoRef.current = true;
    // Close video is the only control that stops a torrent, which otherwise
    // keeps downloading and uploading. Its files cannot play once it has
    // stopped, so they leave the playlist with it.
    const torrent = playlist.currentItem?.source === "torrent" || torrentLoading;
    if (torrent) {
      stopSaving();
      magnet.destroyMagnet();
      playlist.setPlaylist((items) => items.filter((item) => item.source !== "torrent"));
    }
    closeVideo(torrent);
  };
  /** Covers the video. A wait during playback leaves the picture and the controls free. */
  const showLoading = loadState.visible && !torrentLoading && (isOpening || loadState.stage === "switching");
  const showBuffering = loadState.visible && (loadState.stage === "buffering" || loadState.stage === "seeking");
  const showEmptyState = !playlist.currentItem && !isOpening && !torrentLoading;

  // The loading screen of a torrent has a live region of its own. This one is always there: a region
  // that appears together with its text may not be read out.
  const waitText = showLoading || showBuffering ? LOAD_STAGE_TEXT[loadState.stage] : undefined;
  const announcedWaitRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const before = announcedWaitRef.current;
    if (before === waitText) return;
    announcedWaitRef.current = waitText;
    if (waitText) announce(waitText);
    else if (loadState.stage === "ready" && (before === LOAD_STAGE_TEXT.opening || before === LOAD_STAGE_TEXT.processing)) announce("Video ready");
    // Playback that goes on can be heard, and an error speaks for itself. A newer message stays.
    else if (announcement.trim() === before) announce("");
  }, [announce, announcement, loadState.stage, waitText]);

  // Cancel and Retry go away with what they belong to. From the keyboard, focus then stays in the
  // player: on the error that took the place of the loading screen, or on the play button.
  const loadSurfaceRef = useRef<HTMLDivElement>(null);
  const surfaceHadFocusRef = useRef(false);
  useEffect(() => {
    if (!surfaceHadFocusRef.current || document.activeElement !== document.body) return;
    surfaceHadFocusRef.current = false;
    // The empty state takes the focus itself.
    if (showEmptyState) return;
    const play = containerRef.current?.querySelector<HTMLElement>(PLAY_BUTTON);
    for (const next of [...(loadSurfaceRef.current?.querySelectorAll("button") ?? []), play]) {
      // A disabled or hidden button of the page does not take it.
      next?.focus();
      if (next && document.activeElement === next) break;
    }
  }, [showLoading, showBuffering, playerError, showEmptyState]);
  useEffect(() => {
    if (!showEmptyState || !focusOpenVideoRef.current) return;
    focusOpenVideoRef.current = false;
    openVideoButtonRef.current?.focus();
  }, [showEmptyState]);

  // Open video goes away with the empty state. After a keyboard activation
  // focus would fall to the page, and the next Tab would pass the control bar
  // by, so it moves to the play button. After a mouse click it stays where it
  // is: focus inside the control bar keeps the bar on screen.
  useEffect(() => {
    if (showEmptyState) return;
    const fromKeyboard = openedFromKeyboardRef.current;
    openedFromKeyboardRef.current = false;
    if (!fromKeyboard || document.activeElement !== document.body) return;
    containerRef.current?.querySelector<HTMLElement>(PLAY_BUTTON)?.focus();
  }, [showEmptyState]);

  // Removing the video that is open closes it. Left to the playlist hook, its
  // place would go to a neighbour that was never loaded, and the removed
  // video would play on under that neighbour's name.
  const handleRemoveItem = (index: number) => {
    // A torrent has nothing left to play once its last file is removed, so it
    // is stopped. Other torrent files in the playlist keep it running.
    const lastOfTorrent =
      playlist.playlist[index]?.source === "torrent" &&
      !playlist.playlist.some((item, i) => i !== index && item.source === "torrent");
    if (lastOfTorrent) {
      stopSaving();
      magnet.destroyMagnet();
    }
    if (index === playlist.currentIndex) closeVideo(lastOfTorrent);
    else if (lastOfTorrent) announce("Torrent stopped");
    playlist.removeItem(index);
    // With hideEmptyPlaylist the last item takes the sidebar with it, and the
    // button that removed it, so focus moves to the empty state.
    if (hideEmptyPlaylist && !compact && playlist.playlist.length === 1) {
      wasAutoHiddenRef.current = false;
      setPlaylistOpen(false);
      if (showEmptyState) openVideoButtonRef.current?.focus();
      else focusOpenVideoRef.current = true;
    }
  };

  // The top bar fades with the control bar, and the pointer hides with both.
  const [controlsVisible, setControlsVisible] = useState(true);

  const handleSubtitleSearch = useCallback(
    (request: SubtitleSearchRequest, query: string) => {
      const item = playlist.currentItem;
      if (!item) return;
      void subtitleSearch.search(
        { file: item.file ?? magnet.getSource(item.url), fileName: item.name, query },
        request
      );
    },
    [magnet.getSource, playlist.currentItem, subtitleSearch]
  );

  // Seeds the panel's title box. Release filenames make poor queries, so the
  // user gets a cleaned-up starting point they can edit.
  const subtitleSearchQuery = useMemo(
    () => (playlist.currentItem ? fileNameToSearchQuery(playlist.currentItem.name) : ""),
    [playlist.currentItem]
  );

  const handleSubtitleSearchApply = useCallback(
    async (result: SubtitleSearchResult) => {
      // The selection this subtitle was chosen for. If the user switches
      // videos while the download is in flight, applying it to whatever is
      // playing now would attach subtitles for the wrong film.
      const requestedSelection = selectionRef.current;
      try {
        const downloaded = await subtitleSearch.download(result);
        if (selectionRef.current !== requestedSelection) return;
        const applied = await subtitles.addSubtitleFromText(
          downloaded.content,
          downloaded.fileName,
          result.language,
          downloaded.format
        );
        if (applied && playerRef.current?.getActiveSubtitleTrackId) {
          await handleSubtitleChange(applied.id);
        }
      } catch {
        // download() already reported the failure through the error toast,
        // and a cancelled download is not a failure worth reporting at all.
      }
    },
    [handleSubtitleChange, playlist.currentItem, subtitleSearch, subtitles]
  );

  const subtitleSearchProps = useMemo(
    () => ({
      status: subtitleSearch.status,
      results: subtitleSearch.results,
      mode: subtitleSearch.mode,
      error: subtitleSearch.error,
      unavailable: subtitleSearch.errorKind === "unavailable",
      downloadingId: subtitleSearch.downloadingId,
      canSearch: Boolean(playlist.currentItem),
      // Needs the first and last bytes of the file, which other streams may not give.
      canHash: Boolean(playlist.currentItem?.file) || playlist.currentItem?.source === "torrent",
      defaultQuery: subtitleSearchQuery,
      // The item id, not the derived title: two files can share a title
      // ("video.mkv" twice) and a correction typed for one is wrong for the
      // other.
      queryKey: currentItemId,
      onSearch: handleSubtitleSearch,
      onApply: handleSubtitleSearchApply,
    }),
    [
      subtitleSearch.status,
      subtitleSearch.results,
      subtitleSearch.mode,
      subtitleSearch.error,
      subtitleSearch.errorKind,
      subtitleSearch.downloadingId,
      playlist.currentItem,
      subtitleSearchQuery,
      currentItemId,
      handleSubtitleSearch,
      handleSubtitleSearchApply,
    ]
  );

  const handleSelectVideo = useCallback((index: number) => {
    failedInARowRef.current = 0;
    loadVideo(index);
  }, [loadVideo]);

  const handlePlaylistToggle = () => {
    wasAutoHiddenRef.current = false;
    setPlaylistOpen((v: boolean) => !v);
  };

  const handleMediaPlay = useCallback(() => {
    const el = videoRef.current;
    if (el) el.play().catch(() => {});
  }, []);

  const handleMediaPause = useCallback(() => {
    const el = videoRef.current;
    if (el) el.pause();
  }, []);

  const handleMediaSeekForward = useCallback(() => {
    const el = videoRef.current;
    if (el) seekTo(el.currentTime + 10);
  }, [seekTo]);

  const handleMediaSeekBackward = useCallback(() => {
    const el = videoRef.current;
    if (el) seekTo(el.currentTime - 10);
  }, [seekTo]);

  useMediaSession({
    title: playlist.currentItem?.name ?? null,
    artwork: mediaThumbnail,
    onPlay: handleMediaPlay,
    onPause: handleMediaPause,
    onNext: handleNext,
    onPrev: handlePrevious,
    onSeekForward: handleMediaSeekForward,
    onSeekBackward: handleMediaSeekBackward,
  });

  return (
    <OverlayContainer.Provider value={fullscreen.isFullscreen ? portalContainer : null}>
    <div
      ref={attachContainer}
      className="lb-player flex flex-1 min-w-0 min-h-0 w-full h-full relative bg-black"
      data-compact={compact}
      onPointerDownCapture={() => { openedFromKeyboardRef.current = false; }}
      {...dropZoneProps}
    >
      <div role="status" aria-atomic="true" className="sr-only" data-testid="lb-announcer">{announcement}</div>
      <input ref={openFileRef} type="file" multiple accept="video/*,.mkv,.avi,.mov,.m4v,.flv,.ts,.mts,.m2ts,.mpg,.mpeg,.vob" className="hidden" aria-label="Open video files" onChange={(event) => {
        if (event.target.files) void handleFileChange(event.target.files);
        event.target.value = "";
      }} />
      <div
        className="lb-video-surface flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center bg-black relative group overflow-hidden"
        data-idle={Boolean(playlist.currentItem) && playback.isPlaying && !controlsVisible}
      >
        {(playlist.currentItem || showPlaylistTrigger) && (
          <div className="lb-topbar absolute inset-x-0 top-0 z-20 flex items-start justify-end gap-3 pointer-events-none" data-visible={controlsVisible}>
            {playlist.currentItem && (
              <>
                {/* A loading or error screen says what is happening instead. */}
                {!showLoading && !playerError && !torrentLoading && <NowPlaying
                    name={playlist.currentItem.name}
                    // A stream is named in free text. Only a file has a file type.
                    splitExtension={playlist.currentItem.type === "video" || playlist.currentItem.source === "torrent"}
                  />}
                {torrentOpen && !torrentLoading && (
                  <TorrentStats
                    numPeers={torrentStatus.numPeers}
                    downloadSpeed={torrentStatus.downloadSpeed}
                    progress={torrentStatus.progress}
                    className="mt-2 transition-opacity duration-300"
                  />
                )}
                {torrentOpen && !torrentLoading && (
                  <SaveVideoButton
                    progress={saving?.url === playlist.currentItem.url ? saving.progress : null}
                    onClick={() => void saveVideo(playlist.currentItem!)}
                  />
                )}
                {/* Cancel of the loading screen does the same. */}
                {!torrentLoading && <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Close video"
                  onClick={handleCloseVideo}
                  className="lb-close-video group/close pointer-events-auto h-11 w-11 shrink-0 rounded-full bg-white/10 text-white backdrop-blur-md transition-[opacity,background-color] duration-300 ease-in-out hover:bg-white/20 hover:text-white"
                >
                  <X aria-hidden="true" strokeWidth={1.5} className="transition-transform duration-300 motion-safe:group-hover/close:rotate-90" />
                </Button>}
              </>
            )}
            {showPlaylistTrigger && (
              <Button
                ref={playlistTriggerRef}
                variant="secondary"
                // Round translucent glass, like Close video beside it.
                className="lb-playlist-trigger pointer-events-auto shrink-0 rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md hover:bg-white/20 hover:text-white"
                aria-label={`Playlist (${playlist.playlist.length})`}
                aria-haspopup={compact ? "dialog" : undefined}
                aria-expanded={playlistShown}
                onClick={() => {
                  setFocusUrl(false);
                  if (compact) openMobilePlaylist(); else handlePlaylistToggle();
                }}
              >
                <ListVideo aria-hidden="true" />
                {/* The label shortens in a narrow player. The name above does not. */}
                <span className="lb-playlist-trigger-label">
                  <span className="lb-playlist-trigger-word">Playlist (</span>
                  {playlist.playlist.length}
                  <span className="lb-playlist-trigger-word">)</span>
                </span>
              </Button>
            )}
          </div>
        )}
        <video
          ref={videoRef}
          playsInline
          onPointerDown={(event) => { surfacePointerType.current = event.pointerType; }}
          // Only the filters and the zoom animate. A transition on every
          // property also animates the browser's default border and colour
          // away on the first frames, which shows as a bright frame.
          className={cn("absolute inset-0 w-full h-full object-contain transition-[filter,transform] duration-300", (isOpening || (showLoading && loadState.stage === "switching")) && "invisible")}
          loop={playback.loop}
          onClick={() => { if (surfacePointerType.current !== "touch") playback.togglePlay(); }}
          crossOrigin="anonymous"
          aria-label={playlist.currentItem?.name ?? "Video player"}
        />
        {/* The player draws styled and picture subtitles here, and gives the canvas the text of styled ones as its name. */}
        <canvas ref={subtitleCanvasRef} className="lb-styled-subtitles pointer-events-none absolute inset-0 z-10 h-full w-full" />
        <SubtitleOverlay videoRef={videoRef} activeSubtitle={pictureSubtitle || (styledSubtitle && !restyle) ? "-1" : subtitles.activeSubtitle} settings={captionSettings} />
        <div
          ref={loadSurfaceRef}
          className="contents"
          onFocus={(event) => { surfaceHadFocusRef.current = event.target.matches(":focus-visible"); }}
          onBlur={() => { surfaceHadFocusRef.current = false; }}
        >
          {renderLoading && (showLoading || showBuffering) && (
            <div className={cn("lb-loading absolute inset-0 z-10", showBuffering && "pointer-events-none")}>
              {renderLoading({
                state: loadState,
                text: LOAD_STAGE_TEXT[loadState.stage] ?? "",
                cancel: showLoading && isOpening ? handleCloseVideo : undefined,
              })}
            </div>
          )}
          {!renderLoading && <VideoOverlay
            isLoading={showLoading}
            loadingMessage={showLoading ? LOAD_STAGE_TEXT[loadState.stage] ?? "" : ""}
            processingProgress={loadState.progress ?? (mayProcess ? null : undefined)}
            eta={processingEta}
            throughputMBs={processingThroughput}
            announced={false}
            // Cancel closes the video. Left as the current item, it would put
            // its name over an empty picture, or over the video it replaced.
            onCancel={isOpening ? handleCloseVideo : undefined}
          />}
          {playerError && renderError && (
            <div className="lb-error absolute inset-0 z-10">
              <p role="alert" className="sr-only">{playerError.message}</p>
              {renderError({
                error: playerError,
                retry: playerError.retryable ? handleRetry : undefined,
                skip: playlist.playlist.length > 1 ? handleSkipToNext : undefined,
                dismiss: handleDismissError,
              })}
            </div>
          )}
          {playerError && !renderError && (
            <PlayerErrorDisplay
              error={playerError}
              onRetry={playerError.retryable ? handleRetry : undefined}
              onSkip={handleSkipToNext}
              onDismiss={handleDismissError}
            />
          )}
        </div>

        {torrentLoading && (
          <TorrentLoading
            title={torrentStarting ? playlist.currentItem!.name : torrentStatus.torrentName}
            stage={torrentStarting ? "buffering" : torrentStatus.numPeers > 0 ? "metadata" : "connecting"}
            numPeers={torrentStatus.numPeers}
            downloadSpeed={torrentStatus.downloadSpeed}
            failed={torrentFailed}
            problem={torrentFailed
              ? { title: "This link could not be played", description: torrentStatus.error ?? "The torrent stopped." }
              : nobodyReachable ? NOBODY_REACHABLE : undefined}
            onCancel={handleCloseVideo}
          />
        )}
        {showBuffering && !renderLoading && (
          <BufferingIndicator
            text={LOAD_STAGE_TEXT[loadState.stage] ?? ""}
            detail={!torrentOpen ? undefined : torrentStatus.numPeers === 0 ? "No peers right now" : formatSpeed(torrentStatus.downloadSpeed)}
          />
        )}

        <GestureFeedback feedback={gestures.feedback} />

        {showInfo && (
          <VideoInfoPanel
            metadata={videoMetadata}
            diagnostics={diagnostics}
            onClose={() => setShowInfo(false)}
          />
        )}

        {showShortcutsHelp && (
          <Dialog open onOpenChange={(open) => { if (!open) setShowShortcutsHelp(false); }}>
            <DialogContent>
              <DialogTitle>Keyboard Shortcuts</DialogTitle>
              <DialogDescription>Playback keyboard bindings</DialogDescription>
              <div className="space-y-1 max-h-80 overflow-y-auto">
                {shortcuts.map((b: import("@lightbird/core").ShortcutBinding) => {
                  const mods: string[] = [];
                  if (b.modifiers?.ctrl) mods.push("Ctrl");
                  if (b.modifiers?.shift) mods.push("Shift");
                  if (b.modifiers?.alt) mods.push("Alt");
                  const keyLabel = b.key === " " ? "Space" : b.key;
                  const formatted = [...mods, keyLabel].join(" + ");
                  return (
                    <div key={b.action} className="flex justify-between text-sm">
                      <span className="text-muted-foreground">{b.label}</span>
                      <kbd className="font-mono bg-muted px-1.5 rounded text-xs">{formatted}</kbd>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground mt-4">Press Escape or click outside to close</p>
            </DialogContent>
          </Dialog>
        )}

        <PlayerControls
            isDisabled={!playlist.currentItem || torrentLoading}
            onVisibilityChange={setControlsVisible}
            onTogglePlaylist={compact ? () => openMobilePlaylist() : undefined}
            playlistCount={playlist.playlist.length}
            videoRef={videoRef}
            isPlaying={playback.isPlaying}
            progress={playback.progress}
            duration={playback.duration}
            volume={playback.volume}
            isMuted={playback.isMuted}
            playbackRate={playback.playbackRate}
            loop={playback.loop}
            isFullScreen={fullscreen.isFullscreen}
            fullscreenSupported={fullscreen.isSupported}
            filters={filters.filters}
            zoom={filters.zoom}
            subtitles={[...streamSubtitles, ...subtitles.subtitles]}
            activeSubtitle={activeStreamSubtitle === "-1" ? subtitles.activeSubtitle : activeStreamSubtitle}
            audioTracks={audioTracks}
            activeAudioTrack={activeAudioTrack}
            liveWindow={playerRef.current?.getLiveWindow?.()}
            onLiveSeek={(time) => playerRef.current?.seekLive?.(time)}
            qualityLevels={qualityLevels}
            currentQualityLevel={currentQualityLevel}
            requestedQualityLevel={requestedQualityLevel}
            onSetQualityLevel={setQualityLevel}
            tracksLoading={tracksLoading}
            onPlayPause={shortcutHandlers['play-pause']}
            onSeek={seekTo}
            onSeekHover={(t) => {
              if (t === null) seekPreview.clearPreview();
              // Each preview of a torrent would download another part, ahead of what plays next.
              else if (!torrentOpen || torrentStatus.progress >= 1) seekPreview.requestPreview(t);
            }}
            seekPreviewThumbnail={seekPreview.thumbnail}
            abLoop={abLoopState}
            onABLoopCycle={handleABLoopCycle}
            onVolumeChange={playback.setVolume}
            onMuteToggle={playback.toggleMute}
            onPlaybackRateChange={playback.setPlaybackRate}
            onLoopToggle={playback.toggleLoop}
            onFullScreenToggle={handleFullscreenButton}
            icons={icons}
            onFrameStep={playback.frameStep}
            onScreenshot={captureScreenshot}
            onNext={handleNext}
            onPrevious={handlePrevious}
            onFiltersChange={filters.setFilters}
            onZoomChange={filters.setZoom}
            onSubtitleChange={handleSubtitleChange}
            onAudioTrackChange={handleAudioTrackChange}
            onSubtitleUpload={handleSubtitleUpload}
            onSubtitleRemove={handleSubtitleRemove}
            subtitleSearch={subtitleSearchProps}
            captionSettings={captionSettings}
            onShowInfo={() => setShowInfo((v: boolean) => !v)}
            onOpenShortcuts={() => setShowShortcutsDialog(true)}
            chapters={chapters}
            currentChapter={currentChapter}
            onGoToChapter={goToChapter}
            onTogglePiP={pip.toggle}
            isPiP={pip.isPiP}
            pipSupported={!!pip.isSupported}
          />

        {showShortcutsDialog && (
          <ShortcutSettingsDialog
            shortcuts={shortcuts}
            onSave={(updated) => setShortcuts(updated)}
            onClose={() => setShowShortcutsDialog(false)}
          />
        )}

        <input
          type="file"
          ref={subtitleInputRef}
          className="hidden"
          multiple
          accept=".vtt,.srt,.ass,.ssa"
          aria-label="Add subtitle files"
          onChange={(e) => {
            if (e.target.files) subtitles.addSubtitleFiles(Array.from(e.target.files));
            e.target.value = "";
          }}
        />

        {showEmptyState && (
          <div className="lb-empty-state absolute inset-0 flex items-center justify-center px-4 py-16 overflow-y-auto">
            <div className="lb-empty-state-content flex flex-col items-center text-center max-w-sm">
              <div
                aria-hidden="true"
                className={cn(
                  "lb-empty-state-icon flex items-center justify-center",
                  emptyStateIcon == null && "h-16 w-16 rounded-full bg-accent/10 ring-1 ring-accent/30",
                )}
              >
                {emptyStateIcon ?? <Film className="h-7 w-7" style={{ color: 'hsl(var(--accent))' }} />}
              </div>
              {/* Not paragraphs: the title and description can be any markup. */}
              <div className="lb-empty-state-title mt-5 text-lg font-medium text-foreground">{emptyStateTitle}</div>
              <div className="lb-empty-state-description mt-1 text-sm text-muted-foreground">{emptyStateDescription}</div>
              <div className="lb-empty-state-actions mt-6 flex flex-wrap justify-center gap-3">
                <Button
                  ref={openVideoButtonRef}
                  className="min-h-11"
                  onClick={(event) => {
                    // A click that Enter or Space produces has no click count.
                    openedFromKeyboardRef.current = event.detail === 0;
                    openFileRef.current?.click();
                  }}
                ><FilePlus aria-hidden="true" /> Open video</Button>
                <Button ref={openUrlButtonRef} variant="outline" className="min-h-11" onClick={() => {
                  setFocusUrl(true);
                  if (compact) openMobilePlaylist(true); else setPlaylistOpen(true);
                }}><LinkIcon aria-hidden="true" /> Open URL</Button>
              </div>
              <div className="lb-empty-state-hint mt-4 text-xs text-muted-foreground hidden sm:block">{emptyStateHint}</div>
            </div>
          </div>
        )}
      </div>

      {isDraggingFiles && (
        <div
          aria-hidden="true"
          className="lb-drop-overlay pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border border-dashed border-accent bg-black/70 p-4 text-center text-xl font-semibold tracking-tight text-white animate-in fade-in-0 duration-200"
        >
          {playlist.currentItem ? "Drop to add" : "Drop to play"}
        </div>
      )}

      <PlaylistPanel
        playlist={playlist.playlist}
        currentVideoIndex={playlist.currentIndex}
        onSelectVideo={(index) => { handleSelectVideo(index); if (compact) setMobilePlaylistOpen(false); }}
        onFilesAdded={(files) => { void handleFileChange(files); if (compact) setMobilePlaylistOpen(false); }}
        onFolderFilesAdded={async (files) => { await handleFolderFilesAdded(files); if (compact) setMobilePlaylistOpen(false); }}
        onAddStream={(url, name) => { handleAddStream(url, name); if (compact) setMobilePlaylistOpen(false); }}
        onAddMagnet={async (uri) => { const added = await handleAddMagnet(uri); if (added && compact) setMobilePlaylistOpen(false); return added; }}
        torrentStatus={magnet.torrentStatus}
        showMagnet={magnetLinkEnabled}
        onSaveItem={(item) => void saveVideo(item)}
        savingUrl={saving?.url}
        onRemoveItem={handleRemoveItem}
        onReorder={handleReorder}
        onImportM3U={(items) => { handleImportM3U(items); if (compact && items.length > 0) setMobilePlaylistOpen(false); }}
        compact={compact}
        sideSheet={!phone}
        focusUrl={focusUrl}
        triggerRef={playlistOpenerRef}
        hideWhenEmpty={hideEmptyPlaylist}
        isOpen={playlistShown}
        isPinned={playlistPinned}
        size={playlistSize}
        onToggle={() => {
          if (compact) {
            // The sheet returns focus to the control that opened it. That
            // control can go with the video: the top bar's button is removed
            // with the last item, and the control bar's is inert once the
            // video is closed. Focus then goes to the playlist button of the
            // top bar if a video is open, and to Open video otherwise.
            const opener = playlistOpenerRef.current;
            if (!opener?.isConnected || opener.closest("[inert]")) {
              playlistOpenerRef.current = (playlist.currentItem ? playlistTriggerRef.current : null) ?? openVideoButtonRef.current;
            }
            setMobilePlaylistOpen(false);
            return;
          }
          // An empty sidebar hides completely when it closes, taking the
          // focused button with it, so focus returns to the button that opened it.
          if (hideEmptyPlaylist && playlistOpen && playlistEmpty) openUrlButtonRef.current?.focus();
          handlePlaylistToggle();
        }}
        onTogglePin={() => setPlaylistPinned((v: boolean) => !v)}
        onSizeChange={setPlaylistSize}
      />

      {/* One-time legal disclaimer for magnet link feature (only shown when feature is enabled) */}
      <AlertDialog open={magnetLinkEnabled && disclaimerPendingUri !== null} onOpenChange={(open: boolean) => { if (!open) setDisclaimerPendingUri(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Magnet Link Streaming</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  LightBird streams content via <strong className="text-foreground">BitTorrent</strong> (WebRTC/WebSocket) — the same technology used by applications like VLC and qBittorrent.
                </p>
                <p>
                  <strong className="text-foreground">You are responsible</strong> for ensuring you have the legal right to access any content you stream. LightBird does not host, index, or endorse any content.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDisclaimerPendingUri(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDisclaimerAccepted}>
              I Understand — Continue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
    </OverlayContainer.Provider>
  );
};

export default LightBirdPlayer;
