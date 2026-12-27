import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { About } from "../src/components/home/about";
import { FeatureGrid } from "../src/components/home/feature-grid";
import { GettingStarted } from "../src/components/home/getting-started";
import { Introduction } from "../src/components/home/introduction";
import { HERO_DESCRIPTION, HeroFootnotes, HeroLogo, HeroTitle, INTRODUCTION_ID } from "../src/components/home/stage-hero";
import { REPOSITORY_URL } from "../src/lib/site";
import { ABOUT_SECTION_ID } from "../src/lib/site-nav";
import { all, textOf } from "../test-utils/markup";

// These tests read the markup the server sends for the home page: what a crawler, or a
// browser that has not run any script yet, receives. What the interactive cards do once
// their scripts are running is covered in home-sections-browser.test.tsx.

const render = (element: ReactElement) => renderToStaticMarkup(element);
const hrefs = (markup: string) => all(markup, "a").map(({ attributes }) => attributes.href);
const headings = (markup: string) =>
  [...markup.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, inner]) => [
    Number(level),
    inner.replace(/<[^>]+>/g, ""),
  ]);

const hero = render(
  <>
    <HeroLogo />
    <HeroTitle />
    <HeroFootnotes />
  </>,
);
const introduction = render(<Introduction />);
const features = render(<FeatureGrid />);
const gettingStarted = render(<GettingStarted />);
const about = render(<About />);
const below = introduction + features + gettingStarted + about;

describe("the hero in the player's empty state", () => {
  it("sets the wordmark and the two-line headline as display text, not as headings", () => {
    expect(textOf(hero)).toContain("LIGHTBIRD");
    expect(textOf(hero)).toContain("Drop in a video. Press play.");
    expect(headings(hero)).toEqual([]);
  });

  it("marks the square around the logo as the part the background scene keeps clear", () => {
    expect(hero.match(/data-scene-keeper/g)).toHaveLength(1);
    // The logo is decorative here: the wordmark beside it carries the name.
    expect(hero).toMatch(/<span data-scene-keeper="[^"]*" class="home-hero-logo"><img\b[^>]*alt=""/);
  });

  it("says what the player opens and that local files stay on the device", () => {
    expect(HERO_DESCRIPTION).toBe(
      "MKV, MP4, WebM and HLS streams, with subtitles, audio tracks and playlists. Local files stay on your device.",
    );
  });

  it("mentions dropping files and the shortcut key, with the key as a kbd", () => {
    expect(textOf(hero)).toContain("or drop video and subtitle files anywhere");
    expect(textOf(hero)).toContain("for shortcuts");
    expect(all(hero, "kbd").map(({ text }) => text)).toEqual(["?"]);
  });

  it("lists the supported formats as a named list", () => {
    const [list] = all(hero, "ul");
    expect(list.attributes["aria-label"]).toBe("Supported formats");
    expect(all(hero, "li").map(({ text }) => text)).toEqual(["MKV", "MP4", "WEBM", "MOV", "AVI", "HLS", "SRT", "VTT", "ASS"]);
  });

  it("leads down the page with a real link to the introduction", () => {
    const [cue] = all(hero, "a");
    expect(cue.attributes.href).toBe(`#${INTRODUCTION_ID}`);
    expect(cue.text).toBe("What is LightBird");
    expect(introduction).toContain(`<section id="${INTRODUCTION_ID}"`);
  });

  it("marks its two rows of small grey text as quiet, so no icon of the background lights up behind them", () => {
    const quiet = [...hero.matchAll(/<(\w+) data-scene-quiet="[^"]*" class="([^" ]+)/g)].map(([, tag, name]) => [tag, name]);
    expect(quiet).toEqual([
      ["p", "home-hero-hint"],
      ["div", "home-stage-foot"],
    ]);
  });

  it("adds no buttons of its own: the player brings Open video and Open URL", () => {
    expect(all(hero, "button")).toHaveLength(0);
  });
});

describe("the sections under the stage", () => {
  it("carry the one h1 of the page, in the introduction", () => {
    expect(headings(below).filter(([level]) => level === 1)).toEqual([
      [1, "An online video player for your browser. A video toolkit for your app."],
    ]);
    expect(headings(introduction)).toHaveLength(1);
  });

  it("never skip a heading level", () => {
    const levels = headings(below).map(([level]) => level as number);
    levels.reduce((previous, level) => {
      expect(level).toBeLessThanOrEqual(previous + 1);
      return level;
    }, 0);
  });

  it("name no version number", () => {
    expect(textOf(below)).not.toMatch(/\bv?\d+\.\d+\.\d+/);
  });

  it("link to the repository exactly once, from the About section", () => {
    expect(hrefs(below).filter((href) => href.startsWith("https://github.com"))).toEqual([REPOSITORY_URL]);
    expect(hrefs(about)).toContain(REPOSITORY_URL);
  });

  it("open only links that leave the site in a new tab, and say so", () => {
    for (const { attributes, text } of all(below, "a")) {
      if (attributes.href.startsWith("https://")) {
        expect(attributes).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
        expect(text).toContain("(opens in a new tab)");
      } else {
        expect(attributes.target).toBeUndefined();
      }
    }
  });
});

describe("Introduction", () => {
  it("states that the project is free and MIT licensed", () => {
    expect(textOf(introduction)).toContain("Free and open source · MIT licensed");
  });

  it("sets the h1 in the page title recipe that the other pages use", () => {
    const [h1] = all(introduction, "h1");
    expect(h1.attributes.class.split(" ")).toContain("page-title");
    expect(all(gettingStarted, "h2")[0].attributes.class).toBe("section-title");
  });

  it("names its section by the h1", () => {
    const [h1] = all(introduction, "h1");
    expect(introduction).toContain(`aria-labelledby="${h1.attributes.id}"`);
  });

  it("links to the documentation and the playground", () => {
    expect(hrefs(introduction)).toEqual(["/docs", "/playground"]);
  });
});

describe("FeatureGrid", () => {
  it("is a named section of six cards, each an article with an h2", () => {
    expect(features).toMatch(/^<section aria-label="What LightBird does"/);
    expect(all(features, "article")).toHaveLength(6);
    expect(headings(features)).toEqual([
      [2, "Watch local videos"],
      [2, "Your files stay with you"],
      [2, "Open a video stream"],
      [2, "Subtitles that keep time"],
      [2, "Keyboard first"],
      [2, "Build with LightBird"],
    ]);
  });

  it("links to the MKV, HLS and React guides", () => {
    expect(hrefs(features)).toEqual(["/mkv-player", "/hls-player", "/react-video-player"]);
  });

  it("lists the three packages with what each one is", () => {
    expect(all(features, "li").map(({ text }) => text)).toEqual([
      "@lightbird/player-reactReact player",
      "@lightbird/playerWeb Component",
      "@lightbird/coreEngine and hooks",
    ]);
  });

  it("hides the purely decorative illustrations from assistive technology", () => {
    // The player, the file's journey, the quality menu and the keycaps.
    expect(features.match(/aria-hidden="true" class="relative mb-2 /g)).toHaveLength(4);
  });

  it("keeps the subtitle sync control available: a named group with two buttons and a value", () => {
    expect(features).toContain('role="group" aria-label="Subtitle sync demo"');
    expect(all(features, "button").filter(({ attributes }) => attributes["aria-label"]).map(({ attributes }) => attributes["aria-label"]))
      .toEqual(expect.arrayContaining(["Earlier", "Later"]));
    expect(all(features, "output")).toHaveLength(1);
  });

  it("renders every integration's install command and sample, with only the first one showing", () => {
    const panels = [...features.matchAll(/<div role="tabpanel"([^>]*)>/g)].map(([, attributes]) => attributes);
    expect(panels).toHaveLength(3);
    expect(panels.map((attributes) => /\bhidden\b/.test(attributes))).toEqual([false, true, true]);
    for (const command of ["npm install @lightbird/core @lightbird/player-react", "npm install @lightbird/player", "npm install @lightbird/core"]) {
      expect(textOf(features)).toContain(command);
    }
  });

  it("sets each integration's sample flush in the card, with no class that has to override another", () => {
    expect(features).not.toMatch(/class="[^"]*!/);
    const panels = features.split('<div role="tabpanel"').slice(1);
    for (const panel of panels) {
      // The sample's own frame comes after the command row: it brings no border and no corners.
      const [, frame = ""] = panel.match(/<div class="(overflow-hidden[^"]*)"/) ?? [];
      expect(frame.split(" ").filter((name) => /^(border|rounded)\b/.test(name))).toEqual([]);
    }
    expect(panels).toHaveLength(3);
  });

  it("fades an integration's panel in whenever it is shown", () => {
    // An element that was not displayed starts its animation over when it is displayed again.
    const panels = all(features, "div").filter(({ attributes }) => attributes.role === "tabpanel");
    expect(panels).toHaveLength(3);
    for (const { attributes } of panels) {
      expect(attributes.class.split(" ")).toEqual(expect.arrayContaining(["animate-in", "fade-in"]));
    }
  });
});

describe("GettingStarted", () => {
  it("is the section with the id the documentation links to, named by its heading", () => {
    const [h2] = all(gettingStarted, "h2");
    expect(h2.text).toBe("Start watching or start building");
    expect(gettingStarted).toMatch(new RegExp(`^<section id="getting-started" aria-labelledby="${h2.attributes.id}"`));
  });

  it("gives the three steps to watch as an ordered list", () => {
    const lists = all(gettingStarted, "ol");
    expect(lists).toHaveLength(1);
    expect(all(lists[0].inner, "li").map(({ text }) => text.replace(/^\d+/, ""))).toEqual([
      "Choose Open video in the player above. No account is required.",
      "Use the playlist to queue more files.",
      "Use the subtitles menu to add captions.",
    ]);
  });

  it("links to the installation guide, the playground and the Web Component guide", () => {
    expect(hrefs(gettingStarted)).toEqual(["/docs#install", "/playground", "/web-component-video-player"]);
  });

  it("says that its two lists are lists, which Safari stops doing for a list without markers", () => {
    const lists = [...all(gettingStarted, "ol"), ...all(gettingStarted, "ul")];
    expect(lists.map(({ attributes }) => [attributes.role, attributes["aria-labelledby"]])).toEqual([
      ["list", "getting-started-watch"],
      ["list", "getting-started-build"],
    ]);
  });
});

describe("About", () => {
  it("is the section the island's About item points at, named by its heading", () => {
    const [h2] = all(about, "h2");
    expect(h2.text).toBe("About LightBird");
    expect(about).toMatch(new RegExp(`^<section id="${ABOUT_SECTION_ID}" aria-labelledby="${h2.attributes.id}"`));
  });

  it("says what the project is, its licence and who built it", () => {
    expect(textOf(about)).toContain(
      "A free, open-source browser video player and JavaScript video player libraries. MIT licensed. Built by Punyam Singh.",
    );
  });

  it("shows the repository by its owner and name", () => {
    const [card] = all(about, "a").filter(({ attributes }) => attributes.href === REPOSITORY_URL);
    expect(card.text).toContain("punyamsingh/lightbird");
    expect(card.text).toContain("Source and issues on GitHub");
  });

  it("lets the repository link wrap, so its arrow moves down before the address is squeezed", () => {
    const [card] = all(about, "a").filter(({ attributes }) => attributes.href === REPOSITORY_URL);
    expect(card.attributes.class.split(" ")).toContain("flex-wrap");
    // The address may shrink, and asks for about a hundred pixels before it shares its row.
    const [, text] = about.match(/<span class="([^"]*)"><code\b/) ?? [];
    const [, basis] = text.match(/(?:^| )flex-\[1_1_([\d.]+)rem\](?: |$)/) ?? [];
    expect(text.split(" ")).toContain("min-w-0");
    expect(Number(basis)).toBeGreaterThan(0);
    expect(Number(basis)).toBeLessThanOrEqual(6.5);
  });

  it("has a named navigation with a labelled list per column", () => {
    expect(all(about, "nav").map(({ attributes }) => attributes["aria-label"])).toEqual(["Explore LightBird"]);
    const columns = all(about, "h3");
    expect(columns.map(({ text }) => text)).toEqual(["Watch", "Build", "Packages"]);
    expect(all(about, "ul").map(({ attributes }) => attributes["aria-labelledby"])).toEqual(
      columns.map(({ attributes }) => attributes.id),
    );
  });

  it("links to the three packages on npm", () => {
    expect(hrefs(about).filter((href) => href.includes("npmjs.com"))).toEqual([
      "https://www.npmjs.com/package/@lightbird/core",
      "https://www.npmjs.com/package/@lightbird/player-react",
      "https://www.npmjs.com/package/@lightbird/player",
    ]);
  });
});
