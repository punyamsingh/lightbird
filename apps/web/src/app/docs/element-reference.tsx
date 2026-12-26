import { WEB_COMPONENT_FEATURES } from "@/lib/playground-snippet";
import { ReferenceCode, ReferenceLink } from "./api-reference";

const attributes = [
  ["src", "string", "Video URL. HLS and MKV load their corresponding engines.", 'src="/movie.mp4"'],
  ["sources", "JSON PlaylistItem[]", "Two or more sources override src and advance automatically.", `sources='[{"src":"/part-1.mp4"},{"src":"/part-2.mp4"}]'`],
  ["controls", "boolean or feature list", "A bare attribute enables all controls. Supply space-separated names to limit the control bar.", 'controls="play seek volume fullscreen"'],
  ["nativecontrols", "boolean", "Use the browser's built-in controls when controls is present.", "controls nativecontrols"],
  ["autoplay", "boolean", "Request automatic playback when ready. Pair with muted for browser autoplay policies.", "autoplay muted"],
  ["muted", "boolean", "Start with audio muted.", "muted"],
  ["poster", "string", "Show an image before playback.", 'poster="/cover.jpg"'],
  ["subtitles", "JSON SubtitleSource[]", "Load subtitle tracks. VTT plays directly and SRT converts to VTT.", `subtitles='[{"src":"/captions.vtt","srclang":"en"}]'`],
] as const;

const propertiesAndMethods = [
  ["src", "string", "Read or set the source URL.", 'player.src = "/movie.mp4";'],
  ["controls", "boolean", "Enable or disable the control bar.", "player.controls = true;"],
  ["nativeControls", "boolean", "Switch to native video controls when controls are enabled.", "player.nativeControls = true;"],
  ["autoplay", "boolean", "Request automatic playback for the source.", "player.autoplay = true;"],
  ["muted", "boolean", "Read or set whether audio is muted.", "player.muted = true;"],
  ["poster", "string", "Read or set the poster URL.", 'player.poster = "/cover.jpg";'],
  ["subtitles", "SubtitleSource[]", "Read or replace the list of subtitle sources.", 'player.subtitles = [{ src: "/captions.vtt" }];'],
  ["currentTime", "number", "Read or seek to a playback position in seconds.", "player.currentTime = 15;"],
  ["volume", "number", "Read or set volume on a scale from 0 to 1.", "player.volume = 0.5;"],
  ["playbackRate", "number", "Read or set playback speed.", "player.playbackRate = 1.25;"],
  ["duration", "readonly number", "Read the media duration in seconds.", "console.log(player.duration);"],
  ["paused", "readonly boolean", "Check whether playback is paused.", "console.log(player.paused);"],
  ["ended", "readonly boolean", "Check whether playback has finished.", "console.log(player.ended);"],
  ["mediaElement", "readonly HTMLVideoElement", "Access the video element in the shadow root.", "console.log(player.mediaElement.videoWidth);"],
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
] as const;

function MemberTable({ rows, label }: {
  rows: ReadonlyArray<readonly [string, string, string, string]>;
  label: string;
}) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-xl border border-white/[0.08]">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-foreground">
            <th scope="col" className="px-3 py-2 text-left">{label}</th>
            <th scope="col" className="px-3 py-2 text-left">Type</th>
            <th scope="col" className="px-3 py-2 text-left">Usage</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, type, description, example]) => (
            <tr key={name} className="border-t border-white/[0.08]">
              <th scope="row" className="whitespace-nowrap p-3 text-left font-normal text-foreground"><code>{name}</code></th>
              <td className="p-3"><code>{type}</code></td>
              <td className="p-3">
                <p>{description}</p>
                <code className="mt-1 block text-xs text-foreground">{example}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ElementReference() {
  return (
    <div className="mt-8 space-y-4 text-sm text-muted-foreground">
      <h3 id="web-component-attributes" className="scroll-mt-24 text-lg font-bold text-foreground">Attributes</h3>
      <MemberTable rows={attributes} label="Attribute" />
      <p>Control features include <code>{WEB_COMPONENT_FEATURES.join(" ")}</code>.</p>
      <p>See the element’s <ReferenceLink id="web-component-PlaylistItem">PlaylistItem</ReferenceLink> and <ReferenceLink id="web-component-SubtitleSource">SubtitleSource</ReferenceLink> types.</p>

      <h3 id="web-component-properties" className="scroll-mt-24 pt-4 text-lg font-bold text-foreground">Properties and methods</h3>
      <ReferenceCode>{`const player = document.querySelector('lightbird-player')!;`}</ReferenceCode>
      <MemberTable rows={propertiesAndMethods} label="Member" />

      <h3 id="web-component-events" className="scroll-mt-24 pt-4 text-lg font-bold text-foreground">Events</h3>
      <p>
        Every event is a <code>CustomEvent&lt;LightBirdEventDetail&gt;</code>. Its{" "}
        <ReferenceLink id="web-component-LightBirdEventDetail">detail</ReferenceLink> contains a playback snapshot.
        For native video in React, see <ReferenceLink id="api-hooks-useVideoPlayback">useVideoPlayback</ReferenceLink>.
      </p>
      <ReferenceCode>{`import type { LightBirdEventDetail } from '@lightbird/player';

const player = document.querySelector('lightbird-player')!;

function logPlayback(event: Event) {
  const { currentTime, duration } = (event as CustomEvent<LightBirdEventDetail>).detail;
  console.log(currentTime, duration);
}

player.addEventListener('timeupdate', logPlayback);`}</ReferenceCode>
      <dl className="divide-y divide-white/[0.08] rounded-xl border border-white/[0.08]">
        {events.map(([name, description]) => (
          <div key={name} className="grid grid-cols-1 gap-1 px-4 py-2 sm:grid-cols-[10rem_1fr]">
            <dt className="text-foreground"><code>{name}</code></dt>
            <dd>
              <p>{description}</p>
              <code className="mt-1 block break-words text-xs text-foreground">
                {`player.addEventListener('${name}', logPlayback);`}
              </code>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
