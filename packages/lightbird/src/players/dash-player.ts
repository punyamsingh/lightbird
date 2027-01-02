import { PlaybackError, type PlaybackErrorDetail } from '../utils/playback-error';
import { PlaybackWarnings, type PlaybackWarning } from '../utils/playback-warnings';
import type { MediaRenewalOptions } from '../source/media-kind';
import type { MediaRequestPolicy } from '../source/request-policy';
import type { AudioTrack, HLSPlayerFile, PlaybackPath, QualityLevel, Subtitle, VideoMetadata } from '../types';
import type { VideoPlayer } from '../video-processor';
import type { DashSession } from './dash-session';
import type { LiveWindow } from '../utils/live-window';

/** Plays unencrypted MPEG-DASH (`.mpd`) streams. Its engine, Shaka Player, loads with the first one. */
export class DashPlayer implements VideoPlayer {
  private session: DashSession | null = null;
  private destroyed = false;
  private readonly errors = new Set<(error: PlaybackErrorDetail) => void>();
  private readonly changes = new Set<() => void>();
  private readonly warnings = new PlaybackWarnings();

  constructor(
    private url: string,
    private readonly requests?: MediaRequestPolicy,
    private readonly renewalOptions: MediaRenewalOptions = {},
  ) {}

  async initialize(video: HTMLVideoElement): Promise<HLSPlayerFile> {
    const { requests, renewalOptions } = this;
    const [{ DashSession }, renewal, loader] = await Promise.all([
      import('./dash-session'),
      renewalOptions.renewSource && import('../source/source-renewal'),
      requests && import('./dash-loader'),
    ]).catch(() => {
      throw new PlaybackError('unknown', 'manifest', 'dash');
    });
    const file = { url: this.url, qualityLevels: [] };
    // The element may already hold another source.
    if (this.destroyed) return file;
    this.warnings.watch(video, { network: true });
    this.session = new DashSession(video, this.url, renewalOptions, {
      report: error => this.errors.forEach(callback => callback(error)),
      changed: () => this.changes.forEach(callback => callback()),
    }, renewal);
    if (requests) loader?.applyDashPolicy(this.session.player, requests);
    await this.session.start();
    return file;
  }

  /** Goes on with the same stream at another address. Keeps the place, and the chosen tracks and quality. */
  async renew(url: string): Promise<void> {
    if (this.session) await this.session.renew(url);
    else this.url = url;
  }

  /** Reports a failure that ends playback. Subscribe before initialization. */
  onPlaybackError(callback: (error: PlaybackErrorDetail) => void): () => void {
    this.errors.add(callback);
    return () => this.errors.delete(callback);
  }

  /** Reports a connection or device that is too slow for the stream, and `null` once that is over. */
  onPlaybackWarning(callback: (warning: PlaybackWarning | null) => void): () => void {
    return this.warnings.subscribe(callback);
  }

  /** Reports changes of the tracks, the quality and the metadata. Subscribe at any time. */
  onMetadataChange(callback: () => void): () => void {
    this.changes.add(callback);
    return () => this.changes.delete(callback);
  }

  getPlaybackPath(): PlaybackPath | null {
    return this.session && { engine: 'shaka', audioDecoder: 'browser' };
  }

  getAudioTracks(): AudioTrack[] {
    return this.session?.audioTracks ?? [];
  }

  getActiveAudioTrackId(): string | null {
    return this.session?.activeAudioId ?? null;
  }

  async switchAudioTrack(trackId: string): Promise<void> {
    this.session?.selectAudio(trackId);
  }

  getSubtitles(): Subtitle[] {
    return this.session?.subtitles.list() ?? [];
  }

  /** The selected subtitle, or `-1` when off. A forced track that nobody picked counts as off. */
  getActiveSubtitleTrackId(): string {
    return this.session?.subtitles.activeId ?? '-1';
  }

  /** Selects a subtitle. `-1` turns them off, except for forced ones, which need `forced: false`. */
  async switchSubtitle(trackId: string, { forced = true }: { forced?: boolean } = {}): Promise<void> {
    this.session?.subtitles.select(trackId, forced);
  }

  /** The sizes of the video, the smallest first. */
  getQualityLevels(): QualityLevel[] {
    return this.session?.qualityLevels ?? [];
  }

  /** The quality that plays, or `-1` while that is not known. */
  getCurrentLevel(): number {
    return this.session?.currentLevel ?? -1;
  }

  /** The quality that was asked for, or `-1` when it adapts to the connection. */
  getRequestedLevel(): number {
    return this.session?.requestedLevel ?? -1;
  }

  /** Keeps one quality. `-1` lets it adapt to the connection again. */
  setQualityLevel(levelIndex: number): void {
    this.session?.selectLevel(levelIndex);
  }

  getMetadata(): Partial<VideoMetadata> {
    return this.session?.metadata ?? {};
  }

  /** The part of a live stream that can be played, or `null` for a recording. */
  getLiveWindow(): LiveWindow | null {
    return this.session?.liveWindow ?? null;
  }

  /** Seeks within the live window, or to its live edge. */
  seekLive(time?: number): void {
    this.session?.seekLive(time);
  }

  destroy(): void {
    this.destroyed = true;
    this.errors.clear();
    this.changes.clear();
    this.warnings.stop();
    this.session?.destroy();
    this.session = null;
  }
}
