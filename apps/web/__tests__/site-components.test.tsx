import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrandLockup } from "../src/components/brand-lockup";
import { buttonClasses, ButtonLink } from "../src/components/button-link";
import { Card, CardLink } from "../src/components/card";
import { CodeBlock } from "../src/components/code-block";
import { CopyButton } from "../src/components/copy-button";
import { Eyebrow } from "../src/components/eyebrow";
import { LightBirdLogo } from "../src/components/lightbird-logo";
import { PageIntro } from "../src/components/page-intro";
import { Reveal } from "../src/components/reveal";
import { SiteFooter } from "../src/components/site-footer";
import { SiteNav } from "../src/components/site-nav";
import { all } from "../test-utils/markup";

let mockPathname = "/";
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname, useRouter: () => ({ prefetch: () => {} }) }));

// These tests read the markup the server sends: what a crawler, or a browser that has not
// run any script yet, receives. What the components do once their scripts are running is
// covered in site-components-browser.test.tsx.

const render = (element: ReactElement) => renderToStaticMarkup(element);
const rootTag = (markup: string) => markup.match(/^<([a-z0-9]+)/)?.[1];

describe("SiteFooter", () => {
  const markup = render(<SiteFooter />);
  const links = all(markup, "a");
  const hrefs = links.map(({ attributes }) => attributes.href);

  it.each(["/docs", "/mkv-player", "/hls-player", "/react-video-player", "/web-component-video-player"])(
    "links to %s in the server markup",
    (href) => {
      expect(hrefs.filter((candidate) => candidate === href)).toHaveLength(1);
    },
  );

  it("links back to the home page, the playground and the About section", () => {
    expect(hrefs).toEqual(expect.arrayContaining(["/", "/playground", "/#about"]));
  });

  it("keeps every link inside the site and in the same tab", () => {
    for (const { attributes } of links) {
      expect(attributes.href).toMatch(/^\/(?!\/)/);
      expect(attributes.target).toBeUndefined();
    }
  });

  it("holds one named navigation: a single list with a link in every item", () => {
    const navs = all(markup, "nav");
    expect(navs.map(({ attributes }) => attributes["aria-label"])).toEqual(["Footer"]);
    expect(all(markup, "ul")).toHaveLength(1);
    // The brand lockup is the one link outside the list.
    expect(all(markup, "li")).toHaveLength(links.length - 1);
    expect(all(markup, "h2")).toHaveLength(0);
  });

  it("leads home from the brand lockup", () => {
    expect(links[0].attributes).toMatchObject({ href: "/", "aria-label": "LightBird home" });
  });

  it("states that the project is free and MIT licensed, and no version number", () => {
    const text = markup.replace(/<[^>]+>/g, " ");
    expect(text).toContain("Free and open source · MIT licensed");
    expect(text).not.toMatch(/\bv?\d+\.\d+/);
  });

  it("adds no h1 of its own to the page", () => {
    expect(all(markup, "h1")).toHaveLength(0);
  });
});

describe("SiteNav", () => {
  const renderAt = (pathname: string) => {
    mockPathname = pathname;
    return render(<SiteNav />);
  };
  const current = (markup: string) =>
    all(markup, "a")
      .filter(({ attributes }) => "aria-current" in attributes)
      .map(({ text, attributes }) => [text, attributes["aria-current"]]);

  it("is the main navigation, with the four destinations in order", () => {
    const markup = renderAt("/");
    expect(all(markup, "nav").map(({ attributes }) => attributes["aria-label"])).toEqual(["Main navigation"]);
    expect(all(markup, "a").map(({ text, attributes }) => [text, attributes.href])).toEqual([
      ["Home", "/"],
      ["Playground", "/playground"],
      ["Docs", "/docs"],
      ["About", "/#about"],
    ]);
  });

  it.each([
    ["/", "Home"],
    ["/playground", "Playground"],
    ["/docs", "Docs"],
  ])("marks the current page on %s", (pathname, label) => {
    expect(current(renderAt(pathname))).toEqual([[label, "page"]]);
  });

  it("marks no item on a guide page", () => {
    expect(current(renderAt("/mkv-player"))).toEqual([]);
  });

  it("starts in its resting state, with the highlight hidden from assistive technology", () => {
    const markup = renderAt("/docs");
    expect(all(markup, "nav")[0].attributes).not.toHaveProperty("data-scrolled");
    expect(all(markup, "span")[0].attributes).toMatchObject({ "aria-hidden": "true", class: "island-pill" });
  });
});

describe("PageIntro", () => {
  const markup = render(
    <PageIntro label="Playground" title="Build your player">
      Change an option and copy the snippet.
    </PageIntro>,
  );

  it("renders the title as the only h1", () => {
    expect(all(markup, "h1").map(({ text }) => text)).toEqual(["Build your player"]);
  });

  it("leads with a breadcrumb from the home page to the current page", () => {
    expect(all(markup, "nav").map(({ attributes }) => attributes["aria-label"])).toEqual(["Breadcrumb"]);
    expect(all(markup, "a").map(({ attributes }) => [attributes.href, attributes["aria-label"]])).toEqual([
      ["/", "LightBird home"],
    ]);
    const [, page] = all(markup, "li");
    expect(page.attributes["aria-current"]).toBe("page");
    expect(page.text).toBe("/Playground");
  });

  it("sets the introduction in a paragraph and leaves out the slots it was not given", () => {
    expect(all(markup, "p").map(({ text }) => text)).toEqual(["Change an option and copy the snippet."]);
    expect(all(render(<PageIntro label="Docs" title="Documentation" />), "p")).toEqual([]);
  });

  it("renders the eyebrow, actions and aside when given", () => {
    const full = render(
      <PageIntro
        label="MKV player"
        eyebrow="For video-player users"
        title="Play MKV files"
        actions={<ButtonLink href="/">Open the player</ButtonLink>}
        aside={<aside>Supported codecs</aside>}
      >
        Open a local file.
      </PageIntro>,
    );
    expect(all(full, "p").map(({ text }) => text)).toEqual(["For video-player users", "Open a local file."]);
    expect(all(full, "a").map(({ text }) => text)).toContain("Open the player");
    expect(all(full, "aside").map(({ text }) => text)).toEqual(["Supported codecs"]);
    expect(all(full, "h1")).toHaveLength(1);
  });
});

describe("the size of a PageIntro's title", () => {
  const intro = (size?: "large" | "display") =>
    render(
      <PageIntro label="Guide" title="Play MKV files" size={size}>
        Open a local file.
      </PageIntro>,
    );
  const classesOf = (markup: string, tag: string) => all(markup, tag)[0].attributes.class.split(" ");
  const fontSizes = (classes: string[]) => classes.filter((name) => /^text-\[/.test(name));

  it("is the page title recipe's own unless a size is asked for", () => {
    expect(classesOf(intro(), "h1")).toContain("page-title");
    expect(fontSizes(classesOf(intro(), "h1"))).toEqual([]);
    expect(fontSizes(classesOf(intro(), "p"))).toEqual([]);
  });

  it("goes a step up for a large title, and leaves the introduction as it is", () => {
    expect(fontSizes(classesOf(intro("large"), "h1"))).toEqual(["text-[length:clamp(2.375rem,5vw,3.75rem)]"]);
    expect(classesOf(intro("large"), "p")).toEqual(classesOf(intro(), "p"));
  });

  it("sets a display title larger again on a shorter line, with the introduction a size up", () => {
    const title = classesOf(intro("display"), "h1");
    expect(fontSizes(title)).toEqual(["text-[length:clamp(2.375rem,5vw,3.875rem)]"]);
    expect(title).toContain("max-w-[38.75rem]");

    const introduction = classesOf(intro("display"), "p");
    expect(fontSizes(introduction)).toEqual(["text-[1.125rem]"]);
    // One distance from the title, not two for the stylesheet to choose between.
    expect(introduction.filter((name) => name.startsWith("mt-"))).toEqual(["mt-[1.375rem]"]);
  });

  it.each([undefined, "large", "display"] as const)("styles its own heading at size %s: no class reaches in from outside", (size) => {
    expect(intro(size)).not.toContain("[&amp;");
  });
});

describe("CodeBlock", () => {
  it("keeps the code region named, grouped and reachable by keyboard", () => {
    const [pre] = all(render(<CodeBlock>npm install @lightbird/core</CodeBlock>), "pre");
    expect(pre.attributes).toMatchObject({ role: "group", "aria-label": "Code example", tabindex: "0" });
    expect(pre.text).toBe("npm install @lightbird/core");
  });

  it("names the copy button when asked to", () => {
    const [button] = all(render(<CodeBlock copyLabel="Copy install command">npm install @lightbird/core</CodeBlock>), "button");
    expect(button.attributes["aria-label"]).toBe("Copy install command");
    expect(button.text).toBe("Copy");
  });

  it("keeps a one-line sample and its copy button on one row", () => {
    const markup = render(<CodeBlock>npm install @lightbird/core</CodeBlock>);
    expect(markup.indexOf("<pre")).toBeLessThan(markup.indexOf("<button"));
  });

  it("gives a labelled sample a header row with its caption and the copy button", () => {
    const markup = render(<CodeBlock label="app/page.tsx">{"<LightBirdPlayer />"}</CodeBlock>);
    expect(markup.indexOf("<button")).toBeLessThan(markup.indexOf("<pre"));
    expect(all(markup, "span")[0].text).toBe("app/page.tsx");
  });

  it("gives a longer sample the header row too, so the button never narrows the code", () => {
    const markup = render(<CodeBlock>{"const a = 1;\nconst b = 2;"}</CodeBlock>);
    expect(markup.indexOf("<button")).toBeLessThan(markup.indexOf("<pre"));
  });

  it("is a frame of its own unless it sits flush inside a card that has one", () => {
    const frame = (markup: string) => (markup.match(/^<div class="([^"]*)"/)?.[1] ?? "").split(" ");
    const framing = (classes: string[]) => classes.filter((name) => /^(border|rounded)\b/.test(name));
    const sample = "const a = 1;\nconst b = 2;";

    expect(framing(frame(render(<CodeBlock>{sample}</CodeBlock>)))).toEqual(["rounded-2xl", "border", "border-hairline"]);
    const flush = render(<CodeBlock flush>{sample}</CodeBlock>);
    expect(framing(frame(flush))).toEqual([]);
    // Nothing is taken back with an important modifier: the classes are simply not there.
    expect(flush).not.toMatch(/class="[^"]*!/);
    // The surface and the clipping that keeps both focus rings inside stay.
    expect(frame(flush)).toEqual(expect.arrayContaining(["overflow-hidden", "bg-black"]));
  });

  it("renders every character of the sample, tinted or not", () => {
    const sample = 'import { LightBirdPlayer } from "@lightbird/player-react";\n\n// Mount it\nexport default LightBirdPlayer;';
    const [pre] = all(render(<CodeBlock>{sample}</CodeBlock>), "pre");
    expect(pre.text).toBe(sample);
  });
});

describe("CopyButton", () => {
  const markup = render(<CopyButton text="npm install @lightbird/core" />);

  it("is a plain button captioned Copy unless a label is given", () => {
    const [button] = all(markup, "button");
    expect(button.attributes.type).toBe("button");
    expect(button.attributes).not.toHaveProperty("aria-label");
    expect(button.text).toBe("Copy");
  });

  it("reserves a silent status region for the outcome", () => {
    expect(all(markup, "span")).toEqual([{ attributes: { role: "status", class: "sr-only" }, inner: "", text: "" }]);
  });
});

describe("buttons", () => {
  it("defaults to the primary, full-height recipe", () => {
    expect(buttonClasses()).toBe("btn btn-primary");
  });

  it("combines a variant, the small size and extra classes", () => {
    expect(buttonClasses({ variant: "ghost" })).toBe("btn btn-ghost");
    expect(buttonClasses({ variant: "quiet", size: "sm", className: "w-full" })).toBe("btn btn-quiet btn-sm w-full");
  });

  it("renders ButtonLink as a link with the recipe", () => {
    const [link] = all(render(<ButtonLink href="/docs" variant="ghost">Read the docs</ButtonLink>), "a");
    expect(link.attributes).toMatchObject({ href: "/docs", class: "btn btn-ghost" });
    expect(link.text).toBe("Read the docs");
  });
});

describe("BrandLockup and LightBirdLogo", () => {
  it("is plain text beside a decorative mark by default", () => {
    const markup = render(<BrandLockup />);
    expect(rootTag(markup)).toBe("span");
    expect(markup).toContain("LIGHTBIRD");
    expect(markup).toMatch(/<img[^>]*alt=""/);
  });

  it("becomes a named link to the home page", () => {
    const [link] = all(render(<BrandLockup href="/" />), "a");
    expect(link.attributes).toMatchObject({ href: "/", "aria-label": "LightBird home" });
  });

  it("passes data attributes and classes to its root", () => {
    const markup = render(<BrandLockup size="md" className="mx-auto" data-scene-keeper />);
    expect(markup).toMatch(/^<span[^>]*data-scene-keeper="true"/);
    expect(markup).toMatch(/^<span[^>]*class="[^"]*\bmx-auto\b/);
  });

  it("sizes the mark and passes classes and data attributes to the image", () => {
    const markup = render(<LightBirdLogo size={80} className="opacity-80" data-scene-keeper="logo" />);
    expect(markup).toMatch(/class="shrink-0 opacity-80"/);
    expect(markup).toMatch(/data-scene-keeper="logo"/);
    expect(markup).toMatch(/width:80px;height:80px/);
    expect(render(<LightBirdLogo size="2.5rem" />)).toMatch(/width:2\.5rem;height:2\.5rem/);
  });
});

describe("Reveal", () => {
  it("is fully visible in the server markup, so the page reads without scripts", () => {
    const markup = render(<Reveal className="mt-8">Features</Reveal>);
    expect(markup).toBe('<div class="mt-8">Features</div>');
  });

  it("renders the element it is asked to be", () => {
    expect(rootTag(render(<Reveal as="section">Features</Reveal>))).toBe("section");
  });
});

describe("Card and Eyebrow", () => {
  it("renders a card as the requested element with the shared surface", () => {
    expect(render(<Card as="article" className="p-6">Body</Card>)).toBe('<article class="surface-card p-6">Body</article>');
  });

  it("renders a card that is a single link", () => {
    const [link] = all(render(<CardLink href="/hls-player">HLS player</CardLink>), "a");
    expect(link.attributes).toMatchObject({ href: "/hls-player", class: "surface-card block" });
  });

  it("renders the eyebrow as a paragraph, or as a heading that can label a group", () => {
    expect(rootTag(render(<Eyebrow>Watch</Eyebrow>))).toBe("p");
    const markup = render(<Eyebrow as="h2" id="footer-watch" tone="link">Watch</Eyebrow>);
    expect(markup).toMatch(/^<h2 id="footer-watch" class="[^"]*\btext-link\b/);
  });
});
