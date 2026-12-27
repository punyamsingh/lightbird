import { renderToStaticMarkup } from "react-dom/server";
import PlaygroundPage, { metadata } from "../src/app/playground/page";
import { pages, SITE_URL } from "../src/lib/site";

// These tests read the markup the server sends for the playground: what a crawler, or a
// browser that has not run any script yet, receives. What the page does once its scripts are
// running is covered in playground-components.test.tsx.

// The React player is stood in for: it is the player's own business what it renders. The
// Web Component's package is only imported in the browser, when that target is chosen.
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

type Found = { attributes: Record<string, string>; text: string };

const decode = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

const attributesOf = (source: string) =>
  Object.fromEntries([...source.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map(([, name, value = ""]) => [name, decode(value)]));

/** Every `tag` element in the markup, with its attributes and its text. */
function all(source: string, tag: string): Found[] {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "g");
  return [...source.matchAll(pattern)].map(([, attributes, inner]) => ({
    attributes: attributesOf(attributes),
    text: decode(inner.replace(/<[^>]+>/g, "")),
  }));
}

const markup = renderToStaticMarkup(<PlaygroundPage />);
const main = all(markup, "main");
const text = decode(markup.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");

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

  it("offers both integrations in a named group, with React chosen", () => {
    expect(markup).toContain('role="group" aria-label="Integration target"');
    const targets = all(markup, "button").filter(({ text: label }) => label === "React" || label === "Web Component");
    // The note in the options offers the Web Component a second time; that one is not a toggle.
    const toggles = targets.filter(({ attributes }) => "aria-pressed" in attributes);
    expect(toggles.map(({ text: label, attributes }) => [label, attributes["aria-pressed"]])).toEqual([
      ["React", "true"],
      ["Web Component", "false"],
    ]);
  });

  it("arrives with the React player and the code that renders it", () => {
    expect(markup).toContain('data-testid="react-player"');
    expect(markup).not.toContain("<lightbird-player");
    const samples = all(markup, "pre").map(({ attributes, text: sample }) => [attributes["aria-label"], sample]);
    expect(samples[0]).toEqual(["Install command", "$ npm install @lightbird/player-react"]);
    expect(samples[1][0]).toBe("Generated code snippet");
    expect(samples[1][1]).toContain('import { LightBirdPlayer, Toaster } from "@lightbird/player-react";');
    expect(samples[1][1]).toContain("<LightBirdPlayer />");
  });

  it("names its three parts with headings, in the order they are used", () => {
    expect(all(markup, "h2").map((heading) => heading.text)).toEqual(["Preview", "Options", "Code"]);
  });

  it("gives no two elements the same id", () => {
    const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });
});
