import type { ReactNode } from "react";
import { CodeBlock } from "@/components/code-block";
import { SubHeading } from "@/components/docs/section";
import { Cell, ColumnHeader, RowHeader, TableCard, TableRow } from "@/components/docs/table-card";
import { ArrowRightIcon } from "@/components/icons";
import { inlineLinkClasses } from "@/components/inline-link";
import { Reveal } from "@/components/reveal";
import { cn } from "@/lib/utils";

const browsers = [
  "Chrome desktop", "Firefox desktop", "Safari desktop", "Edge desktop",
  "Safari on iOS", "Chrome on Android",
] as const;

const baseline = ["90+", "90+", "15+", "90+", "15+", "90+"] as const;

const features = [
  ["Native MP4", ["Supported", "Supported¹", "Supported", "Supported", "Supported", "Supported"]],
  ["Native WebM", ["Supported", "Supported", "Supported", "Supported", "Supported 17.4+¹", "Supported"]],
  ["MKV", ["Polyfilled²", "Polyfilled²", "Polyfilled²", "Polyfilled²", "Polyfilled²", "Polyfilled²"]],
  ["AVI, FLV and TS with H.264 or DivX", ["Polyfilled⁷", "Polyfilled⁷", "Polyfilled⁷", "Polyfilled⁷", "Polyfilled 17.1+⁷", "Polyfilled⁷"]],
  ["HLS", ["Polyfilled¹", "Polyfilled¹", "Supported³", "Polyfilled¹", "Supported³", "Polyfilled¹"]],
  ["MPEG-DASH", ["Polyfilled⁶", "Polyfilled⁶", "Polyfilled⁶", "Polyfilled⁶", "Polyfilled 17.1+⁶", "Polyfilled⁶"]],
  ["Picture-in-Picture button", ["Supported", "Supported 153+⁴", "Supported", "Supported", "Supported", "Supported 105+⁴"]],
  ["Media Session", ["Supported⁵", "Supported⁵", "Supported⁵", "Supported⁵", "Supported⁵", "Supported⁵"]],
  ["Custom element", ["Supported", "Supported", "Supported", "Supported", "Supported", "Supported"]],
  ["SRT → WebVTT", ["Polyfilled", "Polyfilled", "Polyfilled", "Polyfilled", "Polyfilled", "Polyfilled"]],
  ["ASS/SSA canvas overlay", ["Polyfilled", "Polyfilled", "Polyfilled", "Polyfilled", "Polyfilled", "Polyfilled"]],
  ["COEP and SharedArrayBuffer", ["Supported", "Supported", "Supported 15.2+", "Supported", "Supported 15.2+", "Supported"]],
] as const satisfies readonly [string, readonly [string, string, string, string, string, string]][];

const references = [
  ["Media formats", "https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Containers"],
  ["iOS WebM support", "https://webkit.org/blog/15063/webkit-features-in-safari-17-4/"],
  ["HLS.js compatibility", "https://github.com/video-dev/hls.js#compatibility"],
  ["Shaka Player compatibility", "https://github.com/shaka-project/shaka-player#platform-and-browser-support-matrix"],
  ["Picture-in-Picture", "https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestPictureInPicture#browser_compatibility"],
  ["Media Session", "https://developer.mozilla.org/en-US/docs/Web/API/MediaSession/setActionHandler#browser_compatibility"],
  ["FFmpeg.wasm cores", "https://ffmpegwasm.netlify.app/docs/contribution/core/"],
  ["Cross-origin isolation", "https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated"],
] as const;

const CROSS_ORIGIN_HEADERS = "Cross-Origin-Opener-Policy: same-origin\nCross-Origin-Embedder-Policy: require-corp";

/**
 * The name of a feature. An arrow in it is drawn, because the site's typeface is loaded
 * without one, and is read out as "to".
 */
function featureName(name: string): ReactNode {
  const [from, to] = name.split(" → ");
  if (to === undefined) return name;
  return (
    <>
      {from} <ArrowRightIcon size={13} className="inline-block" />
      <span className="sr-only">to</span> {to}
    </>
  );
}

/** Which browsers run each feature, the notes behind the table and what MKV playback needs from a host. */
export function BrowserSupport() {
  return (
    <div className="mt-4 space-y-4 text-[0.9375rem] text-subtle">
      <p>
        The column headings give LightBird’s baseline browser targets. A version in a cell
        raises the minimum for that feature. Treat these as capability targets. Media codecs,
        device memory, and browser settings can affect playback.
      </p>
      <Reveal>
        {/* The feature names stay in view while the browsers scroll past on a narrow screen. */}
        <TableCard label="Browser support matrix" className="min-w-[50rem]">
          <caption className="sr-only">LightBird features by browser and minimum version</caption>
          <thead>
            <tr>
              <ColumnHeader pinned>Feature</ColumnHeader>
              {browsers.map((browser, i) => (
                <ColumnHeader key={browser}>
                  {browser}<br />{baseline[i]}
                </ColumnHeader>
              ))}
            </tr>
          </thead>
          <tbody>
            {features.map(([feature, support]) => (
              <TableRow key={feature}>
                <RowHeader pinned className="max-w-[9.5rem] sm:max-w-none">{featureName(feature)}</RowHeader>
                {support.map((status, i) => <Cell key={browsers[i]}>{status}</Cell>)}
              </TableRow>
            ))}
          </tbody>
        </TableCard>
      </Reveal>
      <p>
        <strong className="font-semibold text-foreground">Supported</strong> uses a browser capability.{" "}
        <strong className="font-semibold text-foreground">Polyfilled</strong> uses
        LightBird code or a library. Below a feature’s minimum, that feature is unavailable
        or degraded as described below and other playback paths remain available.
      </p>
      <ol className="list-decimal space-y-2 pl-5 marker:text-dim">
        <li>
          MP4 and HLS depend on the underlying codecs. Firefox can depend on operating-system
          codecs for H.264 and AAC. On iOS below 17.4, use MP4 or HLS for reliable playback.
        </li>
        <li>
          MKV first tries native playback. If the browser does not read the file but can decode
          its video, or plays another audio track than the chosen one, LightBird’s media engine feeds
          it the original video in small pieces. Only when
          that fails does FFmpeg.wasm convert the whole file, which needs memory for all of it. It
          does not when the browser has no decoder for the video, as converting would not help.
          If processing fails, use a browser-compatible MP4 or WebM source.
        </li>
        <li>
          Safari can play HLS natively. LightBird uses hls.js when its Media Source support
          check passes, including compatible iOS 17.1+ configurations. Native HLS playback
          uses the browser’s rendition selection in place of LightBird’s manual quality picker.
          The audio track picker works there when the browser lists the stream’s audio tracks.
        </li>
        <li>
          LightBird hides its Picture-in-Picture button when the browser API is unavailable,
          disabled, or blocked by permissions. Browser-provided controls may still be available.
        </li>
        <li>
          Media Session controls and metadata depend on the browser and operating system.
          When the API is missing, the hook skips OS integration and the player’s controls still work.
        </li>
        <li>
          DASH plays through Shaka Player and needs Media Source Extensions. Unencrypted streams in
          fragmented MP4 play, recorded or live, with the codecs of the browser. Protected streams do
          not. The automated checks run in Chromium and Edge. The other browsers are targets that
          have not been tested. Smooth Streaming plays in no browser. Use the HLS or DASH address of
          the same video. Streams with the LCEVC enhancement play in the resolution of their base layer.
        </li>
        <li>
          LightBird’s media engine takes AVI, FLV and MPEG transport stream files apart and feeds the
          browser H.264 video as it is, and DivX and Xvid video after decoding it. Nothing is
          converted. This needs Media Source Extensions. It was tested in Chrome, Edge and Firefox on
          the desktop. MPEG-1 and MPEG-2 video, as in MPG files, is decoded too, and so are
          WMV files and VC-1 video, with two more files that are only downloaded for them. Copy-protected
          WMV files do not play.
        </li>
      </ol>
      <SubHeading id="browser-requirements" className="pt-8">Requirements</SubHeading>
      <p>
        LightBird ships the single-threaded <code>@ffmpeg/core</code> in a Web Worker. That
        build needs WebAssembly, workers, and access to the FFmpeg JavaScript and WASM files.
        Cross-origin isolation and <code>SharedArrayBuffer</code> are requirements for an
        optional multithreaded core such as <code>@ffmpeg/core-mt</code>.
      </p>
      <p>The hosted app serves these response headers on all routes.</p>
      <CodeBlock label="Response headers" copyLabel="Copy response headers">{CROSS_ORIGIN_HEADERS}</CodeBlock>
      <p>
        For a multithreaded integration, serve the document over HTTPS or localhost with
        both headers and check <code>window.crossOriginIsolated</code>. Serve{" "}
        <code>ffmpeg-core.js</code> and <code>ffmpeg-core.wasm</code> from <code>/ffmpeg</code>, or
        from the folder set with <code>configureLightBird({"{ assetBase }"})</code>. Copy them from <code>dist/umd</code> of
        the core package with webpack or Next.js, and from <code>dist/esm</code> with Vite.
        LightBird’s media engine plays audio that the browser cannot decode, such as Dolby
        Digital, DTS, and TrueHD in MKV and MP4 files. It also decodes DivX, Xvid, MPEG-1, and
        MPEG-2 video, which browsers do not, and reads AVI, FLV, MPG and transport stream files. Copy its files from <code>dist/engine</code> of{" "}
        <code>@lightbird/core</code> to the same folder.
        Under COEP, cross-origin assets need an appropriate CORS or CORP response.
        If isolation is unavailable, use a single-threaded build.
      </p>
      <ul aria-label="Sources" className="flex flex-wrap gap-x-5">
        {references.map(([label, href]) => (
          <li key={href}>
            <a
              href={href}
              className={cn("inline-flex min-h-11 items-center", inlineLinkClasses)}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
