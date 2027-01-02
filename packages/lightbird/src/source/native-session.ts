import { describeNativePlaybackError, type PlaybackErrorDetail } from '../utils/playback-error';
import { loadRequestPolicy } from './load-request-policy';
import type { MediaSourceOptions } from './media-kind';
import { SourceRenewal } from './source-renewal';

/** A URL in the video element with a request policy, or with an address that can be renewed. */
export class NativeSession {
  private readonly events = new AbortController();
  private readonly renewal: SourceRenewal;
  private restoreAccess?: () => void;
  private opening = 0;

  constructor(
    private readonly video: HTMLVideoElement,
    private url: string,
    private readonly options: MediaSourceOptions,
    report: (error: PlaybackErrorDetail) => void,
  ) {
    this.renewal = new SourceRenewal(video, options, {
      url: () => this.url,
      open: next => this.open(next, load => this.renewal.reopen(load, video.currentTime)),
      report,
    });
    if (!options.renewSource) return;
    // Before the listeners of the page, which must not see an error that a new address makes up for.
    video.addEventListener('error', event => {
      if (!video.error) return;
      event.stopImmediatePropagation();
      const error = describeNativePlaybackError(video.error);
      if (error.code !== 'aborted') this.renewal.handle(error);
    }, { capture: true, signal: this.events.signal });
  }

  async open(url = this.url, start = (load: () => void) => load()): Promise<void> {
    const { video, options: { requests } } = this;
    const opening = ++this.opening;
    const policy = requests && await loadRequestPolicy();
    // Closed, or replaced by a newer address.
    if (opening !== this.opening || this.events.signal.aborted) return;
    this.restoreAccess?.();
    this.restoreAccess = undefined;
    if (policy && requests) this.restoreAccess = policy.applyNativePolicy(video, requests, url, ['media'], 'native');
    this.url = url;
    start(() => { video.src = url; });
  }

  renew(url: string): Promise<void> {
    return this.renewal.renew(url);
  }

  destroy(): void {
    const { video } = this;
    this.events.abort();
    this.renewal.destroy();
    if (video.getAttribute('src') === this.url) {
      video.removeAttribute('src');
      video.load();
    }
    this.restoreAccess?.();
  }
}
