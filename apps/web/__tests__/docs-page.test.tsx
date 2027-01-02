import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { renderToStaticMarkup } from "react-dom/server";
import content from "../src/app/docs/api-content.json";
import { hookCount } from "../src/app/docs/api-reference";
import DocsPage from "../src/app/docs/page";
import { tocIds } from "../src/components/docs/toc";
import { NPM_URL, pages } from "../src/lib/site";
import { all, decode, opening, type Found } from "../test-utils/markup";

const { startupFiles } = jest.requireActual<{
  startupFiles(file: string, read: (file: string) => string): Map<string, string>;
}>("../../../scripts/check-core-bundle.js");

// The stylesheet is read as text further down; there is nothing in it for a markup test to load.
jest.mock("../src/app/docs/docs.css", () => ({}));

// These tests read the markup the server sends for the documentation: what a crawler, or a
// browser that has not run any script yet, receives. What the navigation and the tabs do once
// their scripts are running is covered in docs-browser.test.tsx.

const markup = renderToStaticMarkup(<DocsPage />);
const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
const documented = Object.values(content as Record<string, Record<string, unknown>>).flatMap((entries) => Object.keys(entries));

describe("the documentation page", () => {
  it("has one top-level heading", () => {
    expect(all(markup, "h1").map(({ text }) => text)).toEqual(["LightBird documentation"]);
  });

  it("sets its title a step larger than the other pages', by asking the introduction for that size", () => {
    const [title] = all(markup, "h1");
    expect(title.attributes.class.split(" ")).toEqual(
      expect.arrayContaining(["page-title", "text-[length:clamp(2.375rem,5vw,3.75rem)]"]),
    );
    // Nothing styles the heading from the element around it.
    expect(opening(markup, "header")[0].class).not.toContain("[&");
  });

  it("titles every section with the section title recipe", () => {
    const titles = all(markup, "h2");
    expect(titles.length).toBeGreaterThan(0);
    for (const { attributes } of titles) expect(attributes.class).toBe("section-title");
  });

  it("names the page in its breadcrumb as the rest of the site names it", () => {
    const [breadcrumb] = all(markup, "nav").filter(({ attributes }) => attributes["aria-label"] === "Breadcrumb");
    expect(all(breadcrumb.inner, "li").at(-1)).toMatchObject({
      attributes: { "aria-current": "page" },
      text: `/${pages.docs.label}`,
    });
  });

  it("counts the hooks from the reference it lists them in, which matches what the package exports", () => {
    const entry = readFileSync(join(__dirname, "../../../packages/lightbird/src/react/index.ts"), "utf8");
    expect(hookCount).toBe(entry.match(/^export \{ use[A-Z]/gm)?.length);
    expect(opening(markup, "details").filter(({ id }) => /^api-hooks-use[A-Z]/.test(id))).toHaveLength(hookCount);

    const text = decode(markup.replace(/<[^>]+>/g, " "));
    expect(text).toContain(`${hookCount} React hooks`);
    expect(text).toContain(`Optional subpath: ${hookCount} headless React hooks.`);
    expect(text.match(/\d+ (headless )?React hooks/g)).toHaveLength(2);
  });

  it("keeps the content in one main landmark, after the navigation", () => {
    expect(opening(markup, "main")).toEqual([expect.objectContaining({ id: "content" })]);
    expect(markup.indexOf("<nav")).toBeLessThan(markup.indexOf("<main"));
  });

  it("gives no two elements the same id", () => {
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  it("names each section with its heading", () => {
    const headings = all(markup, "h2").map(({ attributes, text }) => [attributes.id, text]);
    expect(headings).toEqual([
      ["features-heading", "Why LightBird?"],
      ["install-heading", "Installation"],
      ["all-features-heading", "All Features"],
      ["api-heading", "API Reference"],
      ["web-component-heading", "Web Component @lightbird/player"],
      ["private-media-heading", "Private Media"],
      ["bundle-size-heading", "Bundle Size"],
      ["browser-support-heading", "Browser Support"],
    ]);
  });

  it.each([
    "api-core-heading",
    "api-source-heading",
    "api-search-heading",
    "api-captions-heading",
    "api-hooks-heading",
    "api-ui-heading",
    "web-component-attributes",
    "web-component-properties",
    "web-component-events",
    "browser-requirements",
    "api-core-createVideoPlayer",
    "api-search-searchSubtitles",
    "api-hooks-useVideoPlayback",
    "api-ui-LightBirdPlayer",
    "web-component-LightBirdPlayerElement",
    "install-tab-react-ui",
    "install-panel-vanilla-js",
  ])("still has the anchor #%s", (id) => {
    expect(ids).toContain(id);
  });

  it("leaves the distance anchors keep from the site navigation to the page's scroll padding", () => {
    expect(markup).not.toMatch(/scroll-m[ty]?-/);
  });

  it("types no arrow outside the code it quotes: the site's typeface would leave one to a fallback font", () => {
    expect(markup.replace(/<pre\b[\s\S]*?<\/pre>/g, "")).not.toMatch(/[←↑→↓↖↗↘↙]/);
  });

  it("draws the arrow on its two buttons, which are named by their words alone", () => {
    const buttons = all(markup, "a").filter(({ attributes }) => attributes.class?.split(" ").includes("btn"));
    expect(buttons.map(({ text, attributes }) => [text, attributes.href])).toEqual([
      ["Try the demo", pages.home.path],
      ["Open Playground", pages.playground.path],
    ]);
    for (const { inner } of buttons) expect(inner).toMatch(/<svg [^>]*aria-hidden="true"/);
  });

  it("keeps the title and the package of each API heading two words in its text", () => {
    const headings = all(markup, "h3").filter(({ attributes }) => /^api-\w+-heading$/.test(attributes.id ?? ""));
    expect(headings.map(({ text }) => text)).toEqual([
      "Core @lightbird/core",
      "Source Discovery @lightbird/core/source",
      "Subtitle Search @lightbird/core/search",
      "Caption Settings @lightbird/core/captions",
      "Load State @lightbird/core/load-state",
      "Fullscreen @lightbird/core/fullscreen",
      "Playback Diagnostics @lightbird/core/diagnostics",
      "React Hooks @lightbird/core/react",
      "UI Components @lightbird/player-react",
    ]);
    // The Web Component's own section names the package in its title.
    expect(all(markup, "h3").find(({ attributes }) => attributes.id === "web-component-exports")?.text).toBe("Package exports");
  });
});

describe("the “On this page” navigation in the server markup", () => {
  const nav = all(markup, "nav")[0];
  const links = all(nav.inner, "a").filter(({ attributes }) => attributes.href.startsWith("#"));

  it("is named by its title", () => {
    const title = all(nav.inner, "p").find(({ attributes }) => attributes.id === nav.attributes["aria-labelledby"]);
    expect(title?.text).toBe("On this page");
  });

  it("links to every section in page order", () => {
    expect(links.map(({ attributes }) => attributes.href)).toEqual(tocIds.map((id) => `#${id}`));
  });

  it.each(tocIds)("points #%s at an element of the page", (id) => {
    expect(ids.filter((candidate) => candidate === id)).toHaveLength(1);
  });

  it("starts with the overview as the current section", () => {
    const current = links.filter(({ attributes }) => "aria-current" in attributes);
    expect(current.map(({ attributes, text }) => [text, attributes["aria-current"]])).toEqual([["Overview", "location"]]);
  });

  it("offers the narrow-screen list as a collapsed disclosure of the same links", () => {
    const [toggle] = all(nav.inner, "button");
    expect(toggle.text).toBe("On this page");
    expect(toggle.attributes).toMatchObject({ type: "button", "aria-expanded": "false" });
    expect(ids).toContain(toggle.attributes["aria-controls"]);
    // Without scripts the pill could not open anything, so it is not shown.
    expect(toggle.attributes.class).toContain("[@media(scripting:none)]:hidden");
  });

  it("leaves the pill off a printed page", () => {
    const [toggle] = all(nav.inner, "button");
    expect(toggle.attributes.class.split(" ")).toContain("print:hidden");
  });

  it("underlines the current section where forced colours drop its tint", () => {
    const marks = (classes: string) => classes.split(" ").filter((name) => name.startsWith("forced-colors:"));
    for (const { attributes } of links) {
      expect(marks(attributes.class)).toEqual(expect.arrayContaining(["forced-colors:aria-[current]:underline"]));
      // Every mark depends on the state, so a link that is not current is left alone.
      expect(marks(attributes.class).every((name) => name.startsWith("forced-colors:aria-[current]:"))).toBe(true);
    }
  });
});

describe("keeping keyboard focus clear of the floating pill", () => {
  const stylesheet = readFileSync(join(__dirname, "../src/app/docs/docs.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const [, query = "", selector = "", declarations = ""] = stylesheet.match(/@media ([^{]+)\{\s*([^{]+)\{([^}]*)\}\s*\}/) ?? [];

  it("gives the stylesheet a hook on the navigation", () => {
    expect(opening(markup, "nav")[0].class.split(" ")).toContain("docs-toc");
    expect(selector.trim()).toBe("html:has(.docs-toc)");
  });

  it("reserves the pill's band below the lg breakpoint only, where the pill floats", () => {
    expect(query.trim()).toBe("not all and (min-width: 1024px)");
    expect(stylesheet.match(/scroll-padding-bottom/g)).toHaveLength(1);
  });

  it("sizes the band in rem, as the pill is, so it still clears the pill with enlarged text", () => {
    const [, band = ""] = declarations.match(/scroll-padding-bottom:\s*([^;]+);/) ?? [];
    // The pill's min-h-11, its distance from the bottom edge, and some air.
    expect(band).toBe("calc(2.75rem + max(1rem, env(safe-area-inset-bottom)) + 0.75rem)");
    expect(band).not.toMatch(/\dpx/);
    const [toggle] = all(all(markup, "nav")[0].inner, "button");
    expect(toggle.attributes.class.split(" ")).toContain("min-h-11");
  });
});

describe("the link to npm in the server markup", () => {
  const toNpm = (source: string) => all(source, "a").filter(({ attributes }) => attributes.href === NPM_URL);
  const installation = markup.slice(markup.indexOf('<section id="install"'), markup.indexOf('<section id="all-features"'));

  it("is under the “On this page” list and under Installation", () => {
    expect(toNpm(all(markup, "nav")[0].inner)).toHaveLength(1);
    expect(toNpm(installation)).toHaveLength(1);
    expect(toNpm(markup)).toHaveLength(2);
  });

  it("shows once at every width: in the rail from the lg breakpoint up, under Installation below it", () => {
    const paragraphOf = (source: string) => all(source, "p").filter(({ inner }) => inner.includes(NPM_URL));
    const hidingClasses = ({ attributes }: Found) => attributes.class.split(" ").filter((name) => /(^|:)hidden$/.test(name));
    expect(paragraphOf(all(markup, "nav")[0].inner).map(hidingClasses)).toEqual([["max-lg:hidden"]]);
    expect(paragraphOf(installation).map(hidingClasses)).toEqual([["lg:hidden"]]);
  });

  it("opens the package's page in a new tab and says so", () => {
    for (const { attributes, text } of toNpm(markup)) {
      expect(attributes).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
      expect(text).toBe("@lightbird/core on npm (opens in a new tab)");
    }
  });

  it("marks the way out with a drawn arrow that is hidden from assistive technology", () => {
    for (const { inner } of toNpm(markup)) expect(inner).toMatch(/<svg [^>]*aria-hidden="true"/);
  });

  it("is tall enough to press", () => {
    for (const { attributes } of toNpm(markup)) expect(attributes.class.split(" ")).toContain("min-h-11");
  });
});

describe("installation in the server markup", () => {
  const tabs = all(markup, "button").filter(({ attributes }) => attributes.role === "tab");
  const panels = opening(markup, "div").filter(({ role }) => role === "tabpanel");

  it("offers the three targets as tabs with the first one selected", () => {
    expect(tabs.map(({ text, attributes }) => [text, attributes["aria-selected"], attributes.tabindex])).toEqual([
      ["React UI", "true", "0"],
      ["Headless React", "false", "-1"],
      ["Vanilla JS", "false", "-1"],
    ]);
    expect(opening(markup, "div").filter(({ role }) => role === "tablist")).toEqual([
      expect.objectContaining({ "aria-label": "Installation target" }),
    ]);
  });

  it("sends every panel, showing only the selected one", () => {
    expect(panels.map((panel) => [panel.id, panel["aria-labelledby"], "hidden" in panel])).toEqual([
      ["install-panel-react-ui", "install-tab-react-ui", false],
      ["install-panel-headless-react", "install-tab-headless-react", true],
      ["install-panel-vanilla-js", "install-tab-vanilla-js", true],
    ]);
    expect(tabs.map(({ attributes }) => attributes["aria-controls"])).toEqual(panels.map(({ id }) => id));
  });

  it("carries each target's install command and example", () => {
    expect(markup).toContain("npm install @lightbird/core @lightbird/player-react");
    for (const example of ["LightBirdPlayer", "useVideoPlayback", "createVideoPlayer"]) expect(markup).toContain(example);
  });

  it("shows every install command after a prompt that is hidden from assistive technology and is not part of the command", () => {
    const commands = [...markup.matchAll(/<span aria-hidden="true"[^>]*>([^<]*)<\/span><code>([^<]*)<\/code>/g)];
    expect(commands.map(([, prompt, command]) => [prompt, command])).toEqual([
      ["$ ", "npm install @lightbird/core"],
      ["$ ", "npm install @lightbird/core @lightbird/player-react"],
      ["$ ", "npm install @lightbird/core"],
      ["$ ", "npm install @lightbird/core"],
    ]);
  });

  it("renders the React player inside the provider it needs, and imports both", () => {
    const panel = markup.slice(markup.indexOf('id="install-panel-react-ui"'), markup.indexOf('id="install-panel-headless-react"'));
    const [example] = all(panel, "pre").filter(({ attributes }) => attributes["aria-label"] === "Code example");
    expect(example.text).toContain("import { FeatureFlagsProvider, LightBirdPlayer } from '@lightbird/player-react'");
    expect(example.text).toMatch(/<FeatureFlagsProvider>\s*<LightBirdPlayer \/>\s*<\/FeatureFlagsProvider>/);
  });

  it("underlines the selected tab where forced colours drop its highlight", () => {
    const marks = (classes: string) => classes.split(" ").filter((name) => name.startsWith("forced-colors:"));
    for (const { attributes } of tabs) {
      expect(marks(attributes.class)).toEqual(expect.arrayContaining(["forced-colors:aria-selected:underline"]));
      // Every mark depends on the state, so a tab that is not selected is left alone.
      expect(marks(attributes.class).every((name) => name.startsWith("forced-colors:aria-selected:"))).toBe(true);
    }
  });
});

describe("the Web Component example in the server markup", () => {
  const section = markup.slice(markup.indexOf('<section id="web-component"'), markup.indexOf('<section id="private-media"'));
  const [example] = all(section, "pre").filter(({ attributes }) => attributes["aria-label"] === "Code example");

  it("says what resolves the package name, on the line above the import", () => {
    const lines = example.text.split("\n").map((line) => line.trim());
    const importLine = lines.indexOf("import '@lightbird/player';");
    expect(importLine).toBeGreaterThan(0);
    expect(lines[importLine - 1]).toBe(
      "// A bundler that processes HTML, such as Vite, resolves this import. On a plain page, add an import map first.",
    );
    expect(lines.indexOf('<script type="module">')).toBeLessThan(importLine);
  });
});

describe("the guide to private media", () => {
  const section = markup.slice(markup.indexOf('<section id="private-media"'), markup.indexOf('<section id="bundle-size"'));
  const example = join(__dirname, "../../../examples/private-media");
  const samples = all(section, "pre").map(({ text }) => text).join("\n");
  const read = (file: string) => readFileSync(join(example, file), "utf8");

  it("links only to files that the example has", () => {
    const folder = "https://github.com/punyamsingh/lightbird/tree/release/examples/private-media";
    const links = all(section, "a").map(({ attributes }) => attributes.href);
    expect(links).toHaveLength(5);
    for (const link of links) {
      expect(link.startsWith(folder)).toBe(true);
      const [path, anchor] = link.slice(folder.length).split("#");
      if (path) expect(read(path)).not.toBe("");
      if (anchor) expect(read("README.md").toLowerCase().replace(/ /g, "-")).toContain(`-${anchor}\n`);
    }
  });

  it("uses the functions, options and outcomes of the example", () => {
    const server = read("delivery.mjs");
    const page = read("public/private-player.js");
    expect(server).toContain("export function createDelivery({ client, bucket, getUser, findMedia, lifetime = 300,");
    expect(server).toContain("const MIN_LIFETIME = 60;");
    expect(page).toContain("export function playPrivateMedia(player, show)");
    for (const option of ["client", "bucket", "getUser", "findMedia"]) expect(samples).toMatch(new RegExp(`^  ${option}: `, "m"));
    for (const outcome of ["signed_out", "no_access", "unavailable"]) {
      expect(samples).toContain(`${outcome}: `);
      expect(page).toContain(`'${outcome}'`);
    }
    for (const method of ["open", "resume", "close"]) expect(samples).toContain(`media.${method}(`);
  });

  it("installs what the example depends on, and starts it by its name", () => {
    const { name, dependencies } = JSON.parse(read("package.json"));
    for (const dependency of Object.keys(dependencies)) expect(samples).toContain(dependency);
    expect(samples).toContain(`pnpm --filter ${name} start`);
  });
});

describe("the bundle size table", () => {
  const section = markup.slice(markup.indexOf('<section id="bundle-size"'), markup.indexOf('<section id="browser-support"'));
  const stated = Object.fromEntries(
    all(section, "tr").flatMap(({ inner }) => {
      const [size] = all(inner, "td");
      return size ? [[all(inner, "th")[0].text, size.text]] : [];
    }),
  );
  const packages = join(__dirname, "../../../packages");
  /** The gzip size in KB. The entry of core counts with the chunks that always load with it, as in the CI budget. */
  const gzippedKb = (file: string) => {
    const sources = file === "lightbird/dist/index.js"
      ? [...startupFiles("index.js", (name) => readFileSync(join(packages, "lightbird/dist", name), "utf8")).values()]
      : [readFileSync(join(packages, file))];
    return sources.reduce((sum, source) => sum + gzipSync(source, { level: 9 }).length, 0) / 1024;
  };

  it.each([
    ["@lightbird/core", ["lightbird/dist/index.js"]],
    ["@lightbird/core/react", ["lightbird/dist/react/index.js"]],
    ["@lightbird/player-react", ["ui/dist/index.js", "ui/dist/styles.css"]],
    ["@lightbird/player", ["web-component/dist/index.js"]],
  ])("states a size for %s within a kilobyte of its built entry, gzipped", (name, files) => {
    const figures = [...stated[name].matchAll(/(\d+) KB/g)].map(([, kilobytes]) => Number(kilobytes));
    expect(figures).toHaveLength(files.length);
    files.forEach((file, index) => expect(Math.abs(figures[index] - gzippedKb(file))).toBeLessThan(1));
  });

  it("says how the sizes are measured", () => {
    expect(decode(section.replace(/<[^>]+>/g, ""))).toContain(
      "Package sizes are each package's published entry file compressed with gzip, before a bundler minifies it.",
    );
  });
});

describe("reference content in the server markup", () => {
  const blocks = opening(markup, "pre");
  const regions = opening(markup, "div").filter(({ role }) => role === "region");

  it("has a row for every documented export", () => {
    const rows = opening(markup, "details").map(({ id }) => id);
    expect(rows).toHaveLength(documented.length);
    expect(rows.every((id) => /^(api-(core|source|search|captions|loading|fullscreen|diagnostics|hooks|ui)|web-component)-\w+$/.test(id))).toBe(true);
  });

  it("starts with every export closed", () => {
    expect(opening(markup, "details").some((row) => "open" in row)).toBe(false);
  });

  it("makes every code block a named group a keyboard can scroll", () => {
    expect(blocks.length).toBeGreaterThan(documented.length);
    for (const block of blocks) {
      expect(block).toMatchObject({ role: "group", tabindex: "0" });
      expect(["Code example", "Declaration", "Example"]).toContain(block["aria-label"]);
    }
    expect(blocks.filter((block) => block["aria-label"] === "Code example").length).toBeGreaterThanOrEqual(6);
  });

  it("puts every table in a named region a keyboard can scroll", () => {
    expect(regions.map((region) => [region["aria-label"], region.tabindex])).toEqual([
      ["Player features", "0"],
      ["Web Component attributes", "0"],
      ["Web Component properties and methods", "0"],
      ["Web Component parts, CSS properties and slots", "0"],
      ["What viewers of private media see", "0"],
      ["Package bundle sizes", "0"],
      ["Browser support matrix", "0"],
    ]);
    expect(opening(markup, "table")).toHaveLength(regions.length);
  });

  it("heads every table column and row", () => {
    for (const table of all(markup, "table")) {
      const headers = opening(table.inner, "th");
      const rows = opening(table.inner, "tr").length;
      expect(headers.every(({ scope }) => scope === "col" || scope === "row")).toBe(true);
      expect(headers.filter(({ scope }) => scope === "row")).toHaveLength(rows - 1);
    }
  });

  it("lets the slash-separated lists of the features table break after a slash", () => {
    const features = all(markup, "table")[0];
    expect(features.inner).toContain("(brightness/<wbr/>contrast/<wbr/>saturation/<wbr/>hue), zoom");
    expect(features.text).toContain("Video filters (brightness/contrast/saturation/hue), zoom");
    expect(features.text).toContain("SRT, VTT, ASS/SSA, encoding detection, sync offset");
  });

  it("keeps the browser support matrix: seven columns and eleven features under its caption", () => {
    const matrix = all(markup, "table").find(({ inner }) => inner.includes("<caption"));
    expect(all(matrix?.inner ?? "", "caption").map(({ text }) => text)).toEqual([
      "LightBird features by browser and minimum version",
    ]);
    const headers = opening(matrix?.inner ?? "", "th");
    expect(headers.filter(({ scope }) => scope === "col")).toHaveLength(7);
    expect(headers.filter(({ scope }) => scope === "row")).toHaveLength(11);
  });

  it("reads the arrow in a feature's name as a word, and draws it for the eye", () => {
    const matrix = all(markup, "table").find(({ inner }) => inner.includes("<caption"));
    const [conversion] = all(matrix?.inner ?? "", "th").filter(({ text }) => text.includes("WebVTT"));
    expect(conversion.text).toBe("SRT to WebVTT");
    expect(conversion.inner).toMatch(/^SRT <svg [^>]*aria-hidden="true"[^>]*>.*<\/svg><span class="sr-only">to<\/span> WebVTT$/);
  });

  it("titles the requirements with exactly “Requirements”", () => {
    const heading = all(markup, "h3").find(({ attributes }) => attributes.id === "browser-requirements");
    expect(heading?.inner).toBe("Requirements");
  });

  it("lets a row of the reference wrap, so its kind moves under a name it does not fit beside", () => {
    const rows = all(markup, "details");
    expect(rows).toHaveLength(documented.length);
    for (const { inner } of rows) {
      const [summary] = all(inner, "summary");
      expect(summary.attributes.class.split(" ")).toEqual(expect.arrayContaining(["flex", "flex-wrap"]));
      // The name asks for room for twelve characters before the row wraps, and breaks when it must.
      const [name] = all(summary.inner, "code");
      expect(name.attributes.class.split(" ")).toEqual(expect.arrayContaining(["flex-[1_1_12ch]", "[overflow-wrap:anywhere]"]));
      // An identifier in the description breaks rather than run under the card's clipped edge.
      const [, details = ""] = inner.match(/<\/summary><div class="([^"]*)"/) ?? [];
      expect(details.split(" ")).toContain("[overflow-wrap:anywhere]");
    }
  });

  it("offers a copy button for the hero command, each install target and each code example", () => {
    const labels = all(markup, "button").map(({ attributes }) => attributes["aria-label"]).filter(Boolean);
    // No two copy buttons share a name: each install command is named after its tab.
    expect(labels.filter((label) => /install command$/.test(label))).toEqual([
      "Copy install command",
      "Copy React UI install command",
      "Copy Headless React install command",
      "Copy Vanilla JS install command",
    ]);
    expect(labels).toEqual(
      expect.arrayContaining([
        "Copy React UI example",
        "Copy Headless React example",
        "Copy Vanilla JS example",
        "Copy styles import",
        "Copy Web Component example",
        "Copy response headers",
      ]),
    );
  });
});
