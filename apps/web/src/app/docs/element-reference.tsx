import { SubHeading } from "@/components/docs/section";
import { Cell, ColumnHeader, RowHeader, TableCard, TableRow } from "@/components/docs/table-card";
import { WEB_COMPONENT_FEATURES } from "@/lib/playground-snippet";
import { inlineLinkClasses } from "@/components/inline-link";
import { ReferenceCode, ReferenceLink } from "./api-reference";

const attributes = [
  ["src", "string", "Video URL. HLS and MKV load their corresponding engines.", 'src="/movie.mp4"'],
  ["source-type", "MediaSourceType", "Override source discovery for a URL.", 'source-type="hls"'],
  ["media-id", "string", "Name the media. A new src with the same ID goes on at the same place.", 'media-id="film-42"'],
  ["sources", "JSON PlaylistItem[]", "Playlist entries override src, advance automatically, and accept an optional type hint.", `sources='[{"src":"/part-1.mp4"},{"src":"/part-2.mp4"}]'`],
  ["controls", "boolean or feature list", "A bare attribute enables all controls. Supply space-separated names to limit the control bar.", 'controls="play seek volume fullscreen"'],
  ["nativecontrols", "boolean", "Use the browser's built-in controls when controls is present.", "controls nativecontrols"],
  ["autoplay", "boolean", "Request automatic playback when ready. Pair with muted for browser autoplay policies.", "autoplay muted"],
  ["muted", "boolean", "Start with audio muted.", "muted"],
  ["poster", "string", "Show an image before playback.", 'poster="/cover.jpg"'],
  ["loading-delay", "number", "Milliseconds that a wait takes before it shows, 500 by default. Infinity never shows it. Errors show at once.", 'loading-delay="1000"'],
  ["poster-delay", "number", "Milliseconds that a video takes to load before its poster shows, 0 by default.", 'poster-delay="300"'],
  ["subtitles", "JSON SubtitleSource[]", "Load subtitle tracks. VTT plays directly and SRT converts to VTT.", `subtitles='[{"src":"/captions.vtt","srclang":"en"}]'`],
  ["asset-base", "string", "Folder with the files of the media engine. It counts for the whole page.", 'asset-base="/player/engine"'],
] as const;

const propertiesAndMethods = [
  ["src", "string", "Read or set the source URL.", 'player.src = "/movie.mp4";'],
  ["controls", "boolean", "Enable or disable the control bar.", "player.controls = true;"],
  ["nativeControls", "boolean", "Switch to native video controls when controls are enabled.", "player.nativeControls = true;"],
  ["autoplay", "boolean", "Request automatic playback for the source.", "player.autoplay = true;"],
  ["muted", "boolean", "Read or set whether audio is muted.", "player.muted = true;"],
  ["poster", "string", "Read or set the poster URL.", 'player.poster = "/cover.jpg";'],
  ["loadingDelay", "number", "Read or set how long a wait takes before it shows.", "player.loadingDelay = 1000;"],
  ["posterDelay", "number", "Read or set how long a video loads before its poster shows. Set it before src.", "player.posterDelay = 300;"],
  ["subtitles", "SubtitleSource[]", "Read or replace the list of subtitle sources.", 'player.subtitles = [{ src: "/captions.vtt" }];'],
  ["requests", "MediaRequestPolicy | null", "Headers and credentials by origin and request kind. Set it before src.", 'player.requests = { rules: [{ origins: ["https://media.example.com"], credentials: "include" }] };'],
  ["mediaId", "string", "Read or set the name of the media. Set it before src.", 'player.mediaId = "film-42";'],
  ["assetBase", "string", "Read or set the folder of the media engine, for videos opened afterwards.", 'player.assetBase = "/player/engine";'],
  ["renewSource", "RenewMediaSource | null", "Returns a new address when the old one has expired. Set it before src.", "player.renewSource = ({ mediaId }) => getSignedUrl(mediaId);"],
  ["currentTime", "number", "Read or seek to a playback position in seconds.", "player.currentTime = 15;"],
  ["volume", "number", "Read or set volume on a scale from 0 to 1.", "player.volume = 0.5;"],
  ["playbackRate", "number", "Read or set playback speed.", "player.playbackRate = 1.25;"],
  ["duration", "readonly number", "Read the media duration in seconds.", "console.log(player.duration);"],
  ["paused", "readonly boolean", "Check whether playback is paused.", "console.log(player.paused);"],
  ["ended", "readonly boolean", "Check whether playback has finished.", "console.log(player.ended);"],
  ["mediaElement", "readonly HTMLVideoElement", "Access the video element in the shadow root.", "console.log(player.mediaElement.videoWidth);"],
  ["loadState", "readonly LoadState", "What the video waits for, and why it failed. Experimental.", "console.log(player.loadState.stage);"],
  ["fullscreen", "readonly boolean", "Check whether the player fills the screen, in any way.", "console.log(player.fullscreen);"],
  ["reportFullscreen()", "void", "Tell the player that your page has entered or left its own fullscreen.", "player.reportFullscreen(true);"],
  ["retry()", "void", "Open the source again and play it, as the Retry button does.", "player.retry();"],
  ["cancelLoad()", "void", "Stop a video that is still being opened, as the Cancel button does.", "player.cancelLoad();"],
  ["play()", "Promise<void>", "Start playback and await the browser's playback promise.", "await player.play();"],
  ["pause()", "void", "Pause playback.", "player.pause();"],
] as const;

const events = [
  ["loadedmetadata", "Media duration, dimensions, and track metadata become available."],
  ["loadeddata", "The first frame at the current position is available."],
  ["canplay", "Enough data is available to start playback."],
  ["play", "The paused state changes to false."],
  ["playing", "Playback starts or resumes after buffering."],
  ["pause", "Playback pauses."],
  ["timeupdate", "The current playback time changes."],
  ["seeking", "A seek begins."],
  ["seeked", "A seek completes."],
  ["waiting", "Playback stops temporarily while waiting for data."],
  ["ended", "Playback reaches the end."],
  ["ratechange", "Playback speed changes."],
  ["volumechange", "Volume or mute state changes."],
  ["durationchange", "Media duration changes."],
  ["error", "Playback fails. Read the error message from detail.error."],
  ["loadstatechange", "What the video waits for changes. Read it from player.loadState."],
  ["fullscreenrequest", "The viewer wants to enter or leave fullscreen, as detail.fullscreen says. Call preventDefault() to do it in your page."],
] as const;

const surfaces = [
  ["::part(button)", "CSS part", "Every button of the control bar. Each one also has a part of its own, such as play-button or fullscreen-button.", "lightbird-player::part(play-button) { background: gold; }"],
  ["::part(timeline)", "CSS part", "The seek slider. volume, time, menu, controls and video are parts as well.", "lightbird-player::part(timeline) { margin-block: 4px; }"],
  ["--lb-timeline-height", "CSS property", "Thickness of the seek slider. --lb-timeline-color, --lb-timeline-track and --lb-timeline-thumb set its colours.", "lightbird-player { --lb-timeline-height: 6px; }"],
  ["--lb-caption-color", "CSS property", "Text colour of captions. --lb-caption-background and --lb-caption-font go with it. The choice of the viewer comes first.", "lightbird-player { --lb-caption-color: gold; }"],
  ["--lb-icon-size", "CSS property", "Width and height of the icons.", "lightbird-player { --lb-icon-size: 24px; }"],
  ["loading", "slot", "Takes the place of the spinner and its text. The player announces the wait.", '<div slot="loading">One moment</div>'],
  ["error", "slot", "Takes the place of the error message. The player announces it.", '<div slot="error">Please try later</div>'],
  ["icon-play", "slot", "Icon of a button. There is one for each icon, such as icon-pause or icon-exit-fullscreen.", '<svg slot="icon-play">…</svg>'],
] as const;

const exampleClasses = "mt-1 block text-foreground [overflow-wrap:anywhere]";

type MemberTableProps = {
  rows: ReadonlyArray<readonly [string, string, string, string]>;
  /** Names the table, e.g. "Web Component attributes". */
  label: string;
  /** The heading of the first column: what one row is. */
  member: string;
};

function MemberTable({ rows, label, member }: MemberTableProps) {
  return (
    <TableCard label={label} className="min-w-[44rem]">
      <thead>
        <tr>
          <ColumnHeader>{member}</ColumnHeader>
          <ColumnHeader>Type</ColumnHeader>
          <ColumnHeader>Usage</ColumnHeader>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, type, description, example]) => (
          <TableRow key={name}>
            <RowHeader className="whitespace-nowrap">
              <code>{name}</code>
            </RowHeader>
            <Cell>
              <code>{type}</code>
            </Cell>
            <Cell>
              <p>{description}</p>
              <code className={exampleClasses}>{example}</code>
            </Cell>
          </TableRow>
        ))}
      </tbody>
    </TableCard>
  );
}

/** The `<lightbird-player>` element: its attributes, its properties and methods, and its events. */
export function ElementReference() {
  return (
    <div className="mt-12 space-y-4 text-[0.9375rem] text-subtle">
      <SubHeading id="web-component-attributes">Attributes</SubHeading>
      <MemberTable rows={attributes} label="Web Component attributes" member="Attribute" />
      <p>Control features include <code>{WEB_COMPONENT_FEATURES.join(" ")}</code>.</p>
      <p>See the element’s <ReferenceLink id="web-component-PlaylistItem">PlaylistItem</ReferenceLink> and <ReferenceLink id="web-component-SubtitleSource">SubtitleSource</ReferenceLink> types.</p>

      <SubHeading id="web-component-properties" className="pt-8">Properties and methods</SubHeading>
      <ReferenceCode label="Example">{`const player = document.querySelector('lightbird-player')!;`}</ReferenceCode>
      <MemberTable rows={propertiesAndMethods} label="Web Component properties and methods" member="Member" />

      <SubHeading id="web-component-styling" className="pt-8">Parts, properties and slots</SubHeading>
      <MemberTable rows={surfaces} label="Web Component parts, CSS properties and slots" member="Name" />
      <p>
        The{" "}
        <a className={inlineLinkClasses} href="https://github.com/punyamsingh/lightbird/tree/release/packages/web-component#styling">README</a>{" "}
        lists all of them, with when content in a slot shows and what an error tells.
      </p>

      <SubHeading id="web-component-events" className="pt-8">Events</SubHeading>
      <p>
        Every event is a <code>CustomEvent&lt;LightBirdEventDetail&gt;</code>. Its{" "}
        <ReferenceLink id="web-component-LightBirdEventDetail">detail</ReferenceLink> contains a playback snapshot.
        For native video in React, see <ReferenceLink id="api-hooks-useVideoPlayback">useVideoPlayback</ReferenceLink>.
      </p>
      <ReferenceCode label="Example">{`import type { LightBirdEventDetail } from '@lightbird/player';

const player = document.querySelector('lightbird-player')!;

function logPlayback(event: Event) {
  const { currentTime, duration } = (event as CustomEvent<LightBirdEventDetail>).detail;
  console.log(currentTime, duration);
}

player.addEventListener('timeupdate', logPlayback);`}</ReferenceCode>
      <dl className="divide-y divide-hairline rounded-2xl border border-hairline bg-surface-1/[0.94] text-sm">
        {events.map(([name, description]) => (
          <div key={name} className="grid grid-cols-1 gap-1 p-3.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:px-[1.125rem]">
            <dt className="font-semibold text-white"><code>{name}</code></dt>
            <dd>
              <p>{description}</p>
              <code className={exampleClasses}>{`player.addEventListener('${name}', logPlayback);`}</code>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
