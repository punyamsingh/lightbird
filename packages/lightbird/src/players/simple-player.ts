import type { EmbeddedMedia } from "../engine/embedded-media";
import type { AudioTrack, PlaybackPath, Subtitle } from "../types";
import { subtitleFileLabel } from "../utils/language-names";
import { PlaybackWarnings, type PlaybackWarning } from "../utils/playback-warnings";
import { buildSubtitleTracks, toTrackInfo } from "../utils/track-lists";

export interface SimplePlayerFile {
  name: string;
  file: File;
  url: string;
  externalSubtitles?: Subtitle[];
}

export class SimplePlayer {
  private file: SimplePlayerFile;
  private videoElement: HTMLVideoElement | null = null;
  private lifetime?: AbortController;
  private media?: EmbeddedMedia;
  /** The subtitles inside the file, and the position of each in `media.subtitles`. */
  private embedded: Subtitle[] = [];
  private readonly embeddedTracks = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private readonly warnings = new PlaybackWarnings();

  constructor(file: File, externalSubtitles: File[] = []) {
    this.file = {
      name: file.name,
      file,
      url: URL.createObjectURL(file),
      externalSubtitles: []
    };

    // Process external subtitle files
    this.processExternalSubtitles(externalSubtitles);
  }

  private async processExternalSubtitles(subtitleFiles: File[]) {
    const subtitles: Subtitle[] = [];
    
    for (let i = 0; i < subtitleFiles.length; i++) {
      const file = subtitleFiles[i];
      const url = URL.createObjectURL(file);
      
      // Detect language from filename (e.g., "movie.en.srt" -> "en")
      const langMatch = file.name.match(/\.([a-z]{2,3})\.(?:srt|vtt)$/i);
      const lang = langMatch ? langMatch[1] : 'unknown';
      
      subtitles.push({
        id: String(i),
        name: subtitleFileLabel(file.name, lang),
        lang,
        type: 'external',
        url
      });
    }
    
    this.file.externalSubtitles = subtitles;
  }

  async initialize(videoElement: HTMLVideoElement): Promise<SimplePlayerFile> {
    this.videoElement = videoElement;
    this.lifetime?.abort();
    const { signal } = this.lifetime = new AbortController();
    this.media = undefined;
    this.embedded = [];
    this.embeddedTracks.clear();
    this.warnings.watch(videoElement, {});
    if (/\.(mp4|m4v|mov)$/i.test(this.file.name)) videoElement.addEventListener('canplay', () => {
      // Chromium counts the audio that it has decoded. By now there is some if it can.
      const silent = !(videoElement as { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
      void import('../engine/mp4-tracks')
        .then(({ openMissingTracks }) => openMissingTracks(videoElement, this.file.file, signal, silent,
          streams => this.warnings.watch(videoElement, { streams })))
        .then((media) => { if (media && !signal.aborted) this.listEmbedded(media); })
        .catch(() => {}); // The video plays on without them.
    }, { once: true, signal });
    
    // Set video source
    videoElement.src = this.file.url;
    
    // Add external subtitles as tracks
    if (this.file.externalSubtitles) {
      for (const subtitle of this.file.externalSubtitles) {
        if (subtitle.url) {
          const track = document.createElement('track');
          track.kind = 'subtitles';
          track.label = subtitle.name;
          track.srclang = subtitle.lang;
          track.src = subtitle.url;
          track.setAttribute('data-id', subtitle.id);
          videoElement.appendChild(track);
        }
      }
    }
    
    return this.file;
  }

  private listEmbedded(media: EmbeddedMedia): void {
    this.media = media;
    const files = this.file.externalSubtitles?.length ?? 0;
    buildSubtitleTracks(toTrackInfo(media.subtitles), new Map()).forEach((subtitle, track) => {
      if (!media.subtitles[track].text) return;
      // The IDs before it belong to the subtitle files.
      const id = String(files + track);
      this.embeddedTracks.set(id, track);
      this.embedded.push({ ...subtitle, id });
    });
    if (this.embedded.length) this.listeners.forEach((listener) => listener());
  }

  /** Called when subtitles are found inside the file, which happens once it can play. */
  onMetadataChange(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  /** Reports audio that cannot be played and a device that is too slow, and `null` once that is over. */
  onPlaybackWarning(callback: (warning: PlaybackWarning | null) => void): () => void {
    return this.warnings.subscribe(callback);
  }

  getPlaybackPath(): PlaybackPath {
    return { engine: 'native', audioDecoder: this.media?.isPlaying ? 'media-engine' : 'browser' };
  }

  getAudioTracks(): AudioTrack[] {
    // Simple player relies on browser's native audio track handling
    // Return empty array as we can't access embedded tracks without complex parsing
    return [];
  }

  getSubtitles(): Subtitle[] {
    return [...this.file.externalSubtitles ?? [], ...this.embedded];
  }

  switchAudioTrack(trackId: string): Promise<void> {
    // For simple player, audio track switching is handled by the browser natively
    // This is a no-op as we rely on native track selection UI
    return Promise.resolve();
  }

  switchSubtitle(trackId: string): Promise<void> {
    if (!this.videoElement) return Promise.resolve();
    this.media?.hideSubtitle();

    // Disable all current subtitles first
    const tracks = this.videoElement.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = 'disabled';
    }

    if (trackId === '-1') {
      return Promise.resolve();
    }

    const embedded = this.embeddedTracks.get(trackId);
    if (embedded !== undefined) return this.media!.showSubtitle(embedded, trackId);

    // Find and enable the requested track by looking through track elements
    const trackElements = this.videoElement.querySelectorAll('track');
    for (let i = 0; i < trackElements.length; i++) {
      const trackElement = trackElements[i] as HTMLTrackElement;
      
      if (trackElement.getAttribute('data-id') === trackId) {
        // Also makes the browser load it.
        if (tracks[i]) tracks[i].mode = 'hidden';
        break;
      }
    }

    return Promise.resolve();
  }

  destroy(): void {
    this.lifetime?.abort();
    this.listeners.clear();
    this.warnings.stop();
    this.videoElement?.querySelectorAll('track[data-mkv-id]').forEach((track) => track.remove());
    // Clean up object URLs
    if (this.file.url.startsWith('blob:')) {
      URL.revokeObjectURL(this.file.url);
    }
    
    if (this.file.externalSubtitles) {
      for (const subtitle of this.file.externalSubtitles) {
        if (subtitle.url?.startsWith('blob:')) {
          URL.revokeObjectURL(subtitle.url);
        }
      }
    }
  }

  static isCompatible(file: File): boolean {
    const fileName = file.name.toLowerCase();
    const supportedExtensions = ['.mp4', '.webm', '.ogv', '.avi', '.mov', '.wmv', '.flv'];
    
    // Check if browser can play this format natively
    return supportedExtensions.some(ext => fileName.endsWith(ext)) || 
           file.type.startsWith('video/');
  }
}
