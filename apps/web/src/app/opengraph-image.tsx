import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { packageNames, SITE_URL } from "@/lib/site";

export const alt = "LightBird — free browser video player, React components and Web Components";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const asset = (name: string) => readFile(join(process.cwd(), "assets/social-card", name));

/** The renderer brings one font, in one weight, so every face the card uses is handed to it. */
const faces = [
  { name: "Orbitron", weight: 900, file: "orbitron-900.woff" },
  { name: "Roboto", weight: 400, file: "roboto-400.woff" },
  { name: "Roboto", weight: 500, file: "roboto-500.woff" },
  { name: "Roboto", weight: 700, file: "roboto-700.woff" },
  { name: "Roboto Mono", weight: 500, file: "roboto-mono-500.woff" },
] as const;

export default async function SocialImage() {
  const [artwork, ...fonts] = await Promise.all([
    asset("artwork.svg"),
    ...faces.map(async ({ file, ...face }) => ({ ...face, style: "normal" as const, data: await asset(file) })),
  ]);
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", color: "#f1f5f9", fontFamily: "Roboto" }}>
      <img src={`data:image/svg+xml;base64,${artwork.toString("base64")}`} width={size.width} height={size.height} alt="" style={{ position: "absolute", top: 0, left: 0 }} />
      <div style={{ position: "absolute", left: 75, top: 78, width: 620, display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: 21, fontWeight: 500, letterSpacing: 3.75, color: "#6f8aa5" }}>FREE · OPEN SOURCE · MIT</div>
        <div style={{ display: "flex", marginTop: 21, fontFamily: "Orbitron", fontWeight: 900, fontSize: 79, lineHeight: 1, letterSpacing: 2.8 }}>
          <span>LIGHT</span><span style={{ color: "#39a6ff" }}>BIRD</span>
        </div>
        <div style={{ marginTop: 28, fontSize: 39, fontWeight: 700, lineHeight: 1.15 }}>Your videos. Your browser.</div>
        <div style={{ marginTop: 17, fontSize: 24.4, lineHeight: 1.4, color: "#b8c6d4" }}>
          A video player for the web with MKV, HLS, subtitles and playlists, plus React and Web Component packages.
        </div>
      </div>
      <div style={{ position: "absolute", left: 75, bottom: 78, display: "flex", gap: 11 }}>
        {packageNames.map((name) => (
          <div key={name} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid rgba(57, 166, 255, 0.35)", background: "rgba(0, 132, 250, 0.12)", color: "#cfe6ff", fontFamily: "Roboto Mono", fontWeight: 500, fontSize: 17 }}>{name}</div>
        ))}
      </div>
      <div style={{ position: "absolute", right: 73, bottom: 86, width: 412, display: "flex", justifyContent: "center", fontSize: 22.5, fontWeight: 500, letterSpacing: 0.5, color: "#8da3b8" }}>
        {new URL(SITE_URL).host}
      </div>
    </div>,
    { ...size, fonts },
  );
}
