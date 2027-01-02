import {
  captionCss, CaptionSettings, CaptionView, describeCaptionOffset, CAPTION_LOOKS, CAPTION_OFFSET, CAPTION_SIZE,
} from '@lightbird/core/captions';
import { paintRange } from './range';

const STYLES = `
  .lb-captions { --_captions-bottom: 12px; }
  .lb-captions[data-raised="1"],
  :host(:hover) .lb-captions,
  :host(:focus-within) .lb-captions { --_captions-bottom: min(84px, 50%); }
  @media (hover: none), (pointer: coarse) {
    .lb-captions { --_captions-bottom: min(84px, 50%); }
  }
  .lb-captions > div { transition: bottom .2s ease; }
  /* The same captions as the browser draws them, while the element draws them instead. */
  video.lb-captions-drawn::cue { visibility: hidden; color: transparent; background: transparent; text-shadow: none; }
  video.lb-captions-drawn::-webkit-media-text-track-container { display: none; }

  .lb-caption-page { display: flex; flex-direction: column; gap: 1px; width: 232px; }
  .lb-caption-page [hidden] { display: none; }
  .lb-caption-page p { margin: 0; padding: 3px 8px 5px; font-size: 12px; opacity: .75; }
  .lb-caption-timing { display: flex; gap: 6px; padding: 2px 8px; }
  .lb-caption-timing .lb-btn { flex: none; min-width: 32px; min-height: 32px; background: rgba(255,255,255,.12); font: 600 16px/1 system-ui, sans-serif; }
  .lb-caption-timing input {
    flex: 1; min-width: 0; box-sizing: border-box; height: 32px; padding: 0 6px;
    border: 1px solid rgba(255,255,255,.5); border-radius: 6px;
    background: transparent; color: inherit; font: inherit; text-align: center;
  }
  .lb-caption-timing input:focus-visible { outline: 2px solid var(--lb-accent); }
  .lb-caption-sample {
    display: flex; align-items: center; justify-content: center;
    height: 48px; margin: 2px 8px 6px; overflow: hidden; border-radius: 6px;
    background: linear-gradient(to right, #262626, #a3a3a3);
  }
  .lb-caption-page fieldset { display: contents; }
  .lb-caption-page :disabled, .lb-caption-page fieldset:disabled * { opacity: .5; cursor: default; }
  .lb-caption-page fieldset:disabled * * { opacity: 1; }
  .lb-caption-restyle { display: flex; gap: 8px; padding: 7px 8px; cursor: pointer; }
  .lb-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
};
const button = (className: string, text: string, onClick: () => void) => {
  const element = make('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
};

/** What the control bar needs of the captions, from a file that only loads with subtitles. */
export interface Captions {
  settings: CaptionSettings;
  /** What the captions are drawn on. `data-raised` keeps them above the control bar. */
  layer: HTMLElement;
  /** The page with the settings. It opens in place of the list of subtitles. */
  createPage: (onBack: () => void) => { element: HTMLElement; destroy: () => void };
  destroy: () => void;
}

/** Draws captions right above `below`, by what the viewer sets. */
export function createCaptions(video: HTMLVideoElement, below: HTMLElement): Captions {
  const style = make('style', '', STYLES);
  const layer = make('div', 'lb-captions');
  below.after(style, layer);
  const settings = new CaptionSettings();
  const view = new CaptionView(layer, video, settings);
  return {
    settings,
    layer,
    createPage: (onBack) => createCaptionPage(settings, onBack),
    destroy: () => {
      view.destroy();
      layer.remove();
      style.remove();
    },
  };
}

function createCaptionPage(settings: CaptionSettings, onBack: () => void): { element: HTMLElement; destroy: () => void } {
  const page = make('div', 'lb-caption-page');
  const status = make('div', 'lb-sr-only');
  status.setAttribute('role', 'status');
  const say = (text: string) => { status.textContent = text; };

  const back = button('lb-reset', '‹ Subtitle settings', onBack);
  back.setAttribute('aria-label', 'Back to subtitles');
  const browserOnly = make('p', '', 'This browser draws the subtitles of this stream itself. '
    + 'Change how they look in the caption settings of your device.');

  // Timing
  const shift = (seconds: number) => {
    settings.setOffset(settings.getState().offset + seconds);
    say(describeCaptionOffset(settings.getState().offset));
  };
  const earlier = button('lb-btn', '−', () => shift(-CAPTION_OFFSET.nudge));
  earlier.setAttribute('aria-label', `Show ${CAPTION_OFFSET.nudge} seconds earlier`);
  const later = button('lb-btn', '+', () => shift(CAPTION_OFFSET.nudge));
  later.setAttribute('aria-label', `Show ${CAPTION_OFFSET.nudge} seconds later`);
  const seconds = make('input');
  seconds.type = 'number';
  seconds.setAttribute('aria-label', 'Timing in seconds');
  seconds.min = String(-CAPTION_OFFSET.limit);
  seconds.max = String(CAPTION_OFFSET.limit);
  seconds.step = String(CAPTION_OFFSET.step);
  let typing = false;
  seconds.addEventListener('input', () => {
    if (seconds.value === '') return;
    typing = true;
    settings.setOffset(seconds.valueAsNumber);
    typing = false;
  });
  seconds.addEventListener('blur', () => sync());
  const fields = make('div', 'lb-caption-timing');
  fields.append(earlier, seconds, later);
  const timingNote = make('p');
  const resetTiming = button('lb-reset', 'Reset timing', () => {
    settings.setOffset(0);
    say('Timing reset');
    // A button that turns itself off loses the focus.
    seconds.focus();
  });
  const timing = make('div');
  timing.append(make('div', 'lb-menu-label', 'Timing in seconds'), fields, timingNote, resetTiming);

  // Style and position
  const restyle = make('input');
  restyle.type = 'checkbox';
  restyle.addEventListener('change', () => settings.update({ restyle: restyle.checked }));
  const restyleRow = make('label', 'lb-caption-restyle');
  restyleRow.append(restyle, make('span', '', 'Replace the style of this subtitle'));
  const sample = make('div', 'lb-caption-sample');
  sample.setAttribute('aria-hidden', 'true');
  const sampleText = make('span', '', 'Sample');
  sample.append(sampleText);
  const looks = CAPTION_LOOKS.map(({ value, label }) => {
    const item = button('lb-menu-item', label, () => settings.update({ look: value }));
    return { value, item };
  });
  const slider = (label: string, range: { min: number; max: number; step: number }, onInput: (value: number) => void) => {
    const input = make('input', 'lb-range');
    input.type = 'range';
    Object.assign(input, { min: String(range.min), max: String(range.max), step: String(range.step) });
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => onInput(Number(input.value)));
    const shown = make('span');
    const head = make('span');
    head.append(make('span', '', label), shown);
    const element = make('div', 'lb-filter');
    element.append(head, input);
    const show = (value: number, text: string) => {
      input.value = String(value);
      shown.textContent = text;
      input.setAttribute('aria-valuetext', text);
      paintRange(input);
    };
    return { element, input, show };
  };
  const place = () => settings.getState().preferences.position ?? { x: 50, y: 100 };
  const across = { min: 0, max: 100, step: 5 };
  const size = slider('Text size', CAPTION_SIZE, (value) => settings.update({ size: value }));
  const height = slider('Height on the screen', across, (value) => settings.update({ position: { ...place(), y: 100 - value } }));
  const side = slider('Left to right', across, (value) => settings.update({ position: { ...place(), x: value } }));
  const style = make('fieldset');
  style.append(
    make('div', 'lb-menu-label', 'Style'), sample, ...looks.map(({ item }) => item), size.element, height.element, side.element,
    make('p', '', 'You can also drag the subtitles on the video.'),
  );
  const resetPosition = button('lb-reset', 'Reset position', () => {
    settings.update({ position: null });
    say('Position reset');
    height.input.focus();
  });
  const resetAll = button('lb-reset', 'Reset style and position', () => {
    settings.reset();
    say('Style and position reset');
  });
  const pictureNote = make('p', '', 'This subtitle is stored as pictures. Only its timing can change.');
  const appearance = make('div', 'lb-caption-page');
  appearance.append(make('div', 'lb-menu-divider'), restyleRow, pictureNote, style, resetPosition, resetAll);
  page.append(back, status, browserOnly, timing, appearance);

  const sync = (): void => {
    const { preferences: { look, size: percent, position, restyle: replaced }, offset, track } = settings.getState();
    browserOnly.hidden = !track?.browserOnly;
    timing.hidden = appearance.hidden = !!track?.browserOnly;

    for (const field of [earlier, later, seconds]) field.disabled = !track;
    if (!typing) seconds.value = String(offset);
    timingNote.textContent = track
      ? `${describeCaptionOffset(offset)}. Kept for this subtitle of this video.` : 'Turn on a subtitle to change its timing.';
    resetTiming.disabled = !offset;

    // A subtitle with its own styles keeps them, unless the viewer says otherwise. Pictures cannot change.
    const ownStyle = !!track?.picture || (!!track?.styled && !replaced);
    pictureNote.hidden = !track?.picture;
    restyleRow.hidden = !track?.styled;
    restyle.checked = replaced;
    style.disabled = ownStyle;
    sampleText.style.cssText = Object.entries({
      ...captionCss(look, 'browser'), padding: '0 .25em', 'font-size': `${percent / 100 * 16}px`,
    }).map(([name, value]) => `${name}: ${value}`).join('; ');
    for (const { value, item } of looks) {
      item.classList.toggle('lb-checked', value === look);
      item.setAttribute('aria-pressed', String(value === look));
    }
    const { x, y } = place();
    size.show(percent, `${percent}%`);
    height.show(100 - y, position ? `${100 - y}%` : 'Automatic');
    side.show(x, position ? `${x}%` : 'Automatic');
    resetPosition.disabled = !position || ownStyle;
  };
  sync();
  return { element: page, destroy: settings.subscribe(sync) };
}
