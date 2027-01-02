import { PlaybackError } from '../utils/playback-error';
import { assessStream, type DecodeStatus, type StreamDescription } from '../support/decode-support';
import type { ByteSource } from '../source/byte-source';
import { PREVIEW, type PreviewableVideo } from '../utils/preview-source';
import { AudioOutput } from './audio-output';
import { canPlayFragments, FragmentPlayer } from './fragment-player';
import { MediaEngine } from './media-engine';
import type { AudioStreamInfo, SubtitleStreamInfo, VideoStreamInfo } from './protocol';
import { SubtitleFeed } from './subtitle-feed';
import { isUnplayable, videoCodecError } from './undecodable';
import type { CueCanvas } from '../subtitles/cue-canvas';
import type { Chapter, SoftwareVideo } from '../types';

/**
 * How long the browser may still take to show a frame of the file itself, once it is known that the
 * file can play piece by piece instead, or not at all. Firefox takes seconds to open a large file.
 */
const NATIVE_HEAD_START_MS = 1000;
/**
 * Pictures that are decoded here are not compressed. A browser takes at least 100 MB of them in
 * pieces, and phones may take less.
 */
const DECODED_AHEAD_BYTES = 64 * 1024 * 1024;
const DECODED_BEHIND = 1;
/** Pixels across the picture that stands in while the element has none. */
const STILL_WIDTH = 1280;

export interface EmbeddedMediaOptions {
  signal: AbortSignal;
  /** The sound that `play` started has failed. The picture goes on. */
  onAudioError: (error: unknown) => void;
  /** `stream` has given the element this address. */
  onStream?: (url: string) => void;
}

/** Playback goes on without the file, so nobody else says why something is missing. */
function warnAboutFile(error: unknown): void {
  const { detail, message } = error as PlaybackError;
  if (detail?.code === 'worker_asset') console.warn(`LightBird: ${message}`);
}

/**
 * The tracks inside a file that a video element plays, and the sound of those that the
 * browser cannot decode. The element keeps showing the picture.
 */
export class EmbeddedMedia {
  readonly audio: AudioStreamInfo[];
  readonly subtitles: SubtitleStreamInfo[];
  readonly chapters: Chapter[];
  /** Not set for music, also when it has a cover image. */
  private readonly picture: VideoStreamInfo | undefined;
  private fragments: FragmentPlayer | null = null;
  /** The audio track that was last chosen, and whether the browser plays it with `fragments`. */
  private track = -1;
  /** Counts the calls of `stream` that start something. */
  private request = 0;
  private browserSound = false;
  /** What the element played before `fragments`, if that was a whole file. */
  private original: string | undefined;
  /** Whether it had to go back to that. */
  private refused = false;
  /** The file that `fragments` could not go on without. */
  private missing: PlaybackError | undefined;
  /** Whether the element plays the file without its sound, which then comes from here. */
  private silentFile = false;
  /** Takes the still picture away. */
  private endStill: (() => void) | undefined;
  private preview: FragmentPlayer | null = null;
  private output: AudioOutput | null = null;
  private readonly shown = new Map<number, { element: HTMLTrackElement; loaded: Promise<void>; feed: SubtitleFeed }>();
  private activeSubtitle = -1;
  private canvas: HTMLCanvasElement | null = null;
  private drawing: CueCanvas | null = null;

  static async open(video: HTMLVideoElement, file: Blob | ByteSource, options: EmbeddedMediaOptions): Promise<EmbeddedMedia> {
    const engine = await MediaEngine.open(file, { signal: options.signal }).catch((error) => {
      warnAboutFile(error);
      throw error;
    });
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
    this.picture = streams.find((stream): stream is VideoStreamInfo => stream.type === 'video' && !stream.attachedPicture);
  }

  get hasVideo(): boolean {
    return this.picture !== undefined;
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
    return support.map(({ status }, track) => (this.isWma(track) ? 'unsupported' : status));
  }

  /** Windows Media Audio. No browser plays it, and none has a name to ask for it by. */
  private isWma(track: number): boolean {
    return this.audio[track].codec.startsWith('wma');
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
    this.track = track;
    if (!this.fragments) this.silentFile = true;
    if (this.needsPieces) {
      void this.stream(track, this.video.currentTime);
      return;
    }
    const source = this.engine.audio(this.audio[track].index);
    if (this.output) this.output.setSource(source);
    else this.output = new AudioOutput(this.video, source, {
      onError: (error) => {
        warnAboutFile(error);
        this.options.onAudioError(error);
      },
    });
  }

  /**
   * Firefox never starts a file that has Windows Media Audio in any of its tracks, so the element gets the
   * picture alone. It does already when there are fragments, and cannot when it refused them.
   */
  private get needsPieces(): boolean {
    return this.audio.some((_stream, track) => this.isWma(track)) && !!this.options.onStream &&
      !this.fragments && !this.refused && this.canStream;
  }

  /** Leaves the sound to the browser again. */
  stop(): void {
    this.output?.destroy();
    this.output = null;
  }

  /** Whether the element plays what `stream` gives it. */
  get isStreaming(): boolean {
    return this.fragments !== null;
  }

  /** Whether the browser says that it can play the picture piece by piece. */
  private get canStream(): boolean {
    return !!this.form && canPlayFragments(this.streamType());
  }

  /** What the browser gets: the packets of the file, or pictures that are decoded here. */
  private get form() {
    return this.picture?.mp4 ?? this.picture?.decoded;
  }

  /** Set while the picture is decoded here. */
  get softwareVideo(): SoftwareVideo | undefined {
    return this.fragments && this.picture!.decoded ? { codec: this.picture!.codec, reason: 'unsupported_codec' } : undefined;
  }

  /**
   * Whether the browser has no decoder for the picture, so that no copy of it in another container
   * can play either. H.264 never counts: every browser has one, and files can name a wrong level.
   */
  private get isUndecodable(): boolean {
    if (this.picture && !this.form && isUnplayable(this.picture.codec)) return true;
    // A transport stream does not say which HEVC it has, so this asks for the most common one.
    const type = this.picture?.mp4 ? this.streamType() : this.picture?.codec === 'hevc' && 'video/mp4; codecs="hvc1.1.6.L93.B0"';
    return !!type && this.picture!.codec !== 'h264' && !this.canStream &&
      // An empty answer is about the codec only if the container alone is accepted.
      !this.video.canPlayType(type) && !!this.video.canPlayType('video/mp4');
  }

  /** Ends a check whether the browser plays the file itself, when its answer is no longer worth a wait. */
  limitProbe(probe: AbortController): void {
    if (this.canStream || this.isUndecodable) setTimeout(() => probe.abort(), NATIVE_HEAD_START_MS);
  }

  /**
   * Gives the element the file piece by piece, for a browser that can decode the picture but
   * cannot read the file. The sound comes from the browser where it can decode that as well,
   * and from here otherwise.
   *
   * Resolves to the audio track that plays, or -1 when none can. `undefined` means that the
   * browser shows no picture this way, or that `track` cannot be played. Without `track`, it throws
   * when the browser cannot decode the picture, as converting the file copies that as it is, or when
   * the files that decode it here are missing.
   *
   * With `from`, the element goes on from there as it did before: at the same speed, and paused or not.
   * Where the browser plays both the old track and the new one, the picture goes on without a break.
   * A file that the element played itself comes back when it shows no picture this way.
   */
  async stream(track?: number, from?: number): Promise<number | undefined> {
    if (track === undefined && this.isUndecodable) throw videoCodecError(this.picture!.codec);
    // The picture needs no change when the sound comes from here already.
    if (track !== undefined && this.isPlaying && this.audio[track]?.decodable) {
      this.play(track);
      return track;
    }
    if (!this.canStream || this.refused) return undefined;
    // Sound that is decoded here as well can be of any kind.
    const fits = (index: number) => !this.picture!.decoded && !!this.audio[index]?.mp4 && canPlayFragments(this.streamType(index));
    const plays = (stream: AudioStreamInfo, index: number) => stream.decodable || fits(index);
    if (track === undefined) {
      const marked = this.audio.findIndex((stream, index) => stream.default && plays(stream, index));
      track = marked >= 0 ? marked : this.audio.findIndex(plays);
    } else if (!this.audio[track] || !plays(this.audio[track], track)) {
      return undefined;
    }
    const native = fits(track);
    const { fragments } = this;
    const request = ++this.request;
    if (!fragments) this.original = from === undefined ? undefined : this.video.src;
    if (fragments && native && this.browserSound) {
      this.track = track;
      const source = this.engine.fragments(this.picture!.index, this.audio[track].index);
      if (await fragments.replace(source, this.streamType(track), this.options.signal)) return track;
      // A later call, or the end of playback, has taken over.
      if (this.request !== request || !this.fragments) return undefined;
      // Unless the sound had gaps, and already plays from here.
      if (this.fragments === fragments) this.startStream(track, native, this.video.currentTime);
    } else {
      this.startStream(track, native, from);
    }
    const player = this.fragments!;
    if (await player.ready(this.options.signal)) return track;
    // Another call, or the end of playback, has replaced it.
    if (this.fragments === player) {
      this.stopStream();
      this.stop();
      const { original, video } = this;
      if (original && !this.options.signal.aborted) {
        this.refused = true;
        const goOn = this.holdState();
        const { currentTime } = video;
        video.src = original;
        video.currentTime = currentTime;
        this.options.onStream?.(original);
        goOn();
        // The viewer may have chosen another track by now.
        if (this.silentFile && this.audio[this.track]?.decodable) {
          this.play(this.track);
          return this.track;
        }
      }
      if (from === undefined && this.missing) throw this.missing;
    }
    return undefined;
  }

  /** Before the element gets another source. */
  stopStream(): void {
    this.fragments?.destroy();
    this.preview?.destroy();
    this.fragments = this.preview = null;
    delete (this.video as PreviewableVideo)[PREVIEW];
  }

  private streamType(track?: number): string {
    const names = [this.form!.name, ...(track === undefined ? [] : [this.audio[track].mp4!.name])];
    return `video/mp4; codecs="${names.join(',')}"`;
  }

  private startStream(track: number, native: boolean, from?: number): FragmentPlayer {
    const { video, engine, picture } = this;
    const goOn = from === undefined ? undefined : this.holdState();
    this.stopStream();
    this.stop();
    this.track = track;
    this.browserSound = native;
    this.missing = undefined;
    const { duration } = engine.info;
    const { decoded } = picture!;
    const sound = native ? track : undefined;
    const player: FragmentPlayer = new FragmentPlayer(video, engine.fragments(picture!.index, native ? this.audio[track].index : undefined), {
      type: this.streamType(sound),
      duration,
      from,
      ...(decoded && { ahead: Math.min(30, DECODED_AHEAD_BYTES / decoded.bytesPerSecond), behind: DECODED_BEHIND }),
      onError: (error) => {
        // Sound with gaps would stop the browser. Played from here, it does not.
        const code = (error as PlaybackError).detail?.code;
        if (code === 'worker_asset') this.missing = error as PlaybackError;
        if (!native || code !== 'audio_codec' || !this.audio[this.track].decodable || this.fragments !== player) return false;
        this.startStream(this.track, false, video.currentTime);
        return true;
      },
    });
    this.fragments = player;
    (video as PreviewableVideo)[PREVIEW] = (target) => {
      this.preview?.destroy();
      this.preview = new FragmentPlayer(target, engine.preview(picture!.index), { type: this.streamType(), duration, ahead: 0.5 });
    };
    this.options.onStream?.(player.url);
    if (!native && track >= 0) this.play(track);
    goOn?.();
    return player;
  }

  /** Before the element gets a new address, which resets its speed and pauses it. The result undoes both. */
  private holdState(): () => void {
    const { video } = this;
    const { paused, playbackRate } = video;
    this.showStill();
    return () => {
      video.playbackRate = playbackRate;
      if (!paused) void video.play().catch(() => {});
    };
  }

  /** Keeps the current picture on the element, which shows none from a new address up to its first frame. */
  private showStill(): void {
    const { video } = this;
    const { videoWidth, videoHeight, readyState } = video;
    if (this.endStill || !videoWidth || readyState < 2) return;
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(videoWidth, STILL_WIDTH);
    canvas.height = Math.round(canvas.width * videoHeight / videoWidth);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const poster = video.getAttribute('poster');
    video.poster = canvas.toDataURL('image/jpeg');
    const end = this.endStill = () => {
      this.endStill = undefined;
      video.removeEventListener('loadeddata', end);
      if (poster === null) video.removeAttribute('poster');
      else video.poster = poster;
    };
    video.addEventListener('loadeddata', end);
  }

  /**
   * Puts the cues of a subtitle track in a hidden `<track>` with this id. They arrive
   * while the video plays.
   */
  async showSubtitle(track: number, id: string): Promise<void> {
    this.hideSubtitle();
    const { index, text, decodable } = this.subtitles[track];
    if (!text && !decodable) throw new PlaybackError('unsupported', 'decode', 'mkv');
    let shown = this.shown.get(track);
    if (!shown) {
      const element = document.createElement('track');
      const loaded = loadEmpty(element);
      element.kind = 'subtitles';
      element.setAttribute('data-id', id);
      element.setAttribute('data-mkv-id', id);
      const feed = new SubtitleFeed(this.video, element.track, this.engine.subtitles(index), (error) => {
        console.error('MKVPlayer: Failed to read subtitle', error);
      });
      shown = { element, loaded, feed };
      this.shown.set(track, shown);
    }
    this.activeSubtitle = track;
    if (!shown.element.isConnected) this.video.appendChild(shown.element);
    shown.element.track.mode = 'hidden';
    // Loading removes the cues that are there.
    await shown.loaded;
    if (this.activeSubtitle !== track) return;
    shown.feed.start();
    await this.draw();
  }

  /** Stops reading cues. */
  hideSubtitle(): void {
    this.shown.get(this.activeSubtitle)?.feed.stop();
    this.activeSubtitle = -1;
    this.stopDrawing();
  }

  /** Draws subtitles that have styles or are pictures on a canvas that covers the video. */
  setSubtitleCanvas(canvas: HTMLCanvasElement | null): void {
    if (canvas === this.canvas) return;
    this.stopDrawing();
    this.canvas = canvas;
    void this.draw();
  }

  private async draw(): Promise<void> {
    const { canvas, video, activeSubtitle } = this;
    const shown = this.shown.get(activeSubtitle);
    if (!canvas || !shown) return;
    const { text, header } = this.subtitles[activeSubtitle];
    if (text && header === undefined) return;
    const { element: { track }, feed } = shown;
    const create = await (header === undefined
      ? import('../subtitles/picture-subtitles').then(({ PictureSubtitles }) => () => new PictureSubtitles(canvas, video, track, feed.screens))
      : import('../subtitles/styled-subtitles').then(({ StyledSubtitles }) => () => new StyledSubtitles(canvas, video, track, header, feed.events))
    ).catch((error) => {
      console.error('The code that draws this subtitle could not be loaded', error);
    });
    if (!create || this.canvas !== canvas || this.activeSubtitle !== activeSubtitle) return;
    this.stopDrawing();
    this.drawing = create();
    feed.onEvent = this.drawing.refresh;
  }

  private stopDrawing(): void {
    this.drawing?.destroy();
    this.drawing = null;
    for (const { feed } of this.shown.values()) feed.onEvent = undefined;
  }

  close(): void {
    this.endStill?.();
    this.stopStream();
    this.stop();
    this.hideSubtitle();
    this.engine.close();
  }
}

/** Gives a track an empty file, so that it counts as loaded for whoever shows its cues. */
function loadEmpty(element: HTMLTrackElement): Promise<void> {
  const url = URL.createObjectURL(new Blob(['WEBVTT\n\n'], { type: 'text/vtt' }));
  return new Promise((resolve) => {
    const done = () => {
      URL.revokeObjectURL(url);
      resolve();
    };
    element.addEventListener('load', done, { once: true });
    element.addEventListener('error', done, { once: true });
    element.src = url;
  });
}
