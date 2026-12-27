import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrivacyArt } from "../src/components/home/feature-art";
import { keycaps } from "../src/components/home/keycaps";
import { ShortcutKeycaps } from "../src/components/home/shortcut-keycaps";
import { SubtitleSyncDemo } from "../src/components/home/subtitle-sync-demo";

// Three panels of the feature cards rearrange themselves when they are too narrow for their
// content: a small screen, or enlarged text. The rearranging is done by container queries in
// home.css, which nothing here can lay out. What these tests hold together is the two halves
// of each one: the panel the stylesheet measures, and the part inside it that it moves.

// A checkout may give the stylesheet Windows line endings; the patterns below are written with "\n".
const stylesheet = readFileSync(join(__dirname, "../src/components/home/home.css"), "utf8").replace(/\r\n/g, "\n");

/** The class attributes in the markup, outermost first. */
const classLists = (element: ReactElement) =>
  [...renderToStaticMarkup(element).matchAll(/class="([^"]*)"/g)].map(([, names]) => names.split(/\s+/));

const panels: Array<[name: string, element: ReactElement, panel: string, part: string]> = [
  ["subtitle sync control", <SubtitleSyncDemo key="sync" />, "home-sync", "home-sync-controls"],
  ["shortcut keycaps", <ShortcutKeycaps key="keys" />, "home-keycaps", "home-keycaps-keys"],
  ["way of a local file", <PrivacyArt key="flow" />, "home-flow", "home-flow-stops"],
];

describe.each(panels)("the %s", (_name, element, panel, part) => {
  it("is the panel the stylesheet measures", () => {
    expect(classLists(element)[0]).toContain(panel);
    expect(stylesheet).toContain(`.home-page .${panel} {\n  container: ${panel} / inline-size;\n}`);
  });

  it("holds the part the stylesheet rearranges in a narrow panel", () => {
    expect(classLists(element).slice(1).filter((names) => names.includes(part))).toHaveLength(1);
    const rule = new RegExp(`@container ${panel} \\(width < [\\d.]+em\\) \\{\\n  \\.home-page \\.${part} \\{`);
    expect(stylesheet).toMatch(rule);
  });
});

describe("what a narrow panel moves", () => {
  it("is each shortcut's action, an element of its own beside the key", () => {
    const markup = renderToStaticMarkup(<ShortcutKeycaps />);
    const actions = [...markup.matchAll(/<\/kbd><span[^>]*>([^<]*)<\/span>/g)].map(([, action]) => action);
    expect(actions).toEqual(keycaps.map(({ action }) => action));
  });

  it("is the two links between the three stops of a file, the only spans among them", () => {
    const markup = renderToStaticMarkup(<PrivacyArt />);
    // Everything after the opening tag of the row, read tag by tag down to its closing tag.
    const inside = markup.slice(markup.indexOf(">", markup.indexOf("home-flow-stops")) + 1);
    const children: string[] = [];
    let depth = 0;
    for (const [, opened] of inside.matchAll(/<(div|span)\b[^>]*>|<\/(?:div|span)>/g)) {
      if (opened && depth === 0) children.push(opened);
      depth += opened ? 1 : -1;
      if (depth < 0) break;
    }
    // The stops are divs. The stylesheet stands the first and the last span upright.
    expect(children).toEqual(["div", "span", "div", "span", "div"]);
  });

  it("carries its dot on a courier that is the track less the dot, so the courier's own length is the whole way", () => {
    const markup = renderToStaticMarkup(<PrivacyArt />);
    const [, courier, dot] = markup.match(/<span class="(home-art-courier [^"]*)"><span class="([^"]*)"><\/span><\/span>/) ?? [];
    // The stylesheet moves the courier by 100% of itself: it starts at the head of the track and stops a dot short of the end.
    expect(stylesheet).toMatch(/@keyframes home-travel \{[^@]*transform: translateX\(100%\);/);
    const [, short] = courier.match(/(?:^| )right-\[(\d+px)\](?: |$)/) ?? [];
    expect(courier.split(" ")).toEqual(expect.arrayContaining(["absolute", "left-0"]));
    expect(short).toBeDefined();
    expect(dot.split(" ")).toContain(`size-[${short}]`);
  });
});
