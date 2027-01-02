/**
 * Fullscreen of a player on each of its routes: the browser's, for the element of the player, the
 * video fullscreen of an iPhone, and what the page around the player does itself. Both players of
 * LightBird use it.
 * @see docs/public-api.md
 */

type SafariVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
};

/** @experimental */
export interface FullscreenControllerOptions {
  /** What goes fullscreen. */
  container: HTMLElement;
  /** The video in it, for browsers that only have fullscreen for videos. */
  video?: HTMLVideoElement | null;
  /**
   * Asks the page first, with `true` to enter and `false` to leave. Return `true` when the page does
   * it itself. It then calls `report()` once it is done.
   */
  onRequest?: (fullscreen: boolean) => boolean;
  onChange?: (isFullscreen: boolean) => void;
}

/** In a shadow tree, `document.fullscreenElement` names the host of the tree instead. */
const fillsScreen = (element: Element | null | undefined) =>
  !!element && [document, element.getRootNode() as Document].some((root) => root.fullscreenElement === element);

/** The element in `container` that has the focus, also inside its shadow tree. */
function focusIn(container: HTMLElement): HTMLElement | null {
  const active = (container.getRootNode() as Document).activeElement;
  return active && container.contains(active) ? (active.shadowRoot?.activeElement ?? active) as HTMLElement : null;
}

/**
 * Enters and leaves fullscreen, and tells when that has happened. A request that is refused changes
 * nothing. Afterwards the focus is where it was, unless something else has taken it.
 * @experimental
 */
export class FullscreenController {
  private current = false;
  private reported = false;
  private returnTo: HTMLElement | null = null;
  private readonly events = new AbortController();
  private readonly video: SafariVideo | null | undefined;

  constructor(private readonly options: FullscreenControllerOptions) {
    this.video = options.video;
    const { signal } = this.events;
    document.addEventListener('fullscreenchange', this.update, { signal });
    this.video?.addEventListener('webkitbeginfullscreen', this.update, { signal });
    this.video?.addEventListener('webkitendfullscreen', this.update, { signal });
    this.update();
  }

  /** On any route. */
  get isFullscreen(): boolean {
    return this.current;
  }

  /** Whether this browser has a fullscreen for the player. A page can have its own all the same. */
  get isSupported(): boolean {
    return !!(this.options.container.requestFullscreen || this.video?.webkitEnterFullscreen);
  }

  /** Call it from a click or a key press, as browsers want it. */
  toggle(): void {
    void this.request(!this.current);
  }

  /** The page tells that it has made the player fill the screen, or that this is over. */
  report(fullscreen: boolean): void {
    if (this.events.signal.aborted) return;
    this.reported = fullscreen;
    // Only the browser's own fullscreen ends with Escape by itself.
    if (fullscreen) document.addEventListener('keydown', this.onKeyDown, { signal: this.events.signal });
    else document.removeEventListener('keydown', this.onKeyDown);
    this.update();
  }

  destroy(): void {
    this.events.abort();
    this.returnTo = null;
  }

  private async request(fullscreen: boolean): Promise<void> {
    const { options: { container, onRequest }, video } = this;
    const target = fullscreen ? focusIn(container) : null;
    if (fullscreen) this.returnTo = target;
    if (onRequest?.(fullscreen)) return;
    try {
      if (!fullscreen) {
        if (video?.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
        else if (fillsScreen(container) || fillsScreen(video)) await document.exitFullscreen();
      } else if (container.requestFullscreen) {
        try {
          await container.requestFullscreen();
        } catch (error) {
          if (!video?.webkitEnterFullscreen) throw error;
          if (!this.events.signal.aborted) video.webkitEnterFullscreen();
        }
      } else {
        // An iPhone has fullscreen for videos only.
        video?.webkitEnterFullscreen?.();
      }
    } catch (error) {
      // Another request can have set its own by now.
      if (!this.current && this.returnTo === target) this.returnTo = null;
      console.error('Fullscreen unavailable', error);
    }
  }

  private readonly update = (): void => {
    const { options: { container, onChange }, video } = this;
    const fullscreen = this.reported || fillsScreen(container) || fillsScreen(video) || !!video?.webkitDisplayingFullscreen;
    if (fullscreen === this.current) return;
    this.current = fullscreen;
    onChange?.(fullscreen);
    if (fullscreen) {
      // The page can take its time over a request, and the focus can have moved since.
      this.returnTo = focusIn(container) ?? this.returnTo;
      return;
    }
    const { returnTo } = this;
    this.returnTo = null;
    if ((document.activeElement ?? document.body) === document.body && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  };

  /** A menu or dialog that closes with Escape prevents its default. */
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.fullscreenElement) return;
    event.preventDefault();
    void this.request(false);
  };
}
