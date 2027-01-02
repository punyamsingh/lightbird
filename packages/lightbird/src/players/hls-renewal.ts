import Hls, { type Level } from 'hls.js';
import type { MediaRenewalOptions } from '../source/media-kind';
import { holdSubtitleFiles, SourceRenewal } from '../source/source-renewal';
import type { PlaybackErrorDetail } from '../utils/playback-error';
import type { AudioTrack } from '../types';
import type { HLSPlayer } from './hls-player';
import type { HlsSubtitles } from './hls-subtitles';

/** Without the details of hls.js, a viewer this close to the live edge is taken to follow it. */
const NATIVE_LIVE_SECONDS = 10;

export interface HlsSession {
  player: Pick<HLSPlayer, 'getAudioTracks' | 'getActiveAudioTrackId' | 'switchAudioTrack'>;
  video: HTMLVideoElement;
  /** `null` when the browser plays the stream itself. */
  hls: Hls | null;
  subtitles: HlsSubtitles;
  options: MediaRenewalOptions;
  url(): string;
  /** Takes over the address, and its access in the request policy. */
  use(url: string): void;
  /** Starts a new error recovery, since the last one ends with its first failure. */
  watchErrors(): void;
  report(error: PlaybackErrorDetail): void;
}

/** What the viewer had before the address changed. Kept until the new stream has started. */
interface Memory {
  position: number;
  /** Set when positions of the old live stream mean nothing in the new one. */
  live?: { follows: boolean; date?: number; behind: number; at: number };
  level?: Level;
  audio?: AudioTrack;
  /** Selects the subtitle again. Returns false while the new stream does not list it. */
  reselect: () => boolean;
}

/** Moves a stream to another address. hls.js and the rest of the session stay as they are. */
export class HlsRenewal {
  private readonly renewal: SourceRenewal;
  private readonly events = new AbortController();
  private memory: Memory | null = null;
  /** The quality that was picked when video last loaded. hls.js drops the choice when a request fails. */
  private picked?: Level;

  constructor(private readonly session: HlsSession) {
    const { video, hls, options, url, report } = session;
    const { signal } = this.events;
    this.renewal = new SourceRenewal(video, options, { url, open: this.open, report });
    video.addEventListener('loadedmetadata', this.restore, { signal });
    hls?.on(Hls.Events.MANIFEST_PARSED, this.restoreLevel);
    hls?.on(Hls.Events.FRAG_LOADED, (_, { frag }) => {
      if (frag.type === 'main') this.picked = hls.levels[hls.manualLevel];
    });
    hls?.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      const { memory } = this;
      if (!memory) return;
      // hls.js selects its default right after the event, and turns off the files of the page for it.
      const showFiles = holdSubtitleFiles(video);
      queueMicrotask(() => {
        if (signal.aborted) return;
        if (memory.reselect()) memory.reselect = () => true;
        showFiles();
      });
    });
  }

  /** Notes a quality that the viewer picked, or -1 for automatic. */
  pickLevel(index: number): void {
    this.picked = this.session.hls?.levels[index];
    if (this.memory) this.memory.level = this.picked;
  }

  handle(error: PlaybackErrorDetail): void {
    this.renewal.handle(error);
  }

  renew(url: string): Promise<void> {
    return this.renewal.renew(url);
  }

  private open = (url: string): void => {
    const { hls, video } = this.session;
    // The policy can refuse the address. The old one then stays as it is.
    this.session.use(url);
    // An address that failed before it started has nothing of its own to remember.
    const memory = this.memory ??= this.remember();
    const position = memory.live ? 0 : video.currentTime || memory.position;
    if (hls) hls.config.startPosition = position || -1;
    this.renewal.reopen(() => {
      if (hls) hls.loadSource(url);
      else video.src = url;
    }, position);
    this.session.watchErrors();
  };

  private remember(): Memory {
    const { hls, player, subtitles, video } = this.session;
    const audio = player.getAudioTracks().find(({ id }) => id === player.getActiveAudioTrackId());
    if (hls && audio) hls.config.audioPreference = { name: audio.name, lang: hls.audioTracks[hls.audioTrack]?.lang };
    return {
      position: video.currentTime,
      live: this.livePlace(),
      level: hls?.levels[hls.manualLevel] ?? this.picked,
      audio,
      reselect: subtitles.holdSelection(),
    };
  }

  private get window(): { start: number; edge: number } | null {
    const { hls, video: { seekable } } = this.session;
    const details = hls?.latestLevelDetails;
    // The playlist is as old as its last update, and the stream has gone on since.
    if (details) return { start: details.fragmentStart, edge: details.edge + details.age };
    return seekable.length ? { start: seekable.start(0), edge: seekable.end(seekable.length - 1) } : null;
  }

  private livePlace(): Memory['live'] {
    const { hls, video } = this.session;
    const details = hls?.latestLevelDetails;
    const { window } = this;
    if (!window || !(hls ? details?.live : video.duration === Infinity)) return undefined;
    const behind = window.edge - video.currentTime;
    const target = hls?.liveSyncPosition;
    const follows = !video.paused && (details && typeof target === 'number'
      ? video.currentTime >= target - details.targetduration : behind < NATIVE_LIVE_SECONDS);
    // An EVENT playlist keeps its first segment, so its positions stay valid.
    if (details?.type === 'EVENT' && !follows) return undefined;
    return { follows, date: hls?.playingDate?.getTime(), behind, at: performance.now() };
  }

  private restoreLevel = (): void => {
    const { hls } = this.session;
    const level = this.memory?.level;
    if (!hls || !level) return;
    const same = hls.levels.filter(({ height }) => height === level.height)
      .sort((a, b) => Math.abs(a.bitrate - level.bitrate) - Math.abs(b.bitrate - level.bitrate))[0];
    // Without the quality that was picked, the choice is automatic again.
    if (same) hls.loadLevel = hls.levels.indexOf(same);
  };

  private restore = (): void => {
    const { hls, player, video } = this.session;
    const { memory, window } = this;
    if (!memory) return;
    this.memory = null;
    if (hls) hls.config.startPosition = -1;
    else if (memory.audio) {
      const { name, lang } = memory.audio;
      const track = player.getAudioTracks().find(other => other.name === name && other.lang === lang);
      if (track) void player.switchAudioTrack(track.id);
    }
    memory.reselect();

    const { live } = memory;
    if (!live || live.follows || !window) return;
    const { date, behind, at } = live;
    const dated = hls?.latestLevelDetails?.fragments.filter(({ programDateTime }) => programDateTime) ?? [];
    // The last segment that began before the moment the viewer was at, or the first one there is.
    const fragment = date === undefined ? undefined
      : dated.filter(({ programDateTime }) => programDateTime! <= date).pop() ?? dated[0];
    const position = fragment
      ? fragment.start + (date! - fragment.programDateTime!) / 1000
      : window.edge - behind - (performance.now() - at) / 1000;
    // Playback needs some room to the live edge. A paused picture does not.
    const end = video.paused ? window.edge : hls?.liveSyncPosition ?? window.edge;
    video.currentTime = Math.max(window.start, Math.min(position, end));
  };

  destroy(): void {
    this.events.abort();
    this.renewal.destroy();
    this.memory = null;
  }
}
