import shaka from 'shaka-player/dist/shaka-player.dash-es2021.js';
import type { MediaRenewalOptions } from '../source/media-kind';
import type { SourceRenewal } from '../source/source-renewal';
import type { AudioTrack, QualityLevel, VideoMetadata } from '../types';
import { getLanguageName } from '../utils/language-names';
import { PlaybackError, type PlaybackErrorDetail } from '../utils/playback-error';
import { describeDashError, isAccessError, readDashError, type DashFailure } from './dash-error';
import { DashSubtitles } from './dash-subtitles';
import { detachableVideo } from './detachable-video';
import { seekInWindow, type LiveWindow } from '../utils/live-window';
import { parseHlsCodec } from '../utils/stream-codec';

// Safari 13 to 15 can lose part of a segment after SourceBuffer.abort(). It may only be installed once.
shaka.polyfill.MediaSource.install();

/** A request is tried as often as with hls.js. */
const RETRIES = { maxAttempts: 4, baseDelay: 400, backoffFactor: 2, timeout: 30_000 };
/** How long a live stream waits for a server that is away. */
const LIVE_OUTAGE_MS = 20_000;
/** Until the length of the segments is known. */
const SEGMENT_SECONDS = 2;

/** The session itself has ended what was going on. */
const { LOAD_INTERRUPTED, OPERATION_ABORTED, OBJECT_DESTROYED } = shaka.util.Error.Code;
const INTERRUPTIONS: readonly number[] = [LOAD_INTERRUPTED, OPERATION_ABORTED, OBJECT_DESTROYED];

/** The settings to change. Shaka itself accepts any object, and only warns about it in the console. */
type Settings<T> = { [K in keyof T]?: T[K] extends readonly unknown[] | ((...args: never[]) => unknown) ? T[K]
  : T[K] extends object ? Settings<T[K]> : T[K] };

const CHANGES = ['trackschanged', 'audiotrackschanged', 'adaptation', 'variantchanged', 'textchanged', 'loaded', 'manifestupdated'];

type VideoTrack = shaka.extern.VideoTrack;
type EngineAudioTrack = shaka.extern.AudioTrack;

/** Does not change with the manifest or its address, unlike the numbers that Shaka gives. */
const audioId = ({ language, label, roles, channelsCount, codecs }: EngineAudioTrack): string =>
  'dash:' + encodeURIComponent(JSON.stringify([language, label ?? '', roles, channelsCount, codecs]));

function audioName({ label, language, roles }: EngineAudioTrack, index: number): string {
  if (label) return label;
  const name = language && language !== 'und' ? getLanguageName(language) ?? language : `Track ${index + 1}`;
  const role = roles.find(value => value !== 'main');
  return role ? `${name} (${role})` : name;
}

const sameLevel = (a: VideoTrack, b: VideoTrack): boolean => a.height === b.height && a.bandwidth === b.bandwidth;

/** Chooses the qualities of a stream. `picked` returns the one that the viewer wants to keep. */
class AbrManager extends shaka.abr.SimpleAbrManager {
  private variants: shaka.extern.Variant[] = [];

  constructor(private readonly video: HTMLVideoElement, private readonly picked: () => VideoTrack | undefined) {
    super();
  }

  /** It watches the size of the element, which the browser refuses for a stand-in. It only reads from it. */
  override setMediaElement(): void {
    super.setMediaElement(this.video);
  }

  override setVariants(variants: shaka.extern.Variant[], isLowLatency: boolean): boolean {
    this.variants = variants;
    return super.setVariants(variants, isLowLatency) === true;
  }

  /** Shaka also asks for a new address and another audio track, which must not change what was picked. */
  override chooseVariant(preferFastSwitching?: boolean): shaka.extern.Variant {
    const level = this.picked();
    const distance = ({ video }: shaka.extern.Variant) => Math.abs((video?.bandwidth ?? 0) - (level?.bandwidth ?? 0));
    const best = level && this.variants.filter(({ video }) => video?.height === level.height).sort((a, b) => distance(a) - distance(b))[0];
    return best ?? super.chooseVariant(preferFastSwitching);
  }
}

/** One stream in the video element. It stays the same when the stream changes its address. */
export class DashSession {
  readonly player = new shaka.Player();
  readonly subtitles: DashSubtitles;
  private readonly handle: ReturnType<typeof detachableVideo>;
  private readonly events = new AbortController();
  private renewal: SourceRenewal | null = null;
  /** Set by a failure that ends playback, until the next address. */
  private failed = false;
  /** The failure was reported. Nothing is requested until the next address. */
  private ended = false;
  /** What ends a live stream whose requests fail: `true` for its manifest, `false` for the rest. */
  private readonly outages = new Map<boolean, { failure: DashFailure; timer: ReturnType<typeof setTimeout> }>();
  /** The quality that the viewer picked. */
  private level: VideoTrack | undefined;
  /** Where the next address starts, or `null` before there is a place. */
  private position: number | null = null;
  /** The stream of this address has loaded, so a position of zero is a place. */
  private loaded = false;
  /** Whether the viewer was at the live edge when the video last moved. It falls behind while an address is refused. */
  private followsLive = false;
  /** The next start belongs at the live edge, unless the viewer picks an earlier moment before that. */
  private rejoins = false;

  constructor(
    private readonly video: HTMLVideoElement,
    private url: string,
    private readonly options: MediaRenewalOptions,
    private readonly host: { report(error: PlaybackErrorDetail): void; changed(): void },
    renewal?: typeof import('../source/source-renewal'),
  ) {
    const { player } = this;
    this.handle = detachableVideo(video);
    this.subtitles = new DashSubtitles(player, video, () => this.activeAudio?.language, host.changed);
    // Shaka counts the parameters of the callbacks.
    this.configure({
      abrFactory: () => new AbrManager(video, () => this.level),
      // Shaka would take a quality out of the menu for 30 seconds after a moment with many dropped frames.
      abr: { droppedFrames: false },
      manifest: { retryParameters: RETRIES },
      streaming: {
        retryParameters: RETRIES,
        // A subtitle that does not load must not stop the video.
        ignoreTextStreamFailures: true,
        // onError decides about it.
        failureCallback: (_error: shaka.util.Error) => {},
      },
      accessibility: { handleForcedSubtitlesAutomatically: false },
      textDisplayFactory: (_player: shaka.Player) => this.subtitles.display,
    });
    player.addEventListener('error', event => this.onError('detail' in event ? event.detail : undefined));
    player.addEventListener('loaded', () => {
      this.loaded = true;
      // Another address may not have the quality that was picked. Before this, Shaka still chooses the first one.
      if (this.level && this.requestedLevel < 0) this.adapt();
    });
    player.addEventListener('segmentappended', () => {
      const manifest = this.outages.get(true);
      this.endOutages();
      // Some live streams play on without their manifest. Once their segments stop too, the wait has its limit.
      if (manifest) this.startOutage(manifest.failure);
    });
    const network = player.getNetworkingEngine();
    const { RequestType } = shaka.net.NetworkingEngine;
    // A paused stream with a full buffer loads no segments. Shaka's own event also comes after a failed update.
    network?.registerResponseFilter(type => {
      if (type === RequestType.MANIFEST) this.endOutages(true);
    });
    network?.registerRequestFilter(type => {
      // A manifest can name a license server. Without this, such a stream would play in some browsers.
      if (type === RequestType.LICENSE || type === RequestType.SERVER_CERTIFICATE) throw new Error('Protected streams are not supported.');
      // Shaka would go on asking for a live manifest. Unloading it would lose the picture and the place.
      if (this.ended) throw new Error('The stream has ended with an error.');
    });
    CHANGES.forEach(name => player.addEventListener(name, () => {
      if (this.events.signal.aborted) return;
      this.subtitles.update();
      host.changed();
    }));
    video.addEventListener('timeupdate', () => {
      // Emptied for another address, which says nothing about the viewer.
      if (!video.readyState) return;
      const live = this.liveWindow;
      this.followsLive = !!live && video.currentTime >= live.target - this.segmentSeconds;
    }, { signal: this.events.signal });
    video.addEventListener('seeking', () => {
      const { buffered, currentTime } = video;
      const live = this.liveWindow;
      if (live && currentTime < live.target - this.segmentSeconds) this.rejoins = false;
      // What failed may not be needed any more, and then nothing would end the outage.
      const loaded = Array.from({ length: buffered.length }, (_, i) => buffered.start(i) <= currentTime && currentTime < buffered.end(i));
      if (loaded.includes(true)) this.endOutages(false);
    }, { signal: this.events.signal });
    video.addEventListener('playing', () => {
      const live = this.rejoins ? this.liveWindow : null;
      this.rejoins = false;
      // The time that loading took would stay as a delay.
      if (live && video.currentTime < live.target) this.seekLive();
    }, { signal: this.events.signal });
    if (renewal) this.allowRenewal(renewal);
  }

  /** Resolves once the element waits for the stream. Failures after that are reported. */
  async start(): Promise<void> {
    if (!shaka.Player.isBrowserSupported()) throw new PlaybackError('unsupported', 'manifest', 'dash');
    await this.player.attach(this.handle.element);
    if (!this.events.signal.aborted) void this.load(null);
  }

  private async load(startTime: number | null): Promise<void> {
    await this.player.load(this.url, startTime, 'application/dash+xml').catch((error: unknown) => this.onError(error));
  }

  private onError(error: unknown): void {
    if (this.failed || this.events.signal.aborted) return;
    const failure = readDashError(error);
    if (failure && this.survives(failure)) return;
    this.fail(failure, error);
  }

  private fail(failure: DashFailure | null, error?: unknown): void {
    this.failed = true;
    this.endOutages();
    const detail = describeDashError(failure, error);
    if (this.renewal) this.renewal.handle(detail);
    else this.report(detail);
  }

  private report = (error: PlaybackErrorDetail): void => {
    this.ended = true;
    this.host.report(error);
  };

  /** Whether playback goes on in spite of the error. */
  private survives(failure: DashFailure): boolean {
    if (INTERRUPTIONS.includes(failure.code)) return true;
    // The error page of a proxy often lacks CORS headers. In a live stream that has played, that is an outage.
    const outage = failure.policy?.code === 'cors' && this.player.isDynamic() && this.video.played.length > 0;
    // Going on by itself does not help a live manifest whose address has expired.
    if (!outage && isAccessError(failure) && (failure.manifest || !failure.recoverable)) return false;
    if (failure.category !== shaka.util.Error.Category.NETWORK || !this.player.isDynamic()) return failure.recoverable;
    // A server that is away for a moment does not end a live stream. Shaka would wait for it for ever.
    const known = this.outages.get(failure.manifest);
    if (known) known.failure = failure;
    else this.startOutage(failure);
    if (!failure.recoverable) this.player.retryStreaming(1);
    return true;
  }

  /** Waits with a timer, because a server that does not answer at all causes no further error for a long time. */
  private startOutage(failure: DashFailure): void {
    const away = { failure, timer: setTimeout(() => this.fail(away.failure), LIVE_OUTAGE_MS) };
    this.outages.set(failure.manifest, away);
  }

  /** Ends the wait for the manifest (`true`), for the rest (`false`), or for both. */
  private endOutages(manifest?: boolean): void {
    this.outages.forEach(({ timer }, kind) => {
      if (manifest !== undefined && kind !== manifest) return;
      clearTimeout(timer);
      this.outages.delete(kind);
    });
  }

  private allowRenewal({ SourceRenewal }: typeof import('../source/source-renewal')): SourceRenewal {
    return this.renewal ??= new SourceRenewal(this.video, this.options, {
      url: () => this.url,
      open: this.open,
      report: this.report,
    });
  }

  async renew(url: string): Promise<void> {
    // Without waiting, so that it replaces a request whose answer is about to come.
    if (this.renewal) return this.renewal.renew(url);
    const module = await import('../source/source-renewal');
    if (!this.events.signal.aborted) await this.allowRenewal(module).renew(url);
  }

  private configure(settings: Settings<shaka.extern.PlayerConfiguration>): void {
    this.player.configure(settings);
  }

  private open = async (url: string): Promise<void> => {
    const { player, video, renewal } = this;
    if (!renewal) return;
    // A live stream has the same times at every address. Who follows it goes on at its edge.
    const follows = this.followsLive && !video.paused;
    // A live stream that starts later than at zero has not got to its place yet.
    if (video.currentTime || (this.loaded && !this.liveWindow?.start)) this.position = video.currentTime;
    this.loaded = false;
    this.rejoins = follows;
    this.url = url;
    this.failed = false;
    this.ended = false;
    this.endOutages();
    await renewal.reopen(() => player.unload(), 0);
    // Another address may have come in the meantime.
    if (this.events.signal.aborted || this.url !== url) return;
    void this.load(follows ? null : this.position);
  };

  private adapt(): void {
    this.level = undefined;
    this.configure({ abr: { enabled: true } });
  }

  private get activeAudio(): EngineAudioTrack | undefined {
    return this.player.getAudioTracks().find(({ active }) => active);
  }

  get audioTracks(): AudioTrack[] {
    return this.player.getAudioTracks().map((track, index) => ({
      id: audioId(track),
      name: audioName(track, index),
      lang: track.language && track.language !== 'und' ? track.language : 'unknown',
    }));
  }

  get activeAudioId(): string | null {
    const active = this.activeAudio;
    return active ? audioId(active) : null;
  }

  selectAudio(id: string): void {
    const track = this.player.getAudioTracks().find(other => audioId(other) === id);
    if (!track) return;
    const { language, label, roles, channelsCount, spatialAudio, accessibilityPurpose } = track;
    this.configure({ preferredAudio: [{
      language, label: label ?? '', role: roles[0] ?? '', channelCount: channelsCount ?? 0, codec: '', spatialAudio,
      accessibilityPurpose: accessibilityPurpose ?? '',
    }] });
    if (!track.active) this.player.selectAudioTrack(track);
  }

  /** Other views, such as one with sign language, are not another quality. */
  private get levels(): VideoTrack[] {
    const tracks = this.player.getVideoTracks();
    const roles = String((tracks.find(({ active }) => active) ?? tracks[0])?.roles);
    return tracks.filter(track => String(track.roles) === roles)
      .sort((a, b) => (a.height ?? 0) - (b.height ?? 0) || a.bandwidth - b.bandwidth);
  }

  get qualityLevels(): QualityLevel[] {
    return this.levels.map(({ height, bandwidth }, index) => ({
      index,
      height: height ?? 0,
      bitrate: bandwidth,
      name: height ? `${height}p` : `Level ${index + 1}`,
    }));
  }

  get currentLevel(): number {
    return this.levels.findIndex(({ active }) => active);
  }

  get requestedLevel(): number {
    const { level } = this;
    return level ? this.levels.findIndex(other => sameLevel(other, level)) : -1;
  }

  selectLevel(index: number): void {
    const level = this.levels[index];
    if (!level) {
      this.adapt();
      return;
    }
    this.level = level;
    this.configure({ abr: { enabled: false } });
    if (!level.active) this.player.selectVideoTrack(level, true);
  }

  get metadata(): Partial<VideoMetadata> {
    const { levels } = this;
    const active = levels.find(level => level.active);
    if (!active && !this.activeAudio) return {};
    return {
      container: 'DASH',
      videoCodec: parseHlsCodec(active?.codecs),
      videoBitrate: active?.bandwidth ?? null,
      frameRate: active?.frameRate ?? null,
      streamRenditions: levels.length,
      audioTracks: this.player.getAudioTracks().map((track, index) => ({
        index,
        codec: track.codecs,
        channels: track.channelsCount,
        sampleRate: track.audioSamplingRate,
        language: track.language,
        bitrate: null,
      })),
    };
  }

  private get segmentSeconds(): number {
    return this.player.getStats().maxSegmentDuration || SEGMENT_SECONDS;
  }

  get liveWindow(): LiveWindow | null {
    const { player, segmentSeconds } = this;
    if (!player.isDynamic()) return null;
    const range = player.seekRange();
    const start = Math.max(0, range.start);
    const edge = Math.max(start, range.end);
    return {
      // An event has an end, and keeps its beginning until then.
      kind: player.isInProgress() ? 'event' : 'live',
      start,
      edge,
      // The edge moves on all the time. Starting right there would leave the viewer behind at once.
      target: Math.max(start, edge - segmentSeconds),
      canSeek: edge - start >= 3 * segmentSeconds,
    };
  }

  seekLive(time?: number): void {
    seekInWindow(this.video, this.liveWindow, time);
  }

  destroy(): void {
    this.events.abort();
    this.endOutages();
    this.renewal?.destroy();
    this.subtitles.destroy();
    this.handle.detach();
    // Its source is gone by now, which some of its last steps do not expect.
    void this.player.destroy().catch(() => {});
  }
}
