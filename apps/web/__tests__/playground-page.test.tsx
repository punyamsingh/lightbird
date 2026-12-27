import { renderToStaticMarkup } from "react-dom/server";
import PlaygroundPage, { metadata } from "../src/app/playground/page";
import { pages, SITE_URL } from "../src/lib/site";
import { all, opening, textOf } from "../test-utils/markup";

// These tests read the markup the server sends for the playground: what a crawler, or a
// browser that has not run any script yet, receives. What the page does once its scripts are
// running is covered in playground-components.test.tsx.

// The React player is stood in for: it is the player's own business what it renders. The
// Web Component's package is only imported in the browser, once the preview is on the page.
jest.mock(
  "@lightbird/player-react",
  () => {
    const { createElement } = jest.requireActual<typeof import("react")>("react");
    return {
      LightBirdPlayer: () => createElement("div", { "data-testid": "react-player" }),
      PlayerErrorBoundary: ({ children }: { children: unknown }) => children,
    };
  },
  { virtual: true },
);

const markup = renderToStaticMarkup(<PlaygroundPage />);
const main = all(markup, "main");
const text = textOf(markup);

describe("the playground page", () => {
  it("has its own title, description and canonical address", () => {
    expect(metadata).toMatchObject({
      title: { absolute: pages.playground.title },
      description: pages.playground.description,
      alternates: { canonical: `${SITE_URL}/playground` },
    });
  });

  it("has one top-level heading, worded as the address is known by", () => {
    expect(all(markup, "h1").map((heading) => heading.text)).toEqual(["Video player integration playground"]);
  });

  it("keeps everything in one main landmark, which the skip link targets", () => {
    expect(main).toHaveLength(1);
    expect(main[0].attributes.id).toBe("content");
    expect(markup.startsWith("<main")).toBe(true);
    expect(markup.endsWith("</main>")).toBe(true);
  });

  it("lays a veil over the background scene rather than hiding it", () => {
    const grounds = main[0].attributes.class.split(" ").filter((name) => name.startsWith("bg-"));
    expect(grounds).toEqual(["bg-veil"]);
  });

  it("says where the page is, with a way back to the home page", () => {
    const [breadcrumb] = all(markup, "nav");
    expect(breadcrumb.attributes["aria-label"]).toBe("Breadcrumb");
    expect(markup).toMatch(/<nav aria-label="Breadcrumb">.*?<a [^>]*href="\/"/);
    // The slash before the page's name is decoration, hidden from assistive technology.
    const current = all(markup, "li").find(({ attributes }) => attributes["aria-current"] === "page");
    expect(current?.text).toBe(`/${pages.playground.label}`);
  });

  it("introduces the page in a sentence that says files stay in the browser", () => {
    expect(text).toContain(
      "Load a video, change the options, and copy a snippet that reproduces exactly what you see. " +
        "Everything runs client-side — your files never leave the browser.",
    );
  });

  it("offers both integrations in a named group, with the Web Component chosen", () => {
    expect(markup).toContain('role="group" aria-label="Integration target"');
    const targets = all(markup, "button").filter(({ text: label }) => label === "React" || label === "Web Component");
    expect(targets.map(({ text: label, attributes }) => [label, attributes["aria-pressed"]])).toEqual([
      ["React", "false"],
      ["Web Component", "true"],
    ]);
  });

  it("arrives with the Web Component's preview on its way and the code that renders the element", () => {
    expect(markup).not.toContain('data-testid="react-player"');
    // The element itself is created in the browser, once its package has been imported.
    expect(markup).not.toContain("<lightbird-player");
    const [status] = all(markup, "p").filter(({ attributes }) => attributes.role === "status");
    const [loading, withoutScript, ...others] = all(status.inner, "span");
    expect(others).toEqual([]);
    expect(loading.text).toBe("Loading the preview…");
    // No script, no element: the frame says so, in place of a loading line that would never end.
    expect(withoutScript.text).toBe("The preview needs JavaScript.");
    const shown = (classes: string) => classes.split(" ").map((name) => name.replace("[@media(scripting:none)]:", "without script: "));
    expect(shown(loading.attributes.class)).toEqual(["without script: hidden"]);
    expect(shown(withoutScript.attributes.class)).toEqual(["hidden", "without script: block"]);
    expect(all(markup, "code").map(({ text: tag }) => tag)).toContain("<lightbird-player>");

    const samples = all(markup, "pre").map(({ attributes, text: sample }) => [attributes["aria-label"], sample]);
    expect(samples[0]).toEqual(["Install command", "$ npm install @lightbird/player"]);
    expect(samples[1][0]).toBe("Generated code snippet");
    expect(samples[1][1]).toContain('import "@lightbird/player";');
    expect(samples[1][1]).toContain(
      '<lightbird-player\n  src="https://your-cdn.example.com/video.mp4"\n  controls\n></lightbird-player>',
    );
  });

  it("arrives with the options within reach, and a way to choose a video", () => {
    const [options] = opening(markup, "fieldset");
    expect(options).not.toHaveProperty("disabled");
    const switches = all(markup, "button").filter(({ attributes }) => attributes.role === "switch");
    expect(switches.map(({ attributes }) => attributes["aria-checked"])).toEqual(["true", "false", "false", "false", "false"]);
    expect(markup).not.toContain("zero-config drop-in");
    expect(all(markup, "label").map(({ text: label }) => label)).toContain("Drop or browse a video");
  });

  it("names its three parts with headings, in the order they are used", () => {
    expect(all(markup, "h2").map((heading) => heading.text)).toEqual(["Preview", "Options", "Code"]);
  });

  it("gives no two elements the same id", () => {
    const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });
});
