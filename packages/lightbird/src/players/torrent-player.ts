import type { EmbeddedMedia } from '../engine/embedded-media';
import { TorrentSource, type TorrentBytes } from '../source/torrent-source';
import type { AudioTrack, Chapter, HLSPlayerFile, PlaybackPath, Subtitle } from '../types';
import { PlaybackError } from '../utils/playback-error';
import { PlaybackWarnings, type PlaybackWarning } from '../utils/playback-warnings';
import { buildAudioTracks, buildSubtitleTracks, toTrackInfo } from '../utils/track-lists';
import type { VideoPlayer } from '../video-processor';

export interface TorrentPlayerFile extends TorrentBytes {
  name: string;
}

/**
 * Plays a video of a torrent while it downloads. The browser plays the stream that the
 * service worker serves, and the media engine reads the tracks inside the file from the
 * same downloaded pieces.
 */
export class TorrentPlayer implements VideoPlayer {
  /** Resolves once the tracks are known, which takes until the start of the file has arrived. */
  tracksReady: Promise<void> = Promise.resolve();
  private readonly lifetime = new AbortController();
  private readonly warnings = new PlaybackWarnings();
  private readonly listeners = new Set<() => void>();
  private readonly subtitleTracks = new Map<string, number>();
  private media: EmbeddedMedia | null = null;
  private subtitleCanvas: HTMLCanvasElement | null = null;
  private video: HTMLVideoElement | null = null;
  private audioTracks: AudioTrack[] = [];
  private activeAudioTrack: string | null = null;

  constructor(
    private readonly url: string,
    private readonly file: TorrentBytes,
    private readonly subtitleFiles: TorrentPlayerFile[] = [],
  ) {}

  async initialize(video: HTMLVideoElement): Promise<HLSPlayerFile> {
    this.video = video;
    video.src = this.url;
    // A video whose tracks cannot be read still plays.
    this.tracksReady = this.readTracks(video).catch(() => {});
    return { url: this.url, qualityLevels: [] };
  }

  private async readTracks(video: HTMLVideoElement): Promise<void> {
    const { signal } = this.lifetime;
    const { EmbeddedMedia } = await import('../engine/embedded-media');
    if (signal.aborted) return;
    const media = await EmbeddedMedia.open(video, new TorrentSource(this.file), {
      signal,
      onAudioError: () => this.leaveSoundToBrowser(),
    });
    if (signal.aborted) return media.close();
    this.media = media;
    media.setSubtitleCanvas(this.subtitleCanvas);

    const support = await media.browserSupport();
    if (signal.aborted) return;
    const track = media.preferredTrack;
    // A browser plays the first track that it can decode.
    const native = support.findIndex((status) => status !== 'unsupported');
    if (native < 0 && track >= 0) {
      this.playSound(track);
      return;
    }
    this.listAudio(native);
    this.warnings.watch(video, {
      streams: media.descriptions,
      // With a track that the browser says it can play, the silence can be part of the film.
      ...(track >= 0 && !support.includes('supported') && {
        replaceAudio: () => {
          this.playSound(track);
          this.listeners.forEach((listener) => listener());
          return true;
        },
      }),
    });
  }

  private playSound(track: number): void {
    const { media, video } = this;
    if (!media || !video) return;
    if (!media.isPlaying) this.warnings.watch(video, {});
    media.play(track);
    this.listAudio(track);
  }

  /** After a failure. The picture goes on, and the viewer is told why there is no sound. */
  private leaveSoundToBrowser(): void {
    const { media, video } = this;
    if (!media || !video) return;
    media.stop();
    this.warnings.watch(video, { streams: media.descriptions });
  }

  /**
   * Lists the audio tracks that can be chosen. A browser cannot change the track of a
   * stream, so while the sound is its own there is only the one that plays.
   */
  private listAudio(active: number): void {
    const { audio, isPlaying } = this.media!;
    this.audioTracks = buildAudioTracks(toTrackInfo(audio))
      .filter((_, index) => (isPlaying ? audio[index].decodable : index === active));
    this.activeAudioTrack = active < 0 ? null : String(active);
  }

  getAudioTracks(): AudioTrack[] {
    return this.audioTracks;
  }

  getPlaybackPath(): PlaybackPath {
    return { engine: 'native', audioDecoder: this.media?.isPlaying ? 'media-engine' : 'browser' };
  }

  getActiveAudioTrackId(): string | null {
    return this.activeAudioTrack;
  }

  getSubtitles(): Subtitle[] {
    return this.media ? buildSubtitleTracks(toTrackInfo(this.media.subtitles), this.subtitleTracks) : [];
  }

  getChapters(): Chapter[] {
    return this.media?.chapters ?? [];
  }

  /** The subtitle files that come with the video, each as soon as it has been downloaded. */
  async *getSubtitleFiles(): AsyncGenerator<File, void, undefined> {
    const { signal } = this.lifetime;
    for (const file of this.subtitleFiles) {
      const bytes = await new TorrentSource(file).read(0, file.length, signal).catch(() => undefined);
      if (signal.aborted) return;
      if (bytes?.length === file.length) yield new File([bytes as BlobPart], file.name);
    }
  }

  async switchAudioTrack(trackId: string): Promise<void> {
    if (!this.audioTracks.some(({ id }) => id === trackId)) throw new RangeError(`Invalid audio track ID ${trackId}`);
    if (this.media?.isPlaying) this.playSound(Number(trackId));
  }

  async switchSubtitle(trackId: string): Promise<void> {
    const { media } = this;
    media?.hideSubtitle();
    const track = this.subtitleTracks.get(trackId);
    if (!media || track === undefined) return;
    if (!media.subtitles[track].text) throw new PlaybackError('unsupported', 'decode', 'mkv');
    await media.showSubtitle(track, trackId);
  }

  setSubtitleCanvas(canvas: HTMLCanvasElement | null): void {
    this.subtitleCanvas = canvas;
    this.media?.setSubtitleCanvas(canvas);
  }

  onMetadataChange(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  onPlaybackWarning(callback: (warning: PlaybackWarning | null) => void): () => void {
    return this.warnings.subscribe(callback);
  }

  destroy(): void {
    this.lifetime.abort();
    this.listeners.clear();
    this.warnings.stop();
    this.media?.close();
    this.media = null;
    this.video?.querySelectorAll('track[data-mkv-id]').forEach((track) => track.remove());
    this.video = null;
  }
}
