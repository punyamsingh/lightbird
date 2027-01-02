/**
 * Test double for `@lightbird/core`, wired in via `moduleNameMapper` in
 * `jest.config.ts`. The element only ever reaches core through a dynamic
 * `import('@lightbird/core')`, so this mock keeps the suite fast and free of
 * FFmpeg.wasm / hls.js without losing coverage of the core-routed paths.
 */

import type { Subtitle } from '../../lightbird/src/types';
import { prepareRemoteSource } from '../../lightbird/src/source/prepare-remote-source';
import { inferMediaSourceType, type MediaSourceOptions } from '../../lightbird/src/source';
import type { PlaybackErrorDetail } from '../../lightbird/src/utils/playback-error';
import type { PlaybackWarning } from '../../lightbird/src/utils/playback-warnings';

/** Audio tracks the next-created mock player will report. Set in a test. */
export let nextAudioTracks: { id: string; name: string; lang: string }[] = [];

/** Configure the audio tracks the next `createVideoPlayer()` will expose. */
export function __setNextAudioTracks(
  tracks: { id: string; name: string; lang: string }[],
): void {
  nextAudioTracks = tracks;
}

export const configureLightBird = jest.fn();

export interface MockQualityLevel {
  index: number;
  height: number;
  bitrate: number;
  name: string;
}

/** Quality levels the next-created mock HLS player will report. */
let nextQualityLevels: MockQualityLevel[] = [];

/** Configure the quality levels the next HLS `createVideoPlayer()` will expose. */
export function __setNextQualityLevels(levels: MockQualityLevel[]): void {
  nextQualityLevels = levels;
}

/** Subtitles the next-created mock player will report. Set in a test. */
let nextSubtitles: Subtitle[] = [];

/** Configure the subtitles the next `createVideoPlayer()` will expose. */
export function __setNextSubtitles(subtitles: Subtitle[]): void {
  nextSubtitles = subtitles;
}

export class MockVideoPlayer {
  initializedWith: HTMLVideoElement | null = null;
  destroyed = false;
  tracksReady: Promise<void> = Promise.resolve();
  /** Reports a warning, or that it is gone, to the element. */
  emitWarning: (warning: PlaybackWarning | null) => void = () => {};
  /** Reports a failure that ends playback to the element. */
  reportError: (error: PlaybackErrorDetail) => void = () => {};
  readonly switchAudioTrackCalls: string[] = [];
  /** Addresses that the element moved this player to. */
  readonly renewedWith: string[] = [];
  audioTracks: { id: string; name: string; lang: string }[];

  readonly subtitles = nextSubtitles;
  subtitleCanvas: HTMLCanvasElement | null = null;

  constructor(public readonly source: File | string) {
    this.audioTracks = nextAudioTracks;
  }

  async initialize(videoElement: HTMLVideoElement): Promise<{ url: string }> {
    this.initializedWith = videoElement;
    if (typeof this.source === 'string') {
      videoElement.src = this.source;
    }
    return { url: typeof this.source === 'string' ? this.source : 'blob:mock-mkv' };
  }

  onPlaybackError(callback: (error: PlaybackErrorDetail) => void): () => void {
    this.reportError = callback;
    return () => {};
  }

  onPlaybackWarning(callback: (warning: PlaybackWarning | null) => void): () => void {
    this.emitWarning = callback;
    return () => {};
  }

  getAudioTracks(): { id: string; name: string; lang: string }[] {
    return this.audioTracks;
  }

  getSubtitles(): Subtitle[] {
    return this.subtitles;
  }

  setSubtitleCanvas(canvas: HTMLCanvasElement | null): void {
    this.subtitleCanvas = canvas;
  }

  async switchAudioTrack(id: string): Promise<void> {
    this.switchAudioTrackCalls.push(id);
  }

  /** As the core player: each chosen subtitle gets a text track of its own. */
  async switchSubtitle(id: string): Promise<void> {
    if (id === '-1' || this.initializedWith?.querySelector(`[data-mkv-id="${id}"]`)) return;
    const track = document.createElement('track');
    track.dataset.mkvId = id;
    this.initializedWith?.append(track);
  }

  async renew(url: string): Promise<void> {
    this.renewedWith.push(url);
  }

  destroy(): void {
    this.destroyed = true;
  }
}

/** Stands in for a streaming engine. As there, a pinned level plays only once it is loaded. */
class MockStreamPlayer extends MockVideoPlayer {
  levels = nextQualityLevels;
  requestedLevel = -1;
  playingLevel = -1;
  activeAudioTrackId: string | null = null;
  private readonly listeners = new Set<() => void>();

  getQualityLevels(): MockQualityLevel[] {
    return this.levels;
  }

  getRequestedLevel(): number {
    return this.requestedLevel;
  }

  getCurrentLevel(): number {
    return this.playingLevel;
  }

  setQualityLevel(index: number): void {
    this.requestedLevel = index;
  }

  getActiveAudioTrackId(): string | null {
    return this.activeAudioTrackId;
  }

  async switchAudioTrack(id: string): Promise<void> {
    await super.switchAudioTrack(id);
    this.activeAudioTrackId = id;
  }

  onMetadataChange(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  /** Reports a manifest update, a level switch or an audio change. */
  emitMetadataChange(): void {
    this.listeners.forEach((callback) => callback());
  }
}

export class HLSPlayer extends MockStreamPlayer {}
export class DashPlayer extends MockStreamPlayer {}

interface CreatedPlayerRecord {
  source: File | string;
  options?: MediaSourceOptions;
  player: MockVideoPlayer;
}

/** Every player created via the mocked factory, in call order. */
export const createdPlayers: CreatedPlayerRecord[] = [];

/** Clears recorded calls — call from `beforeEach`. */
export function __resetCoreMock(): void {
  createdPlayers.length = 0;
  nextAudioTracks = [];
  nextQualityLevels = [];
  nextSubtitles = [];
}

export function createVideoPlayer(
  source: File | string,
  _subtitles?: File[],
  _onProgress?: unknown,
  options?: MediaSourceOptions,
): MockVideoPlayer {
  // MKV sources arrive as a downloaded File. A native URL comes here only with a request policy or a media ID.
  const Player = typeof source !== 'string' || options?.type === 'native' ? MockVideoPlayer
    : (options?.type ?? inferMediaSourceType(source)) === 'dash' ? DashPlayer : HLSPlayer;
  const player = new Player(source);
  createdPlayers.push({ source, player, options });
  return player;
}

export async function prepareVideoPlayer(url: string, options: MediaSourceOptions): Promise<MockVideoPlayer> {
  const { source } = await prepareRemoteSource(url, options);
  return createVideoPlayer(source);
}

export class SubtitleConverter {
  static async convertSrtToVtt(srtContent: string): Promise<string> {
    return `WEBVTT\n\n${srtContent}`;
  }
}
export { describePlaybackError, describeNativePlaybackError, playbackRequestError } from '../../lightbird/src/utils/playback-error';
