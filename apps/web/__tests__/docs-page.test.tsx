import { renderToStaticMarkup } from "react-dom/server";
import content from "../src/app/docs/api-content.json";
import DocsPage from "../src/app/docs/page";
import { tocIds } from "../src/components/docs/toc";
import { NPM_URL } from "../src/lib/site";

// These tests read the markup the server sends for the documentation: what a crawler, or a
// browser that has not run any script yet, receives. What the navigation and the tabs do once
// their scripts are running is covered in docs-browser.test.tsx.

type Found = { attributes: Record<string, string>; text: string; inner: string };

const decode = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

const attributesOf = (source: string) =>
  Object.fromEntries([...source.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map(([, name, value = ""]) => [name, decode(value)]));

/** Every `tag` element in the markup, with its attributes, its markup and its text. */
function all(source: string, tag: string): Found[] {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "g");
  return [...source.matchAll(pattern)].map(([, attributes, inner]) => ({
    attributes: attributesOf(attributes),
    inner,
    text: decode(inner.replace(/<[^>]+>/g, "")),
  }));
}

/** The attributes of every opening `tag`, for elements that hold others of their own kind. */
const opening = (source: string, tag: string) =>
  [...source.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, "g"))].map(([, attributes]) => attributesOf(attributes));

const markup = renderToStaticMarkup(<DocsPage />);
const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
const documented = Object.values(content as Record<string, Record<string, unknown>>).flatMap((entries) => Object.keys(entries));

describe("the documentation page", () => {
  it("has one top-level heading", () => {
    expect(all(markup, "h1").map(({ text }) => text)).toEqual(["LightBird documentation"]);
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
      ["bundle-size-heading", "Bundle Size"],
      ["browser-support-heading", "Browser Support"],
    ]);
  });

  it.each([
    "api-core-heading",
    "api-search-heading",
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
});

describe("the link to npm in the server markup", () => {
  const toNpm = (source: string) => all(source, "a").filter(({ attributes }) => attributes.href === NPM_URL);
  const installation = markup.slice(markup.indexOf('<section id="install"'), markup.indexOf('<section id="all-features"'));

  it("is under the “On this page” list and under Installation", () => {
    expect(toNpm(all(markup, "nav")[0].inner)).toHaveLength(1);
    expect(toNpm(installation)).toHaveLength(1);
    expect(toNpm(markup)).toHaveLength(2);
  });

  it("opens the package's page in a new tab and says so", () => {
    for (const { attributes, text } of toNpm(markup)) {
      expect(attributes).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
      expect(text).toBe("@lightbird/core on npm↗ (opens in a new tab)");
    }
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
});

describe("reference content in the server markup", () => {
  const blocks = opening(markup, "pre");
  const regions = opening(markup, "div").filter(({ role }) => role === "region");

  it("has a row for every documented export", () => {
    const rows = opening(markup, "details").map(({ id }) => id);
    expect(rows).toHaveLength(documented.length);
    expect(rows.every((id) => /^(api-(core|search|hooks|ui)|web-component)-\w+$/.test(id))).toBe(true);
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

  it("keeps the browser support matrix: seven columns and ten features under its caption", () => {
    const matrix = all(markup, "table").find(({ inner }) => inner.includes("<caption"));
    expect(all(matrix?.inner ?? "", "caption").map(({ text }) => text)).toEqual([
      "LightBird features by browser and minimum version",
    ]);
    const headers = opening(matrix?.inner ?? "", "th");
    expect(headers.filter(({ scope }) => scope === "col")).toHaveLength(7);
    expect(headers.filter(({ scope }) => scope === "row")).toHaveLength(10);
  });

  it("titles the requirements with exactly “Requirements”", () => {
    const heading = all(markup, "h3").find(({ attributes }) => attributes.id === "browser-requirements");
    expect(heading?.inner).toBe("Requirements");
  });

  it("offers a copy button for the hero command, each install target and each code example", () => {
    const labels = all(markup, "button").map(({ attributes }) => attributes["aria-label"]).filter(Boolean);
    expect(labels.filter((label) => label === "Copy install command")).toHaveLength(4);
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
