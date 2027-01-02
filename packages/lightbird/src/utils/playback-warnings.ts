import type { StreamDescription } from '../support/decode-support';

export type PlaybackWarningCode = 'audio_unsupported' | 'decoder_slow' | 'network_slow';

/** A problem that does not stop playback. Safe to serialize. */
export interface PlaybackWarning {
  /**
   * `audio_unsupported`: the picture plays without sound, because the browser
   * does not decode the audio. `decoder_slow`: the device cannot decode the
   * video fast enough. `network_slow`: the media arrives too slowly.
   */
  code: PlaybackWarningCode;
  /** Text for the viewer. */
  message: string;
  /** Short name of the audio codec that cannot be decoded, such as `ac3`, when it is known. */
  codec?: string;
}

export interface WatchOptions {
  /** FFmpeg's log about the file. Audio is only judged when this or `streams` is given. */
  logs?: string;
  /** The file's audio and video streams in file order. Used instead of `logs`. */
  streams?: StreamDescription[];
  /** True for media that is downloaded while it plays. */
  network?: boolean;
  /** True for a picture that LightBird decodes. The browser then runs dry when that is too slow. */
  software?: boolean;
  /** True for a video that has played before, and may be waiting for data now. Its checks start at once. */
  started?: boolean;
  /** Called when the browser plays no sound. Returns whether another decoder took over. */
  replaceAudio?: () => boolean;
}

/** Holds a player's warning listeners, and loads the checks once a listened-to video plays. */
export class PlaybackWarnings {
  private readonly listeners = new Set<(warning: PlaybackWarning | null) => void>();
  private current: PlaybackWarning | null = null;
  private watching?: AbortController;

  get wanted(): boolean {
    return this.listeners.size > 0;
  }

  subscribe(callback: (warning: PlaybackWarning | null) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  watch(video: HTMLVideoElement, options: WatchOptions): void {
    this.stop();
    if (!this.wanted && !options.replaceAudio) return;
    const { signal } = this.watching = new AbortController();
    const start = () => {
      void import('../support/watch-playback').then(({ watchPlayback }) =>
        watchPlayback(video, options, signal, warning => {
          if (warning?.code !== 'audio_unsupported' || !options.replaceAudio?.()) this.emit(warning);
        }),
      ).catch(() => {});
    };
    if (options.started) start();
    // The first progress of playback, so that nothing here delays the first frame.
    else video.addEventListener('timeupdate', start, { once: true, signal });
  }

  stop(): void {
    this.watching?.abort();
    this.emit(null);
  }

  private emit(warning: PlaybackWarning | null): void {
    if (warning === this.current) return;
    this.current = warning;
    this.listeners.forEach(callback => callback(warning));
  }
}

/**
 * Reports the warnings of a video that no LightBird player opened, from when it plays until the
 * signal aborts. `network` is for media that is downloaded while it plays.
 *
 * @experimental
 */
export function watchPlaybackWarnings(
  video: HTMLVideoElement,
  onWarning: (warning: PlaybackWarning | null) => void,
  { signal, network }: { signal: AbortSignal; network?: boolean },
): void {
  if (signal.aborted) return;
  const warnings = new PlaybackWarnings();
  warnings.subscribe(onWarning);
  warnings.watch(video, { network, started: video.played.length > 0 });
  signal.addEventListener('abort', () => warnings.stop(), { once: true });
}
