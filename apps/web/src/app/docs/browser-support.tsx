const browsers = [
  "Chrome desktop", "Firefox desktop", "Safari desktop", "Edge desktop",
  "Safari on iOS", "Chrome on Android",
] as const;

const baseline = ["90+", "90+", "15+", "90+", "15+", "90+"] as const;

const features = [
  ["Native MP4", ["Supported", "Supported¹", "Supported", "Supported", "Supported", "Supported"]],
  ["Native WebM", ["Supported", "Supported", "Supported", "Supported", "Supported 17.4+¹", "Supported"]],
  ["MKV via FFmpeg.wasm", ["Polyfilled²", "Polyfilled²", "Polyfilled²", "Polyfilled²", "Polyfilled²", "Polyfilled²"]],
  ["HLS", ["Polyfilled¹", "Polyfilled¹", "Supported³", "Polyfilled¹", "Supported³", "Polyfilled¹"]],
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
  ["Picture-in-Picture", "https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestPictureInPicture#browser_compatibility"],
  ["Media Session", "https://developer.mozilla.org/en-US/docs/Web/API/MediaSession/setActionHandler#browser_compatibility"],
  ["FFmpeg.wasm cores", "https://ffmpegwasm.netlify.app/docs/contribution/core/"],
  ["Cross-origin isolation", "https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated"],
] as const;

export function BrowserSupport() {
  return (
    <div className="space-y-4 text-sm text-muted-foreground">
      <p>
        The column headings give LightBird’s baseline browser targets. A version in a cell
        raises the minimum for that feature. Treat these as capability targets. Media codecs,
        device memory, and browser settings can affect playback.
      </p>
      <div
        className="overflow-x-auto rounded-xl border border-white/[0.06] focus-visible:outline focus-visible:outline-2"
        role="region"
        aria-label="Browser support matrix"
        tabIndex={0}
      >
        <table className="w-full min-w-[55rem] text-left text-sm">
          <caption className="sr-only">LightBird features by browser and minimum version</caption>
          <thead className="border-b border-white/[0.06] bg-[hsl(0,0%,10%)] text-foreground">
            <tr>
              <th scope="col" className="p-3">Feature</th>
              {browsers.map((browser, i) => (
                <th key={browser} scope="col" className="p-3">
                  {browser}<br />{baseline[i]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {features.map(([feature, support]) => (
              <tr key={feature}>
                <th scope="row" className="p-3 font-medium text-foreground">{feature}</th>
                {support.map((status, i) => <td key={browsers[i]} className="p-3">{status}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <strong>Supported</strong> uses a browser capability. <strong>Polyfilled</strong> uses
        LightBird code or a library. Below a feature’s minimum, that feature is unavailable
        or degraded as described below and other playback paths remain available.
      </p>
      <ol className="list-decimal space-y-2 pl-5">
        <li>
          MP4 and HLS depend on the underlying codecs. Firefox can depend on operating-system
          codecs for H.264 and AAC. On iOS below 17.4, use MP4 or HLS for reliable playback.
        </li>
        <li>
          MKV first tries native playback, then loads a WebAssembly remuxer in a worker.
          Supported output codecs and available memory still matter, especially on mobile.
          If processing fails, use a browser-compatible MP4 or WebM source.
        </li>
        <li>
          Safari can play HLS natively. LightBird uses hls.js when its Media Source support
          check passes, including compatible iOS 17.1+ configurations. Native HLS playback
          uses the browser’s rendition selection in place of LightBird’s manual quality picker.
        </li>
        <li>
          LightBird hides its Picture-in-Picture button when the browser API is unavailable,
          disabled, or blocked by permissions. Browser-provided controls may still be available.
        </li>
        <li>
          Media Session controls and metadata depend on the browser and operating system.
          When the API is missing, the hook skips OS integration and the player’s controls still work.
        </li>
      </ol>
      <h3 id="browser-requirements" className="scroll-mt-24 pt-4 font-headline text-lg font-bold text-foreground">
        Requirements
      </h3>
      <p>
        LightBird ships the single-threaded <code>@ffmpeg/core</code> in a Web Worker. That
        build needs WebAssembly, workers, and access to the FFmpeg JavaScript and WASM files.
        Cross-origin isolation and <code>SharedArrayBuffer</code> are requirements for an
        optional multithreaded core such as <code>@ffmpeg/core-mt</code>.
      </p>
      <p>The hosted app serves these response headers on all routes.</p>
      <pre
        role="group"
        aria-label="Cross-origin response headers"
        tabIndex={0}
        className="overflow-x-auto rounded-xl border border-white/[0.06] p-4 text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <code>{"Cross-Origin-Opener-Policy: same-origin\nCross-Origin-Embedder-Policy: require-corp"}</code>
      </pre>
      <p>
        For a multithreaded integration, serve the document over HTTPS or localhost with
        both headers and check <code>window.crossOriginIsolated</code>. Serve{" "}
        <code>ffmpeg-core.js</code> and <code>ffmpeg-core.wasm</code> at the MKV
        worker’s same-origin <code>/ffmpeg/</code> path.
        Under COEP, cross-origin assets need an appropriate CORS or CORP response.
        If isolation is unavailable, use a single-threaded build.
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        {references.map(([label, href]) => (
          <li key={href}><a href={href} className="underline hover:text-foreground">{label}</a></li>
        ))}
      </ul>
    </div>
  );
}
