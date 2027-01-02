import type { EmbeddedMedia } from '../engine/embedded-media';
import { HttpSource, type HttpMedia, type HttpSourceOptions } from '../source/http-source';
import type { PlaybackErrorDetail } from '../utils/playback-error';
import type { MKVPlayer, MKVPlayerFile } from './mkv-player';

export interface RemoteMkv {
  name: string;
  media: HttpMedia;
  options: HttpSourceOptions;
  /** The whole file, for what cannot be played piece by piece. */
  download(url: string, signal: AbortSignal): Promise<File>;
}

/**
 * Plays an MKV on a server that answers byte ranges, reading only what playback needs. The video
 * element gets it piece by piece, also in browsers that can read MKV files themselves: so one
 * reader makes every request, under one policy, and a new address takes over during playback.
 *
 * It gets the class that it extends. The entry has that one, and importing it here would move it
 * out of the entry into a file of its own, which compresses worse.
 */
export function createRemoteMkvPlayer(Base: typeof MKVPlayer, remote: RemoteMkv): MKVPlayer {
  class RemoteMkvPlayer extends Base {
    private source: HttpSource | undefined;
    private url: string;
    private whole: Promise<File> | undefined;
    /** Whether what plays is read from the server. It still is while `whole` loads for another audio track. */
    private readsServer = false;
    private readonly errorListeners = new Set<(error: PlaybackErrorDetail) => void>();

    constructor() {
      super(new File([], remote.name));
      this.url = remote.media.url;
    }

    onPlaybackError(callback: (error: PlaybackErrorDetail) => void): () => void {
      this.errorListeners.add(callback);
      return () => this.errorListeners.delete(callback);
    }

    async initialize(video: HTMLVideoElement): Promise<MKVPlayerFile> {
      this.readsServer = !this.whole;
      if (this.whole) return super.initialize(video);
      const signal = this.begin(video);
      const source = this.source = new HttpSource(remote.media, remote.options);
      source.renew(this.url);
      const opening = this.openMedia(video, source, signal);
      // Also closes the source.
      const discard = () => opening.then((media) => media.close(), () => source.close());
      try {
        if (await this.playStream(opening, signal)) {
          this.reportReadErrors(video, source, signal);
          return this.playerFile;
        }
        // Without the file, downloading all of it would fail as well.
        if (source.error) throw source.error;
        void discard();
        await this.downloadFile(signal);
        this.readsServer = false;
      } catch (error) {
        void discard();
        this.checkActive(signal);
        this.cancel();
        throw error;
      }
      return super.initialize(video);
    }

    async renew(url: string): Promise<void> {
      this.url = url;
      this.source?.renew(url);
    }

    /** FFmpeg can only convert a file that is here. */
    protected async remux(track: number, signal: AbortSignal): Promise<string | undefined> {
      await this.downloadFile(signal);
      return super.remux(track, signal);
    }

    protected watchStream(media: EmbeddedMedia): void {
      super.watchStream(media, this.readsServer);
    }

    private async downloadFile(signal: AbortSignal): Promise<void> {
      const { lifetime } = this;
      this.whole ??= remote.download(this.source?.address ?? this.url, lifetime!.signal);
      try {
        this.file = await this.whole;
      } catch (error) {
        this.whole = undefined;
        throw error;
      }
      this.checkActive(signal);
      this.playerFile.file = this.file;
    }

    /** The element only knows that reading has failed. The source knows why. */
    private reportReadErrors(video: HTMLVideoElement, source: HttpSource, signal: AbortSignal): void {
      video.addEventListener('error', (event) => {
        if (!video.error || !source.error || !this.isStreaming) return;
        event.stopImmediatePropagation();
        for (const report of this.errorListeners) report(source.error.detail);
      }, { capture: true, signal });
    }

    destroy(): void {
      super.destroy();
      this.source?.close();
    }
  }
  return new RemoteMkvPlayer();
}
