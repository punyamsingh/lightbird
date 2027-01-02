import shaka from 'shaka-player/dist/shaka-player.dash-es2021.js';
import type { Subtitle } from '../types';
import { getLanguageName } from '../utils/language-names';
import { baseLanguage } from '../utils/base-language';

type EngineTextTrack = shaka.extern.TextTrack;
type Cue = shaka.text.Cue;

/** The browser cannot remove a text track, so an element uses its tracks again for the next stream. */
const elementTracks = new WeakMap<HTMLVideoElement, Map<string, TextTrack>>();

/** Does not change with the manifest or its address, unlike the numbers that Shaka gives. */
const describe = ({ language, label, kind, forced, roles }: EngineTextTrack): string =>
  'dash:' + encodeURIComponent(JSON.stringify([language, label ?? '', kind ?? '', forced, roles]));

/** Tells tracks with the same description apart by their order in the manifest. */
function distinct(track: EngineTextTrack, all: EngineTextTrack[], description: (track: EngineTextTrack) => string): string {
  const own = description(track);
  const index = all.filter(other => description(other) === own).findIndex(({ id }) => id === track.id);
  return index > 0 ? `${own}:${index + 1}` : own;
}

const trackId = (track: EngineTextTrack, all: EngineTextTrack[]): string => distinct(track, all, describe);

const isCaption = ({ kind }: EngineTextTrack): boolean => kind === 'caption' || kind === 'captions';

function trackName(track: EngineTextTrack): string {
  const { label, language } = track;
  if (label) return label;
  if (language && language !== 'und') return getLanguageName(language) ?? language;
  return isCaption(track) ? 'Closed captions' : 'Subtitles';
}

function cueText(cue: Cue): string {
  if (cue.lineBreak) return '\n';
  const { Cue } = shaka.text;
  if (cue.nestedCues.length) return cue.nestedCues.map(cueText).join('');
  // Shaka has decoded it, and the browser reads it as markup again.
  let text = cue.payload.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  if (!text) return text;
  if (cue.textDecoration.includes(Cue.textDecoration.UNDERLINE)) text = `<u>${text}</u>`;
  if (cue.fontStyle === Cue.fontStyle.ITALIC) text = `<i>${text}</i>`;
  return Number(cue.fontWeight) >= Cue.fontWeight.BOLD ? `<b>${text}</b>` : text;
}

/** TTML puts its cues in containers. */
const flatten = (cues: Cue[]): Cue[] => cues.flatMap(cue => cue.isContainer ? flatten(cue.nestedCues) : [cue]);

/** The values are the same, but to TypeScript an enum is a type of its own. */
const ALIGN: Record<shaka.text.Cue.textAlign, AlignSetting> = { start: 'start', center: 'center', end: 'end', left: 'left', right: 'right' };
const LINE_ALIGN: Record<shaka.text.Cue.lineAlign, LineAlignSetting> = { start: 'start', center: 'center', end: 'end' };
const POSITION_ALIGN: Record<shaka.text.Cue.positionAlign, PositionAlignSetting> = {
  auto: 'auto', center: 'center', 'line-left': 'line-left', 'line-right': 'line-right',
};

const cueKey = (cue: TextTrackCue): string => `${cue.startTime} ${cue.endTime} ${cue instanceof VTTCue ? cue.text : ''}`;

function browserCue(cue: Cue): VTTCue | null {
  const text = cueText(cue);
  if (!text || cue.startTime >= cue.endTime) return null;
  const { Cue } = shaka.text;
  const result = new VTTCue(cue.startTime, cue.endTime, text);
  result.align = ALIGN[cue.textAlign];
  result.lineAlign = LINE_ALIGN[cue.lineAlign];
  result.positionAlign = POSITION_ALIGN[cue.positionAlign];
  if (cue.size) result.size = cue.size;
  if (cue.writingMode === Cue.writingMode.VERTICAL_LEFT_TO_RIGHT) result.vertical = 'lr';
  if (cue.writingMode === Cue.writingMode.VERTICAL_RIGHT_TO_LEFT) result.vertical = 'rl';
  result.snapToLines = cue.lineInterpretation !== Cue.lineInterpretation.PERCENTAGE;
  if (cue.line !== null) result.line = cue.line;
  if (cue.position !== null) result.position = cue.position;
  return result;
}

/** Lists, selects and shows the subtitles of a DASH stream, by the same rules as those of HLS. */
export class DashSubtitles {
  /** What the viewer picked, or `null` before that. */
  private choice: string | null = null;
  /** Whether a forced track may show while no other subtitle does. */
  private allowForced = true;
  private shown: TextTrack | null = null;
  private readonly events = new AbortController();
  private readonly tracks: Map<string, TextTrack>;

  constructor(
    private readonly player: shaka.Player,
    private readonly video: HTMLVideoElement,
    private readonly audioLanguage: () => string | undefined,
    private readonly changed: () => void,
  ) {
    this.tracks = elementTracks.get(video) ?? new Map();
    elementTracks.set(video, this.tracks);
    video.textTracks?.addEventListener?.('change', this.onBrowserChoice, { signal: this.events.signal });
  }

  list(): Subtitle[] {
    return this.player.getTextTracks().map((track, _index, tracks) => ({
      id: trackId(track, tracks),
      name: trackName(track),
      lang: track.language && track.language !== 'und' ? track.language : 'unknown',
      type: 'embedded' as const,
      forced: track.forced,
    }));
  }

  private get active(): EngineTextTrack | undefined {
    return this.player.getTextTracks().find(({ active }) => active);
  }

  /** The selected subtitle, or `-1` when off. A forced track that nobody picked counts as off. */
  get activeId(): string {
    const { active } = this;
    if (!active) return '-1';
    const id = trackId(active, this.player.getTextTracks());
    return active.forced && id !== this.choice ? '-1' : id;
  }

  select(id: string, forced: boolean): void {
    if (id !== '-1' && !this.list().some(track => track.id === id)) return;
    this.choice = id;
    this.allowForced = forced;
    this.update();
    this.changed();
  }

  private get forcedTrack(): EngineTextTrack | undefined {
    // It would cover the subtitles of the page.
    if (!this.allowForced || Array.from(this.video.querySelectorAll('track')).some(({ track }) => track?.mode === 'showing')) return;
    const forced = this.player.getTextTracks().filter(track => track.forced);
    const language = baseLanguage(this.audioLanguage() ?? 'und');
    return language === 'und' ? (forced.length === 1 ? forced[0] : undefined)
      : forced.find(track => baseLanguage(track.language) === language);
  }

  /** Applies the choice to the tracks there are now. Another address, period or audio track can change them. */
  update(): void {
    const tracks = this.player.getTextTracks();
    const wanted = tracks.find(track => trackId(track, tracks) === this.choice) ?? this.forcedTrack;
    const { active } = this;
    const shown = wanted ? this.browserTrack(wanted, tracks) : null;
    // All of them, for the menu of the browser.
    tracks.forEach(track => this.browserTrack(track, tracks));
    if (this.shown !== shown) {
      this.clear();
      this.shown = shown;
    }
    if (shown && shown.mode !== 'showing') shown.mode = 'showing';
    if (wanted?.id !== active?.id) this.player.selectTextTrack(wanted ?? null);
  }

  private browserTrack(track: EngineTextTrack, all: EngineTextTrack[]): TextTrack {
    const kindOf = (other: EngineTextTrack) => isCaption(other) ? 'captions' : 'subtitles';
    const kind = kindOf(track);
    const name = trackName(track);
    const key = distinct(track, all, other => JSON.stringify([kindOf(other), trackName(other), other.language, other.forced]));
    let result = this.tracks.get(key);
    if (!result) {
      result = this.video.addTextTrack(kind, name, track.language);
      result.mode = 'disabled';
      this.tracks.set(key, result);
    }
    return result;
  }

  /** The viewer can also pick a subtitle in the menu of the browser. */
  private onBrowserChoice = (): void => {
    const tracks = this.player.getTextTracks();
    const showing = tracks.filter(track => this.browserTrack(track, tracks).mode === 'showing');
    const other = showing.find(track => this.browserTrack(track, tracks) !== this.shown);
    if (other) this.select(trackId(other, tracks), true);
    else if (this.shown?.mode === 'disabled') this.select('-1', this.allowForced);
  };

  private clear(): void {
    const { shown } = this;
    this.shown = null;
    if (!shown) return;
    // A disabled track does not list its cues.
    shown.mode = 'hidden';
    Array.from(shown.cues ?? []).forEach(cue => shown.removeCue(cue));
    shown.mode = 'disabled';
  }

  /** Where Shaka puts the cues. */
  readonly display: shaka.extern.TextDisplayer = {
    configure: () => {},
    append: (cues: Cue[]) => {
      const { shown } = this;
      if (!shown) return;
      const present = new Set(Array.from(shown.cues ?? [], cueKey));
      // The browser shows cues of the same time from the bottom up. One that spans two segments comes twice.
      flatten(cues).reverse().forEach(cue => {
        const added = browserCue(cue);
        if (added && !present.has(cueKey(added))) shown.addCue(added);
      });
    },
    remove: (start: number, end: number) => {
      const { shown } = this;
      Array.from(shown?.cues ?? []).forEach(cue => {
        if (cue.startTime < end && cue.endTime > start) shown?.removeCue(cue);
      });
      return !this.events.signal.aborted;
    },
    isTextVisible: () => !!this.shown,
    setTextVisibility: () => {},
    setTextLanguage: () => {},
    destroy: () => Promise.resolve(),
  };

  destroy(): void {
    this.events.abort();
    this.clear();
  }
}
