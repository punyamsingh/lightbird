/**
 * @jest-environment jsdom
 */
import { defaultOptions, toConfig } from "../src/components/playground/options";
import {
  applyPlayerAttributes,
  PLAYER_ATTRIBUTES,
  playerAttributes,
} from "../src/components/playground/player-attributes";
import { generateSnippet, WEB_COMPONENT_FEATURES, type PlaygroundConfig } from "../src/lib/playground-snippet";

const playlist = [
  { src: "https://x.test/a.mp4", title: 'Clip "A" & co' },
  { src: "https://x.test/b.mp4", title: "Clip B" },
];

/** The configuration the playground opens with, for a video at a test address. */
function makeConfig(overrides: Partial<PlaygroundConfig> = {}): PlaygroundConfig {
  return { ...toConfig(defaultOptions, "https://x.test/v.mp4"), ...overrides };
}

/** The attributes that are set, without the ones to remove. */
function setAttributes(config: PlaygroundConfig): Record<string, string> {
  return Object.fromEntries(
    Object.entries(playerAttributes(config)).filter((entry): entry is [string, string] => entry[1] !== null),
  );
}

/** The attributes of the `<lightbird-player>` tag in a generated snippet, unescaped. */
function snippetAttributes(config: PlaygroundConfig): Record<string, string> {
  const { code } = generateSnippet(config, "web-component");
  const tag = code.match(/<lightbird-player\n([\s\S]*?)\n><\/lightbird-player>/);
  if (!tag) throw new Error("The snippet has no <lightbird-player> tag");
  return Object.fromEntries(
    tag[1].split("\n").map((line) => {
      const [, name, value = ""] = line.match(/^ {2}([a-z]+)(?:="(.*)")?$/) ?? [];
      return [name, value.replace(/&quot;/g, '"').replace(/&amp;/g, "&")];
    }),
  );
}

describe("playerAttributes", () => {
  it("sets a source and a bare controls attribute for the default configuration", () => {
    expect(playerAttributes(makeConfig())).toEqual({
      sources: null,
      src: "https://x.test/v.mp4",
      controls: "",
      nativecontrols: null,
      autoplay: null,
      muted: null,
      poster: null,
      subtitles: null,
    });
  });

  it("lists the chosen features in the element's order, whatever order they were chosen in", () => {
    expect(playerAttributes(makeConfig({ features: ["fullscreen", "play", "volume"] })).controls).toBe(
      "play volume fullscreen",
    );
  });

  it.each([
    ["every feature", [...WEB_COMPONENT_FEATURES]],
    ["no feature at all", []],
  ])("keeps a bare controls attribute with %s", (_, features) => {
    expect(playerAttributes(makeConfig({ features })).controls).toBe("");
  });

  it("removes controls, and native controls with them, when the bar is switched off", () => {
    const attributes = playerAttributes(makeConfig({ controls: false, nativeControls: true, features: ["play"] }));
    expect(attributes.controls).toBeNull();
    expect(attributes.nativecontrols).toBeNull();
  });

  it("gives a playlist of two or more the stage, and falls back to the single source below that", () => {
    const withPlaylist = playerAttributes(makeConfig({ sources: playlist }));
    expect(withPlaylist.src).toBeNull();
    expect(JSON.parse(withPlaylist.sources ?? "")).toEqual(playlist);

    const single = playerAttributes(makeConfig({ sources: playlist.slice(0, 1) }));
    expect(single.sources).toBeNull();
    expect(single.src).toBe("https://x.test/v.mp4");
  });

  it("describes the subtitle file as one English track", () => {
    const { subtitles } = playerAttributes(makeConfig({ subtitleUrl: "https://x.test/c.srt" }));
    expect(JSON.parse(subtitles ?? "")).toEqual([{ src: "https://x.test/c.srt", label: "Subtitles", srclang: "en" }]);
  });

  it.each<[string, Partial<PlaygroundConfig>]>([
    ["the defaults", {}],
    ["no control bar", { controls: false, nativeControls: true }],
    ["the browser's own controls", { nativeControls: true }],
    ["autoplay and muted", { autoPlay: true, muted: true }],
    ["a subset of features", { features: ["settings", "play", "seek"] }],
    ["no features", { features: [] }],
    ["a poster and subtitles", { poster: "https://x.test/p.jpg?a=1&b=2", subtitleUrl: 'https://x.test/c "final".vtt' }],
    ["a playlist", { sources: playlist }],
    ["a playlist of one", { sources: playlist.slice(0, 1) }],
    [
      "everything at once",
      { sources: playlist, poster: "p.jpg", nativeControls: true, autoPlay: true, muted: true, subtitleUrl: "c.vtt" },
    ],
  ])("sets exactly the attributes the snippet writes, with %s", (_, overrides) => {
    const config = makeConfig(overrides);
    expect(setAttributes(config)).toEqual(snippetAttributes(config));
  });
});

describe("applyPlayerAttributes", () => {
  const applied = (player: Element) =>
    Object.fromEntries([...player.attributes].map(({ name, value }) => [name, value]));

  it("sets what the configuration asks for", () => {
    const player = document.createElement("lightbird-player");
    applyPlayerAttributes(player, makeConfig({ muted: true, poster: "p.jpg" }));
    expect(applied(player)).toEqual({ src: "https://x.test/v.mp4", controls: "", muted: "", poster: "p.jpg" });
  });

  it("removes what the next configuration no longer asks for, and nothing else", () => {
    const player = document.createElement("lightbird-player");
    player.setAttribute("aria-label", "Demo player");
    applyPlayerAttributes(player, makeConfig({ autoPlay: true, subtitleUrl: "c.vtt", features: ["play"] }));
    applyPlayerAttributes(player, makeConfig({ controls: false, sources: playlist }));
    expect(applied(player)).toEqual({ "aria-label": "Demo player", sources: JSON.stringify(playlist) });
  });

  it("hands over the playlist before the single source, which the element ignores while it has a playlist", () => {
    const player = document.createElement("lightbird-player");
    const order: string[] = [];
    jest.spyOn(player, "setAttribute").mockImplementation((name) => void order.push(`set ${name}`));
    jest.spyOn(player, "removeAttribute").mockImplementation((name) => void order.push(`remove ${name}`));

    applyPlayerAttributes(player, makeConfig({ sources: playlist }));
    expect(order.slice(0, 2)).toEqual(["set sources", "remove src"]);
    expect(order).toHaveLength(PLAYER_ATTRIBUTES.length);

    order.length = 0;
    applyPlayerAttributes(player, makeConfig());
    expect(order.slice(0, 2)).toEqual(["remove sources", "set src"]);
  });
});
