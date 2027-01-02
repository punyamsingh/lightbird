import Hls from 'hls.js';
import type { HLSPlayer } from './hls-player';
import type { Subtitle } from '../types';

/** The language without its region, so that `eng`, `en` and `en-US` match. */
function baseLanguage(tag: string): string {
  try {
    return new Intl.Locale(tag).language;
  } catch {
    return tag.toLowerCase();
  }
}

/** Lists and selects the subtitles of an HLS stream. Loaded with hls.js, to keep the base entry small. */
export class HlsSubtitles {
  private readonly streamTextTracks = new WeakSet<TextTrack>();
  private readonly textTrackIds = new WeakMap<TextTrack, string>();
  private nextTextTrackId = 0;
  /** The subtitle picked with `select`, or `null` while the stream's default applies. */
  private subtitleChoice: string | null = null;
  /** The playlist subtitle that hls.js selected last. The viewer may pick one in the browser's own menu. */
  private engineSubtitle: Subtitle | undefined;
  /** How often a subtitle was selected, to tell a newer choice from the one that is held. */
  private selections = 0;
  /** Whether a forced track may show while no other subtitle does. */
  private allowForced = true;
  /** The text track on screen, a file of the page too. */
  private shownTextTrack: TextTrack | undefined;

  constructor(
    private readonly audio: Pick<HLSPlayer, 'getAudioTracks' | 'getActiveAudioTrackId'>,
    private readonly video: HTMLVideoElement,
    /** `null` when the browser plays the stream itself. */
    private readonly hls: Hls | null,
    private readonly signal: AbortSignal,
  ) {
    video.textTracks?.addEventListener?.('addtrack', (event) => {
      const track = (event as TrackEvent).track;
      if (track) this.streamTextTracks.add(track as TextTrack);
      if (!hls) this.updateForced();
    }, { signal });
    if (!hls) return;
    video.textTracks?.addEventListener?.('change', this.keepOne, { signal });
    hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, () => {
      this.engineSubtitle = this.playlistSubtitles[hls.subtitleTrack]?.subtitle;
    });
    // Another rendition can bring another subtitle group. hls.js then looks for the language only,
    // and so mixes up full and forced subtitles, unless a track is selected during this event.
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      const before = this.engineSubtitle;
      if (before && this.playlistSubtitles.some(({ subtitle }) => subtitle.id === before.id)) this.show(before.id);
      // hls.js selects its default right after the event.
      queueMicrotask(() => {
        if (signal.aborted) return;
        // Without the forced track it had, hls.js takes a full one in that language. Nobody asked for it.
        const shown = this.shownSubtitle;
        if (before?.forced && shown && !shown.forced && shown.id !== this.subtitleChoice) this.show('-1');
        this.updateForced();
      });
    });
    hls.on(Hls.Events.AUDIO_TRACK_SWITCHING, () => queueMicrotask(this.updateForced));
  }

  private get showingTextTracks(): TextTrack[] {
    return Array.from(this.video.textTracks ?? []).filter((track) =>
      track.mode === 'showing' && ['subtitles', 'captions'].includes(track.kind));
  }

  /**
   * When the page adds a file while a subtitle shows, Chromium also turns on a track of the stream in
   * its language. This turns it off again before hls.js, which waits for a timer, switches to it.
   */
  private keepOne = (): void => {
    const showing = this.showingTextTracks;
    if (showing.length < 2 || !this.shownTextTrack || !showing.includes(this.shownTextTrack)) {
      this.shownTextTrack = showing[0];
      return;
    }
    const files = new Set(Array.from(this.video.querySelectorAll('track'), (node) => node.track));
    showing.forEach((track) => {
      if (track !== this.shownTextTrack && !files.has(track)) track.mode = 'disabled';
    });
  };

  list(): Subtitle[] {
    return [...this.playlistSubtitles, ...this.browserSubtitles].map(({ subtitle }) => subtitle);
  }

  private get playlistSubtitles() {
    return (this.hls?.subtitleTracks ?? []).map((track, index) => ({
      index,
      subtitle: {
        // Playlist indexes can change when a rendition uses another subtitle group.
        id: 'hls:' + encodeURIComponent(JSON.stringify([track.lang ?? '', track.name, track.forced])),
        name: track.name,
        lang: track.lang ?? 'unknown',
        type: 'embedded' as const,
        forced: track.forced,
        default: track.default,
      },
    }));
  }

  private get browserSubtitles() {
    const external = new Set(Array.from(this.video.querySelectorAll('track'), node => node.track));
    return Array.from(this.video.textTracks ?? []).flatMap((track) => {
      const kind: string = track.kind;
      if (external.has(track) || !['subtitles', 'captions', 'forced'].includes(kind)) return [];
      if (this.hls && (!this.streamTextTracks.has(track)
        || !['textTrack1', 'textTrack2', 'textTrack3', 'textTrack4'].some(key => key in track))) {
        // hls.js 1.6 marks CEA tracks with their channel. Alternate subtitle
        // renditions also have DOM tracks, but their IDs belong to the playlist.
        return [];
      }
      let id = this.textTrackIds.get(track);
      if (!id) {
        id = 'hls-text:' + this.nextTextTrackId++;
        this.textTrackIds.set(track, id);
      }
      return [{
        track,
        subtitle: {
          id,
          name: track.label || track.language || (kind === 'captions' ? 'Closed captions' : 'Subtitles'),
          lang: track.language || 'unknown',
          type: 'embedded' as const,
          forced: kind === 'forced' || undefined,
        },
      }];
    });
  }

  /** The subtitle on screen, including a forced track that nobody picked. */
  private get shownSubtitle(): Subtitle | undefined {
    return this.browserSubtitles.find(({ track }) => track.mode === 'showing')?.subtitle
      ?? (this.hls?.subtitleDisplay ? this.playlistSubtitles[this.hls.subtitleTrack]?.subtitle : undefined);
  }

  /**
   * The selected subtitle, or `-1` when off. A forced track that shows only
   * because subtitles are off counts as off.
   */
  get activeId(): string {
    const shown = this.shownSubtitle;
    return shown && (!shown.forced || shown.id === this.subtitleChoice) ? shown.id : '-1';
  }

  /** The forced track to show while subtitles are off: the one in the language of the audio. */
  private get forcedSubtitleId(): string {
    const forced = this.list().filter((track) => track.forced);
    const audioId = this.audio.getActiveAudioTrackId();
    const language = baseLanguage(this.audio.getAudioTracks().find(({ id }) => id === audioId)?.lang ?? 'unknown');
    const match = language === 'unknown' || language === 'und'
      ? (forced.length === 1 ? forced[0] : forced.find((track) => track.default))
      : forced.find((track) => baseLanguage(track.lang) === language);
    return match?.id ?? '-1';
  }

  /** Follows the audio language with the forced track, unless another subtitle is selected. */
  updateForced = (): void => {
    const choice = this.subtitleChoice;
    // Without a choice, a browser that plays the stream itself shows forced tracks on its own.
    if (this.signal.aborted || !this.allowForced || (!this.hls && choice === null)) return;
    const shown = this.shownSubtitle;
    if (shown && !shown.forced) return;
    const selected = this.list().find((track) =>
      choice === null ? track.default && !track.forced : track.id === choice);
    if (selected) {
      // It is back after a rendition that did not have it.
      if (shown ? shown.id !== selected.id : selected.forced) this.show(selected.id);
      return;
    }
    // hls.js would turn off a caption track that the page added.
    const pageCaptions = Array.from(this.video.querySelectorAll('track'))
      .some(({ track }) => track.mode === 'showing');
    if (pageCaptions) return;
    const forced = this.forcedSubtitleId;
    if (forced !== (shown?.id ?? '-1')) this.show(forced);
  };

  /**
   * Remembers the selection while the stream changes its address. The result selects it again, and
   * returns false as long as it is not listed.
   */
  holdSelection(): () => boolean {
    const before = this.list().find(({ id }) => id === this.activeId);
    const { selections } = this;
    return () => {
      if (this.selections !== selections) return true;
      const tracks = this.list();
      const same = before && tracks.find(({ name, lang, forced }) =>
        name === before.name && lang === before.lang && !forced === !before.forced);
      if (!tracks.length || (before && !same)) return false;
      if ((same?.id ?? '-1') !== this.activeId) this.select(same?.id ?? '-1', this.allowForced);
      return true;
    };
  }

  select(id: string | undefined, forced: boolean): void {
    if (id === undefined || (id !== '-1' && !this.list().some((track) => track.id === id))) return;
    this.selections++;
    this.subtitleChoice = id;
    this.allowForced = forced;
    this.show(id === '-1' && forced ? this.forcedSubtitleId : id);
  }

  private show(id: string): void {
    const playlist = this.playlistSubtitles.find(({ subtitle }) => subtitle.id === id);
    const browser = this.browserSubtitles;
    if (this.hls) {
      this.hls.subtitleDisplay = Boolean(playlist);
      this.hls.subtitleTrack = playlist?.index ?? -1;
    }
    browser.forEach(({ track, subtitle }) => {
      const mode = subtitle.id === id ? 'showing' : 'disabled';
      if (track.mode !== mode) track.mode = mode;
    });
    this.shownTextTrack = this.showingTextTracks[0];
  }

  destroy(): void {
    this.browserSubtitles.forEach(({ track }) => { track.mode = 'disabled'; });
  }
}
