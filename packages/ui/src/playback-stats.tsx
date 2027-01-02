import React, { useEffect, useState } from "react";
import { downloadDataUrl } from "@lightbird/core";
import type { DiagnosticsMetrics, PlaybackDiagnostics, UnavailableReason } from "@lightbird/core/diagnostics";
import { Button } from "./primitives/button";

const REFRESH_MS = 1000;

const ENGINES = {
  native: "Browser",
  incremental: "Browser, fed by LightBird",
  "ffmpeg-remux": "Browser, converted by FFmpeg",
  "hls.js": "hls.js",
  "native-hls": "Browser (HLS)",
  shaka: "Shaka Player",
};

const REASONS: Record<UnavailableReason, string> = {
  browser: "Not supported by this browser",
  player: "Not reported",
  not_observed: "Not measured yet",
  page_hidden: "Page was in the background",
  no_video: "No picture",
};

/** The numbers of the current session, kept up to date, and a button that saves the recording. */
export function PlaybackStats({ diagnostics }: { diagnostics: PlaybackDiagnostics }) {
  const [session, setSession] = useState(() => diagnostics.getSession());

  useEffect(() => {
    const update = () => setSession(diagnostics.getSession());
    update();
    const timer = setInterval(update, REFRESH_MS);
    return () => clearInterval(timer);
  }, [diagnostics]);

  if (!session) return null;
  const { metrics, unavailable, path, quality } = session;

  const why = (reason: UnavailableReason | undefined) => REASONS[reason ?? "not_observed"];
  const metric = (name: keyof DiagnosticsMetrics, format: (value: number) => string) => {
    const value = metrics[name];
    return value === null ? why(unavailable[name]) : format(value);
  };
  const ms = (value: number) => `${Math.round(value)} ms`;

  const rows: [string, string][] = [
    ["Engine", path ? ENGINES[path.engine] : why("not_observed")],
    ["Video Decoder", path ? path.softwareVideo ? `LightBird (${path.softwareVideo.codec})` : "Browser" : why("not_observed")],
    ["Audio Decoder", path?.audioDecoder
      ? path.audioDecoder === "browser" ? "Browser" : "LightBird"
      : why(unavailable.audioDecoder)],
    ...(quality
      ? ([["Quality", [
          quality.height ? `${quality.height}p` : null,
          quality.bitrate ? `${(quality.bitrate / 1e6).toFixed(1)} Mbps` : null,
          quality.automatic ? "auto" : "chosen",
        ].filter(Boolean).join(" · ")]] as [string, string][])
      : []),
    ["First Frame", metric("startupMs", ms)],
    ["Stalls", metrics.stallCount ? `${metrics.stallCount} · ${ms(metrics.stallMs)}` : "None"],
    ["Typical Seek", metric("seekP50Ms", ms)],
    ["Dropped Frames", metric("droppedFrames", (dropped) => `${dropped} of ${metrics.totalFrames}`)],
  ];

  const save = () => {
    const report = JSON.stringify(diagnostics.export(), null, 2);
    const url = URL.createObjectURL(new Blob([report], { type: "application/json" }));
    downloadDataUrl(url, "lightbird-diagnostics.json");
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <section aria-label="Playback statistics">
      <table className="w-full">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label} className="border-b border-white/10 last:border-0">
              <td className="py-1 pr-3 text-muted-foreground whitespace-nowrap">{label}</td>
              <td className="py-1 text-right font-mono break-words">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Button type="button" variant="outline" className="mt-3 w-full text-xs" onClick={save}>
        Save diagnostics
      </Button>
      <p className="mt-2 text-muted-foreground">
        The file is saved on this device and is not sent anywhere. It has no file names or web addresses in it.
      </p>
    </section>
  );
}
