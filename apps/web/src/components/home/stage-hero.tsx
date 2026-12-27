import { ArrowDownIcon } from "@/components/icons";
import { LightBirdLogo } from "@/components/lightbird-logo";

/** The section the stage's cue leads to: the introduction under the player. */
export const INTRODUCTION_ID = "about-lightbird";

export const HERO_DESCRIPTION =
  "MKV, MP4, WebM and HLS streams, with subtitles, audio tracks and playlists. Local files stay on your device.";

const formats = ["MKV", "MP4", "WEBM", "MOV", "AVI", "HLS", "SRT", "VTT", "ASS"];

/**
 * The mark of the hero. The square around it is what the background scene keeps clear of,
 * so the drifting icons never cross the logo.
 */
export function HeroLogo() {
  return (
    <span data-scene-keeper className="home-hero-logo">
      <LightBirdLogo size="90%" priority />
    </span>
  );
}

/** The wordmark and the headline. Display type only: the page's h1 is in the introduction. */
export function HeroTitle() {
  return (
    <>
      <p className="home-hero-wordmark font-wordmark">LIGHTBIRD</p>
      <p className="home-hero-headline">
        <span className="home-hero-line">
          <span>Drop in a video.</span>
        </span>{" "}
        <span className="home-hero-line">
          <span>Press play.</span>
        </span>
      </p>
    </>
  );
}

/**
 * The small print under the two buttons, and the footer of the stage. The footer travels
 * with the hint so that it belongs to the empty state: it leaves when a video opens, and it
 * stays inside the video area when the playlist is open beside it.
 *
 * Both rows are small grey text that an icon of the background scene can drift behind. They
 * are marked `data-scene-quiet`, which keeps an icon over them from lighting up under the pointer.
 */
export function HeroFootnotes() {
  return (
    <>
      <p data-scene-quiet className="home-hero-hint">
        <span>or drop video and subtitle files anywhere</span> <span aria-hidden="true">·</span>{" "}
        <kbd className="font-mono">?</kbd> <span>for shortcuts</span>
      </p>
      <div data-scene-quiet className="home-stage-foot font-mono">
        <ul aria-label="Supported formats" className="home-stage-formats">
          {formats.map((format) => (
            <li key={format}>{format}</li>
          ))}
        </ul>
        {/* A plain link to the section, so it works before any script has loaded. */}
        <a href={`#${INTRODUCTION_ID}`} className="home-stage-cue">
          What is LightBird
          <ArrowDownIcon size={14} />
        </a>
      </div>
    </>
  );
}
