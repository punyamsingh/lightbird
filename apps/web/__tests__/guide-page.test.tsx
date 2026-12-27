import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import GuidePage, { generateMetadata, generateStaticParams } from "../src/app/[guide]/page";
import { guides } from "../src/content/guides";
import { pages, SITE_URL } from "../src/lib/site";
import { all, decode } from "../test-utils/markup";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

// These tests read the markup the server sends for a guide: what a crawler, or a browser that
// has not run any script yet, receives.

const slugOf = (path: string) => path.slice(1);
const render = async (slug: string) => renderToStaticMarkup(await GuidePage({ params: Promise.resolve({ guide: slug }) }));

describe("guide routes", () => {
  it("builds one static page per guide", () => {
    expect(generateStaticParams()).toEqual([
      { guide: "mkv-player" },
      { guide: "hls-player" },
      { guide: "react-video-player" },
      { guide: "web-component-video-player" },
    ]);
  });

  it("gives each guide its own title, description and canonical address", async () => {
    for (const { page } of guides) {
      const metadata = await generateMetadata({ params: Promise.resolve({ guide: slugOf(page.path) }) });
      expect(metadata).toMatchObject({
        title: { absolute: page.title },
        description: page.description,
        alternates: { canonical: `${SITE_URL}${page.path}` },
      });
    }
  });

  it("brings no stylesheet of its own, which would be one more request before a guide can be drawn", () => {
    const route = join(__dirname, "../src/app/[guide]");
    expect(readFileSync(join(route, "page.tsx"), "utf8")).not.toMatch(/\.css["']/);
    expect(existsSync(join(route, "guide.css"))).toBe(false);
  });

  it("answers an unknown address with the not-found page", async () => {
    await expect(render("dvd-player")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(generateMetadata({ params: Promise.resolve({ guide: "dvd-player" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe.each(guides.map((guide) => [guide.page.path, guide] as const))("the guide at %s", (path, guide) => {
  let markup = "";
  beforeAll(async () => {
    markup = await render(slugOf(path));
  });

  it("is the main landmark the skip link points at, and paints no background over the scene", () => {
    const [main] = all(markup, "main");
    expect(main.attributes.id).toBe("content");
    expect(main.attributes.class).not.toMatch(/\bbg-/);
  });

  it("has the guide's heading as its only h1, under a breadcrumb that names the page", () => {
    expect(all(markup, "h1").map(({ text }) => text)).toEqual([guide.heading]);
    const [breadcrumb] = all(markup, "nav").filter(({ attributes }) => attributes["aria-label"] === "Breadcrumb");
    expect(all(breadcrumb.inner, "li").at(-1)).toMatchObject({ attributes: { "aria-current": "page" }, text: `/${guide.page.label}` });
    expect(markup).toContain(guide.audience);
    expect(decode(markup)).toContain(guide.intro);
  });

  it("sets its title and introduction as display type, by asking the introduction for that size", () => {
    const [title] = all(markup, "h1");
    expect(title.attributes.class.split(" ")).toEqual(
      expect.arrayContaining(["page-title", "max-w-[38.75rem]", "text-[length:clamp(2.375rem,5vw,3.875rem)]"]),
    );
    const [introduction] = all(markup, "p").filter(({ text }) => text === guide.intro);
    expect(introduction.attributes.class.split(" ")).toContain("text-[1.125rem]");
    // Nothing styles the heading from the element around it.
    const [, header = ""] = markup.match(/<header class="([^"]*)"/) ?? [];
    expect(header).not.toBe("");
    expect(decode(header)).not.toContain("[&");
  });

  it("offers the guide's call to action as the primary button", () => {
    const buttons = all(markup, "a").filter(({ attributes }) => attributes.class?.includes("btn-primary"));
    expect(buttons).toHaveLength(1);
    expect(buttons[0].attributes.href).toBe(guide.action.href);
    // The arrow is decoration, and drawn: the label is all the text there is.
    expect(buttons[0].text).toBe(guide.action.label);
    expect(buttons[0].inner).toMatch(/<svg [^>]*aria-hidden="true"/);
  });

  it("types no arrow, which the site's typeface would leave to a fallback font", () => {
    expect(markup.replace(/<pre\b[\s\S]*?<\/pre>/g, "")).not.toMatch(/[←↑→↓↖↗↘↙]/);
  });

  it("marks one square beside the title for the background scene, hidden from assistive technology", () => {
    expect(markup.match(/data-scene-keeper/g)).toHaveLength(1);
    expect(markup).toMatch(/<div aria-hidden="true"[^>]*><span data-scene-keeper="true" class="[^"]*\bsize-\[96px\][^"]*"><img alt=""/);
  });

  it("keeps the mark's column in pixels, so enlarged text cannot take the row from the title", () => {
    const [, column = ""] = markup.match(/<div aria-hidden="true" class="([^"]*)"><span data-scene-keeper/) ?? [];
    const minimums = column.split(" ").filter((name) => /(^|:)min-w-/.test(name));
    expect(minimums).toHaveLength(1);
    // A rem minimum, such as min-w-60, doubles with the text while the mark inside it stays 96px.
    expect(minimums[0]).toMatch(/:min-w-\[240px\]$/);
  });

  it("orders its headings: the sections, the questions, then the other guides", () => {
    expect(all(markup, "h2").map(({ text }) => text)).toEqual([
      ...guide.sections.map(({ heading }) => heading),
      "Common questions",
      "More guides",
    ]);
  });

  it("keeps the #questions anchor on the questions' heading, which names their section", () => {
    expect(all(markup, "h2").find(({ text }) => text === "Common questions")?.attributes.id).toBe("questions");
    expect(markup.match(/\sid="questions"/g)).toHaveLength(1);

    const named = all(markup, "section").filter(({ attributes }) => "aria-labelledby" in attributes);
    expect(named.map(({ attributes }) => attributes["aria-labelledby"])).toEqual(["questions", "more-guides"]);
    expect(all(named[0].inner, "h2").map(({ text }) => text)).toEqual(["Common questions"]);
    expect(named[0].inner).toContain("<details");
  });

  it("renders every paragraph, numbered step and code sample on the server", () => {
    const text = decode(markup.replace(/<[^>]+>/g, ""));
    for (const { paragraphs = [] } of guide.sections) for (const paragraph of paragraphs) expect(text).toContain(paragraph);

    const lists = all(markup, "ol").filter(({ attributes }) => attributes.role === "list");
    const stepped = guide.sections.filter(({ steps }) => steps);
    expect(lists).toHaveLength(stepped.length);
    lists.forEach(({ inner }, index) => {
      const steps = stepped[index].steps ?? [];
      expect(all(inner, "li").map(({ text: item }) => item)).toEqual(steps.map((step, position) => `0${position + 1}${step}`));
      expect(inner.match(/<span aria-hidden="true"[^>]*>0\d<\/span>/g)).toHaveLength(steps.length);
    });

    const samples = guide.sections.flatMap(({ sample }) => sample?.code ?? []);
    expect(all(markup, "pre").map(({ text: sample }) => sample)).toEqual(samples);
  });

  it("names each copy button after the section its sample belongs to", () => {
    const labels = all(markup, "button").map(({ attributes }) => attributes["aria-label"]);
    expect(labels).toEqual(guide.sections.filter(({ sample }) => sample).map(({ heading }) => `Copy the example from “${heading}”`));
  });

  it("captions every sample in a row of its own, so the copy button never takes room from the code", () => {
    const captions = [...markup.matchAll(/<span[^>]*>([^<]+)<\/span><button type="button" aria-label="Copy the example/g)];
    expect(captions.map(([, caption]) => decode(caption))).toEqual(guide.sections.flatMap(({ sample }) => sample?.label ?? []));
    // Beside the code, the button would come after it.
    expect(markup).not.toMatch(/<\/pre><button/);
  });

  it("answers the questions in native disclosure widgets, the first one open", () => {
    const widgets = [...markup.matchAll(/<details\b([^>]*)>([\s\S]*?)<\/details>/g)];
    expect(widgets.map(([, , inner]) => all(inner, "summary")[0].text)).toEqual(guide.questions.map(({ question }) => `${question}+`));
    expect(widgets.map(([, , inner]) => all(inner, "p")[0].text)).toEqual(guide.questions.map(({ answer }) => answer));
    expect(widgets.map(([, attributes]) => /\bopen\b/.test(attributes))).toEqual(guide.questions.map((_, index) => index === 0));
  });

  it("closes with a card for each other guide and links to the documentation and the playground", () => {
    const [more] = all(markup, "section").filter(({ attributes }) => attributes["aria-labelledby"] === "more-guides");
    expect(all(more.inner, "h2")[0].attributes.id).toBe("more-guides");
    const others = guides.filter((other) => other !== guide);
    expect(all(more.inner, "a").map(({ attributes }) => attributes.href)).toEqual([
      ...others.map(({ page }) => page.path),
      pages.docs.path,
      pages.playground.path,
    ]);
    expect(all(more.inner, "h3").map(({ text }) => text)).toEqual(others.map(({ heading }) => heading));
    for (const { audience } of others) expect(more.text).toContain(audience);
  });

  it("describes its place in the site to search engines", () => {
    const [script] = all(markup, "script").filter(({ attributes }) => attributes.type === "application/ld+json");
    expect(JSON.parse(script.inner)).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "LightBird", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: guide.heading, item: `${SITE_URL}${path}` },
      ],
    });
  });
});
