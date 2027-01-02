import type { CaptionLook, CaptionPosition, CaptionSettings } from './caption-settings';
import { setCaptionOffset, watchCues } from './caption-clock';

/** On a video whose own captions have to make way. The style sheet of the player hides them. */
export const CAPTIONS_DRAWN = 'lb-captions-drawn';

/** How far a press may wander, in pixels, and still be a click. */
const DRAG_FROM = 5;

type Css = Record<string, string>;

const OUTLINE = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]
  .map(([x, y]) => `${x * 0.06}em ${y * 0.06}em 0.04em #000`).join(', ');
const LOOKS: Record<Exclude<CaptionLook, 'default'>, Css> = {
  'white-on-black': { color: '#fff', 'background-color': '#000' },
  'yellow-on-black': { color: '#ff0', 'background-color': '#000' },
  'black-on-white': { color: '#000', 'background-color': '#fff' },
  'white-outline': { color: '#fff', 'text-shadow': OUTLINE },
  'yellow-outline': { color: '#ff0', 'text-shadow': OUTLINE },
};
/**
 * What captions look like before anything is chosen: as the React player draws them, or as browsers do.
 * The page can set another colour, background and font. What the viewer chooses replaces them.
 */
const USUAL = {
  player: {
    font: { 'font-family': 'var(--lb-caption-font, "Netflix Sans", "Helvetica Neue", Helvetica, Arial, sans-serif)', 'font-weight': 'bolder' },
    size: 'clamp(1em, 5cqi, 2em)',
    look: { color: 'var(--lb-caption-color, #fff)', 'background-color': 'var(--lb-caption-background, transparent)', 'text-shadow': '#000 0 0 7px' },
  },
  browser: {
    font: { 'font-family': 'var(--lb-caption-font, sans-serif)' },
    size: 'max(0.8em, 5cqmin)',
    look: { color: 'var(--lb-caption-color, #fff)', 'background-color': 'var(--lb-caption-background, rgba(0, 0, 0, 0.8))' },
  },
} as const;

/** The style of caption text, also for a sample of it in a menu. */
export function captionCss(look: CaptionLook, usual: 'player' | 'browser' = 'player'): Css {
  return { ...USUAL[usual].font, ...(look === 'default' ? USUAL[usual].look : LOOKS[look]) };
}

const apply = (element: HTMLElement, css: Css) =>
  Object.entries(css).forEach(([name, value]) => element.style.setProperty(name, value));

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' };

/** The text of a cue with its bold, italic and underlined parts. Other markup is left out. */
function cueContent(text: string): DocumentFragment {
  const content = document.createDocumentFragment();
  let parent: Node = content;
  for (const [token, close, tag] of text.matchAll(/<(\/?)([a-z]*)[^>]*>|[^<]+|</gi)) {
    const name = tag?.toLowerCase();
    if (name === undefined) {
      parent.appendChild(document.createTextNode(token.replace(/&(\w+);/g, (all, entity) => ENTITIES[entity] ?? all)));
    } else if (name === 'br') {
      parent.appendChild(document.createTextNode('\n'));
    } else if (name === 'b' || name === 'i' || name === 'u') {
      if (!close) parent = parent.appendChild(document.createElement(name));
      else if (parent.nodeName.toLowerCase() === name) parent = parent.parentNode!;
    }
  }
  return content;
}

interface Place {
  /** In percent of the free room, so that the text is never cut off. */
  x: number;
  y: number;
  /** Lines to keep free above the text, or below it when negative. */
  lines: number;
  align: string;
  width: number;
  writing: string;
}

const BOTTOM: Place = { x: 50, y: 100, lines: 0, align: 'center', width: 100, writing: 'horizontal-tb' };
const percent = (value: number) => Math.min(100, Math.max(0, value));

/** Where the subtitle file wants a cue. A cue without a wish goes to the bottom. */
function placeOf({ align: wanted, position, line, snapToLines, size, vertical }: Partial<VTTCue>): Place {
  const align = wanted === 'start' || wanted === 'left' ? 'start' : wanted === 'end' || wanted === 'right' ? 'end' : 'center';
  const along = typeof position === 'number' ? percent(position) : { start: 0, center: 50, end: 100 }[align];
  const share = typeof line === 'number' && !snapToLines ? percent(line) : undefined;
  if (vertical) {
    // Lines of vertical text follow each other from the right for `rl`, and from the left for `lr`.
    const x = vertical === 'rl' ? 100 - (share ?? 0) : share ?? 0;
    return { ...BOTTOM, x, y: along, align, writing: `vertical-${vertical}` };
  }
  const place = { ...BOTTOM, x: along, align, width: size || 100 };
  if (share !== undefined) return { ...place, y: share };
  if (typeof line !== 'number') return place;
  // Counted from the top, or from -1 at the bottom.
  return line < 0 ? { ...place, lines: line + 1 } : { ...place, y: 0, lines: line };
}

/**
 * Draws captions over a video as text of the page, by the settings of the viewer. Captions that
 * the browser draws stay as they are until the viewer changes something. They come back in
 * picture-in-picture and in the video fullscreen of a phone, where nothing else can be drawn.
 */
export class CaptionView {
  private readonly area = document.createElement('div');
  private readonly events = new AbortController();
  private readonly unsubscribe: (() => void) | undefined;
  /** The track that `show` named. */
  private named: TextTrack | null = null;
  private watched: TextTrack | null = null;
  private unwatch = () => {};
  private cues: TextTrackCue[] = [];
  /** The browser shows the video somewhere else. */
  private away = false;
  private dragged: CaptionPosition | null = null;

  /**
   * `layer` covers the video. Its `--_captions-bottom` is the room to leave at the bottom, such
   * as for a control bar. Without `settings`, captions have their usual look and cannot be moved.
   */
  constructor(
    private readonly layer: HTMLElement,
    private readonly video: HTMLVideoElement,
    private readonly settings?: CaptionSettings,
  ) {
    apply(layer, {
      position: 'absolute', inset: '0', 'container-type': 'size', 'pointer-events': 'none',
      'user-select': 'none', '-webkit-user-select': 'none',
    });
    apply(this.area, { position: 'absolute', inset: '1em 1em var(--_captions-bottom, 1em)' });
    layer.replaceChildren(this.area);
    const { signal } = this.events;
    video.textTracks?.addEventListener?.('change', this.update, { signal });
    video.textTracks?.addEventListener?.('addtrack', this.update, { signal });
    for (const [name, away] of [
      ['enterpictureinpicture', true], ['leavepictureinpicture', false],
      ['webkitbeginfullscreen', true], ['webkitendfullscreen', false],
    ] as const) {
      video.addEventListener(name, () => {
        this.away = away;
        this.update();
      }, { signal });
    }
    this.unsubscribe = settings?.subscribe(this.update);
    if (settings) this.enableDragging(settings, signal);
    this.update();
  }

  /** Draws this track, which the browser must not. With `null`, what the browser shows counts. */
  show(track: TextTrack | null): void {
    this.named = track;
    this.update();
  }

  destroy(): void {
    this.events.abort();
    this.unsubscribe?.();
    this.unwatch();
    this.video.classList.remove(CAPTIONS_DRAWN);
    if (this.settings) setCaptionOffset(this.video, 0);
    this.layer.replaceChildren();
  }

  private readonly update = (): void => {
    const { named, video } = this;
    if (this.settings) setCaptionOffset(video, this.settings.getState().offset);
    const taken = !named && this.takesOver() ? Array.from(video.textTracks ?? []).find(({ mode, kind }) =>
      mode === 'showing' && ['subtitles', 'captions', 'forced'].includes(kind)) ?? null : null;
    video.classList.toggle(CAPTIONS_DRAWN, taken !== null);
    const wanted = named ?? taken;
    if (wanted !== this.watched) {
      this.unwatch();
      this.watched = wanted;
      this.cues = [];
      this.unwatch = wanted ? watchCues(video, wanted, (cues) => {
        this.cues = cues;
        this.draw();
      }) : () => {};
    }
    this.draw();
  };

  /** Whether the viewer wants something of captions that the browser does not do. */
  private takesOver(): boolean {
    if (!this.settings || this.away) return false;
    const { preferences: { look, size, position }, offset, track } = this.settings.getState();
    return !track?.browserOnly && (offset !== 0 || look !== 'default' || size !== 100 || (position ?? this.dragged) !== null);
  }

  private draw(): void {
    const preferences = this.settings?.getState().preferences;
    const { look = 'default', size = 100 } = preferences ?? {};
    const position = this.dragged ?? preferences?.position;
    const usual = this.named ? 'player' : 'browser';
    const blocks = new Map<string, { place: Place; cues: TextTrackCue[] }>();
    for (const cue of this.cues) {
      const place = position ? { ...BOTTOM, ...position } : placeOf(cue as VTTCue);
      const key = JSON.stringify(place);
      const block = blocks.get(key) ?? { place, cues: [] };
      block.cues.push(cue);
      blocks.set(key, block);
    }
    this.area.replaceChildren(...Array.from(blocks.values(), ({ place, cues }) => {
      const block = document.createElement('div');
      const room = `${Math.abs(place.lines) * 1.3}em`;
      apply(block, {
        position: 'absolute', left: `${place.x}%`, top: `${place.y}%`, transform: `translate(-${place.x}%, -${place.y}%)`,
        width: 'max-content', 'max-width': `${place.width}%`, 'max-height': '100%',
        'font-size': `calc(${USUAL[usual].size} * ${size / 100})`, 'line-height': '1.3', 'text-align': place.align,
        'white-space': 'pre-line', 'overflow-wrap': 'anywhere', 'writing-mode': place.writing,
        'padding-top': place.lines > 0 ? room : '0', 'padding-bottom': place.lines < 0 ? room : '0',
      });
      block.append(...cues.map((cue) => {
        const line = document.createElement('div');
        const text = document.createElement('span');
        apply(text, {
          ...captionCss(look, usual), padding: '0 0.25em',
          'box-decoration-break': 'clone', '-webkit-box-decoration-break': 'clone',
        });
        text.append(cueContent((cue as VTTCue).text ?? ''));
        line.append(text);
        return line;
      }));
      return block;
    }));
  }

  /**
   * The captions let the pointer through, so a click or tap on them still is one on the video.
   * Only a press that moves takes hold of them.
   */
  private enableDragging(settings: CaptionSettings, signal: AbortSignal): void {
    const { video, area } = this;
    const surface = this.layer.parentNode;
    if (!surface) return;
    let grip: { x: number; y: number; box: DOMRect; id: number } | null = null;
    /** The click or tap that ends a drag is not one on the video. */
    let justDragged = false;
    // The control bar fades out over the video. Its empty part may lie over captions.
    const isPicture = (target: EventTarget | null) => target === video || (target as Element).classList?.contains('lb-controls');
    const boxAt = ({ clientX, clientY, target }: PointerEvent) => !isPicture(target) ? undefined
      : Array.from(area.children, (block) => block.getBoundingClientRect()).find((box) =>
        clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom);
    let pointed: HTMLElement | null = null;
    const setCursor = (element: HTMLElement | null, cursor = '') => {
      if (pointed && pointed !== element) pointed.style.cursor = '';
      pointed = element;
      if (element) element.style.cursor = cursor;
    };
    signal.addEventListener('abort', () => setCursor(null));
    const on = <T extends Event>(name: string, listener: (event: T) => void) =>
      surface.addEventListener(name, listener as EventListener, { capture: true, passive: false, signal });

    on<PointerEvent>('pointerdown', (event) => {
      justDragged = false;
      const box = event.button === 0 && event.isPrimary !== false ? boxAt(event) : undefined;
      grip = box ? { x: event.clientX, y: event.clientY, box, id: event.pointerId } : null;
    });
    on<PointerEvent>('pointermove', (event) => {
      if (!grip) {
        if (event.pointerType === 'mouse' && !event.buttons) {
          if (boxAt(event)) setCursor(event.target as HTMLElement, 'grab');
          else setCursor(null);
        }
        return;
      }
      const { box } = grip;
      const moved = { x: event.clientX - grip.x, y: event.clientY - grip.y };
      if (!this.dragged) {
        if (Math.hypot(moved.x, moved.y) < DRAG_FROM) return;
        // So that the drag goes on outside the player.
        try { video.setPointerCapture(grip.id); } catch { /* The pointer is gone already. */ }
        setCursor(video, 'grabbing');
      }
      const room = area.getBoundingClientRect();
      const share = (at: number, free: number, usual: number) => free > 0 ? Math.round(percent(at / free * 100)) : usual;
      this.dragged = {
        x: share(box.left + moved.x - room.left, room.width - box.width, 50),
        y: share(box.top + moved.y - room.top, room.height - box.height, 100),
      };
      this.update();
    });
    const release = () => {
      grip = null;
      if (!this.dragged) return;
      const position = this.dragged;
      this.dragged = null;
      justDragged = true;
      setCursor(null);
      settings.update({ position });
    };
    on('pointerup', release);
    on('pointercancel', release);
    on('click', (event) => {
      if (justDragged && isPicture(event.target)) event.stopPropagation();
      justDragged = false;
    });
    // A finger on the captions neither scrolls the page nor starts a swipe of the player.
    const hold = (event: Event) => {
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    };
    on('touchmove', (event) => { if (grip) hold(event); });
    on('touchend', (event) => { if (this.dragged || justDragged) hold(event); });
  }
}
