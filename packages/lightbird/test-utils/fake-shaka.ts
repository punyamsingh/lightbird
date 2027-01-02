/** Stands in for Shaka's player, which needs Media Source Extensions. The rest of Shaka is the real one. */
import type shaka from 'shaka-player/dist/shaka-player.dash-es2021.js';

type Extern<T extends 'audio' | 'video' | 'text'> = {
  audio: shaka.extern.AudioTrack; video: shaka.extern.VideoTrack; text: shaka.extern.TextTrack;
}[T];

/** An object of which the test only needs some fields. Those are checked. */
export const stub = <T>(fields: Partial<T>): T => fields as T;

export class FakePlayer {
  static supported = true;
  static readonly instances: FakePlayer[] = [];
  static isBrowserSupported = () => FakePlayer.supported;

  audio: Partial<Extern<'audio'>>[] = [];
  video: Partial<Extern<'video'>>[] = [];
  text: Partial<Extern<'text'>>[] = [];
  live: 'no' | 'live' | 'event' = 'no';
  range = { start: 0, end: 60 };
  config: shaka.extern.PlayerConfiguration[] = [];
  filters: shaka.extern.RequestFilter[] = [];
  responseFilters: shaka.extern.ResponseFilter[] = [];
  private readonly listeners = new Map<string, Set<(event: Event) => void>>();

  attach = jest.fn().mockResolvedValue(undefined);
  load = jest.fn<Promise<void>, [string, number | null, string]>().mockResolvedValue(undefined);
  unload = jest.fn().mockResolvedValue(undefined);
  destroy = jest.fn().mockResolvedValue(undefined);
  retryStreaming = jest.fn(() => true);
  selectVideoTrack = jest.fn((track: Partial<Extern<'video'>>) =>
    this.video.forEach(other => { other.active = other === track; }));
  selectAudioTrack = jest.fn((track: Partial<Extern<'audio'>>) =>
    this.audio.forEach(other => { other.active = other === track; }));
  selectTextTrack = jest.fn((track: Partial<Extern<'text'>> | null) =>
    this.text.forEach(other => { other.active = other === track; }));

  constructor() { FakePlayer.instances.push(this); }
  configure(settings: shaka.extern.PlayerConfiguration) { this.config.push(settings); }
  getAudioTracks = () => this.audio;
  getVideoTracks = () => this.video;
  getTextTracks = () => this.text;
  isDynamic = () => this.live !== 'no';
  isInProgress = () => this.live === 'event';
  seekRange = () => this.range;
  getStats = () => ({ maxSegmentDuration: 2 });
  getNetworkingEngine = () => ({
    registerRequestFilter: (filter: shaka.extern.RequestFilter) => this.filters.push(filter),
    registerResponseFilter: (filter: shaka.extern.ResponseFilter) => this.responseFilters.push(filter),
  });
  /** A request that the server answers. Throws when a filter does not let it out. */
  ask(type: shaka.net.NetworkingEngine.RequestType) {
    this.filters.forEach(filter => filter(type, stub<shaka.extern.Request>({})));
    this.responseFilters.forEach(filter => filter(type, stub<shaka.extern.Response>({})));
  }
  /** What Shaka starts with, or changes to, when it asks the quality manager. */
  chosen() {
    const abr = this.config[0].abrFactory();
    const variants = this.video.map(video => stub<shaka.extern.Variant>({ video: stub<shaka.extern.Stream>({ height: video.height, bandwidth: video.bandwidth }) }));
    abr.setVariants(variants, false);
    return abr.chooseVariant(false);
  }
  addEventListener(name: string, listener: (event: Event) => void) {
    this.listeners.set(name, (this.listeners.get(name) ?? new Set()).add(listener));
  }
  emit(name: string, detail?: unknown) {
    const event = Object.assign(new Event(name), detail === undefined ? {} : { detail });
    this.listeners.get(name)?.forEach(listener => listener(event));
  }
}

export const fakeShaka = () => {
  const real = jest.requireActual<typeof shaka>('shaka-player/dist/shaka-player.dash-es2021.js');
  return { __esModule: true, default: { ...real, Player: FakePlayer } };
};
