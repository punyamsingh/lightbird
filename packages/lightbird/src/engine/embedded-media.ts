import { assessStream, type DecodeStatus, type StreamDescription } from '../support/decode-support';
import { AudioOutput } from './audio-output';
import { MediaEngine } from './media-engine';
import type { AudioStreamInfo, SubtitleStreamInfo } from './protocol';
import type { Chapter } from '../types';

export interface EmbeddedMediaOptions {
  signal: AbortSignal;
  /** The sound that `play` started has failed. The picture goes on. */
  onAudioError: (error: unknown) => void;
}

/**
 * The tracks inside a file that a video element plays, and the sound of those that the
 * browser cannot decode. The element keeps showing the picture.
 */
export class EmbeddedMedia {
  readonly audio: AudioStreamInfo[];
  readonly subtitles: SubtitleStreamInfo[];
  readonly chapters: Chapter[];
  /** False for music, also when it has a cover image. */
  readonly hasVideo: boolean;
  private output: AudioOutput | null = null;

  static async open(video: HTMLVideoElement, file: File, options: EmbeddedMediaOptions): Promise<EmbeddedMedia> {
    const engine = await MediaEngine.open(file, { signal: options.signal });
    return new EmbeddedMedia(video, engine, options);
  }

  private constructor(
    private readonly video: HTMLVideoElement,
    private readonly engine: MediaEngine,
    private readonly options: EmbeddedMediaOptions,
  ) {
    const { streams, chapters } = engine.info;
    this.audio = streams.filter((stream): stream is AudioStreamInfo => stream.type === 'audio');
    this.subtitles = streams.filter((stream): stream is SubtitleStreamInfo => stream.type === 'subtitle');
    this.chapters = chapters;
    this.hasVideo = streams.some((stream) => stream.type === 'video' && !stream.attachedPicture);
  }

  /** The track to start with, or -1 when none can be decoded here. */
  get preferredTrack(): number {
    const marked = this.audio.findIndex((stream) => stream.default && stream.decodable);
    return marked >= 0 ? marked : this.audio.findIndex((stream) => stream.decodable);
  }

  /** The audio tracks as the decode checks describe them. */
  get descriptions(): StreamDescription[] {
    return this.audio.map((stream) => ({
      type: 'audio',
      codec: stream.codec,
      profile: stream.profile,
      channels: stream.channels || undefined,
      sampleRate: stream.sampleRate || undefined,
    }));
  }

  /** What the browser says about decoding each audio track. */
  async browserSupport(): Promise<DecodeStatus[]> {
    const support = await Promise.all(this.descriptions.map((stream) => assessStream(stream)));
    return support.map(({ status }) => status);
  }

  /** Whether the sound comes from here instead of the browser. */
  get isPlaying(): boolean {
    return this.output !== null;
  }

  /**
   * Plays an audio track in step with the picture. Only for a file whose audio the browser
   * leaves out, or both would be heard.
   */
  play(track: number): void {
    const source = this.engine.audio(this.audio[track].index);
    if (this.output) this.output.setSource(source);
    else this.output = new AudioOutput(this.video, source, { onError: this.options.onAudioError });
  }

  /** Leaves the sound to the browser again. */
  stop(): void {
    this.output?.destroy();
    this.output = null;
  }

  close(): void {
    this.stop();
    this.engine.close();
  }
}
