import {
  defaultOptions,
  hostedPlaceholder,
  SAMPLE_PLAYLIST,
  SAMPLES,
  toConfig,
  toggleFeature,
  type PlaygroundOptions,
} from "../src/components/playground/options";
import { generateSnippet, WEB_COMPONENT_FEATURES } from "../src/lib/playground-snippet";

const src = "https://x.test/v.mp4";
const options = (changes: Partial<PlaygroundOptions> = {}): PlaygroundOptions => ({ ...defaultOptions, ...changes });

describe("defaultOptions", () => {
  it("is the styled control bar with every feature and nothing else switched on", () => {
    expect(defaultOptions).toEqual({
      controls: true,
      nativeControls: false,
      autoPlay: false,
      muted: false,
      playlist: false,
      features: [...WEB_COMPONENT_FEATURES],
      poster: "",
      subtitleUrl: "",
    });
  });

  it("produces the shortest snippet: a source and a bare controls attribute", () => {
    const { code } = generateSnippet(toConfig(defaultOptions, src), "web-component");
    expect(code).toContain(`<lightbird-player\n  src="${src}"\n  controls\n></lightbird-player>`);
  });
});

describe("toggleFeature", () => {
  it("switches a feature off, and back on", () => {
    const without = toggleFeature(WEB_COMPONENT_FEATURES, "pip");
    expect(without).not.toContain("pip");
    expect(without).toHaveLength(WEB_COMPONENT_FEATURES.length - 1);
    expect([...toggleFeature(without, "pip")].sort()).toEqual([...WEB_COMPONENT_FEATURES].sort());
  });

  it("returns a new list and leaves the one it was given alone", () => {
    const features = ["play", "seek"] as const;
    expect(toggleFeature(features, "seek")).toEqual(["play"]);
    expect(features).toEqual(["play", "seek"]);
  });
});

describe("hostedPlaceholder", () => {
  it("stands in for a local file with an address that is safe to paste", () => {
    expect(hostedPlaceholder("clip.mp4")).toBe("https://your-cdn.example.com/clip.mp4");
    expect(hostedPlaceholder('My "holiday" video #1.mkv')).toBe(
      "https://your-cdn.example.com/My%20%22holiday%22%20video%20%231.mkv",
    );
  });
});

describe("toConfig", () => {
  it("carries the switches over as they are", () => {
    const config = toConfig(options({ controls: false, nativeControls: true, autoPlay: true, muted: true }), src);
    expect(config).toMatchObject({ src, controls: false, nativeControls: true, autoPlay: true, muted: true });
  });

  it("trims the two addresses, and leaves out one that is blank", () => {
    const filled = toConfig(options({ poster: "  https://x.test/p.jpg ", subtitleUrl: " https://x.test/c.vtt  " }), src);
    expect(filled.poster).toBe("https://x.test/p.jpg");
    expect(filled.subtitleUrl).toBe("https://x.test/c.vtt");

    const blank = toConfig(options({ poster: "   ", subtitleUrl: "" }), src);
    expect(blank.poster).toBeUndefined();
    expect(blank.subtitleUrl).toBeUndefined();
  });

  it("adds the sample playlist only when the playlist is switched on", () => {
    expect(toConfig(options(), src).sources).toBeUndefined();
    expect(toConfig(options({ playlist: true }), src).sources).toEqual(SAMPLE_PLAYLIST);
  });

  it("hands over copies, so a configuration cannot change the options or the samples", () => {
    const config = toConfig(options({ playlist: true }), src);
    config.features?.pop();
    config.sources?.pop();
    expect(defaultOptions.features).toHaveLength(WEB_COMPONENT_FEATURES.length);
    expect(SAMPLE_PLAYLIST).toHaveLength(3);
  });
});

describe("the samples", () => {
  const addresses = [...SAMPLES.map(({ url }) => url), ...SAMPLE_PLAYLIST.map(({ src: url }) => url)];

  it("offers two films, each under its own name", () => {
    expect(SAMPLES.map(({ name }) => name)).toEqual(["Big Buck Bunny", "Sintel"]);
    expect(new Set(SAMPLES.map(({ url }) => url)).size).toBe(SAMPLES.length);
  });

  // The site is cross-origin isolated: a file from another site loads into a video element
  // only if that site sends a Cross-Origin-Resource-Policy header, which sample hosts do not.
  // A stream is fetched by the engine with CORS, which they allow.
  it("offers only streams, which the page can load from another site", () => {
    for (const url of addresses) expect(url).toMatch(/^https:\/\/[^?#]+\.m3u8$/);
  });

  it("no longer points at the sample bucket that was switched off", () => {
    for (const url of addresses) expect(url).not.toContain("gtv-videos-bucket");
  });

  it("has a playlist long enough for the element to treat it as one, starting with the samples", () => {
    expect(SAMPLE_PLAYLIST.map(({ title }) => title)).toEqual(["Big Buck Bunny", "Sintel", "Tears of Steel"]);
    expect(SAMPLE_PLAYLIST.slice(0, SAMPLES.length).map(({ src: url }) => url)).toEqual(SAMPLES.map(({ url }) => url));
    expect(new Set(SAMPLE_PLAYLIST.map(({ src: url }) => url)).size).toBe(SAMPLE_PLAYLIST.length);
  });
});
