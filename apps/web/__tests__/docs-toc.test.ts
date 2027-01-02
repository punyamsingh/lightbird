import { currentSection, scrollTopToShow, toc, tocIds } from "../src/components/docs/toc";

describe("documentation sections", () => {
  it("lists the sections in page order, with the API reference's parts inside it", () => {
    expect(toc.map(({ id, label }) => [id, label])).toEqual([
      ["overview", "Overview"],
      ["features", "Features"],
      ["install", "Installation"],
      ["all-features", "All Features"],
      ["api", "API Reference"],
      ["web-component", "Web Component"],
      ["private-media", "Private Media"],
      ["bundle-size", "Bundle Size"],
      ["browser-support", "Browser Support"],
    ]);
    expect(toc.find(({ id }) => id === "api")?.children?.map(({ id, label }) => [id, label])).toEqual([
      ["api-core", "Core"],
      ["api-source", "Source Discovery"],
      ["api-search", "Subtitle Search"],
      ["api-captions", "Caption Settings"],
      ["api-loading", "Load State"],
      ["api-fullscreen", "Fullscreen"],
      ["api-diagnostics", "Diagnostics"],
      ["api-hooks", "React Hooks"],
      ["api-ui", "UI Components"],
    ]);
  });

  it("flattens them with each part right after the section that holds it", () => {
    expect(tocIds).toEqual([
      "overview",
      "features",
      "install",
      "all-features",
      "api",
      "api-core",
      "api-source",
      "api-search",
      "api-captions",
      "api-loading",
      "api-fullscreen",
      "api-diagnostics",
      "api-hooks",
      "api-ui",
      "web-component",
      "private-media",
      "bundle-size",
      "browser-support",
    ]);
  });

  it("names every section once", () => {
    expect(new Set(tocIds).size).toBe(tocIds.length);
  });

  it("only nests one level deep", () => {
    const parts = toc.flatMap(({ children = [] }) => children);
    expect(parts.every((part) => part.children === undefined)).toBe(true);
  });
});

describe("currentSection", () => {
  // The line is where an anchor scrolls its target to, just below the site navigation.
  const line = 100;
  const at = (tops: Record<string, number>) => Object.entries(tops).map(([id, top]) => ({ id, top }));

  it("is the first section until one reaches the line", () => {
    expect(currentSection(at({ overview: 112, features: 600, install: 1400 }), line)).toBe("overview");
  });

  it("is the section a link has just scrolled to the line", () => {
    expect(currentSection(at({ overview: -900, features: -400, install: 100, api: 900 }), line)).toBe("install");
  });

  it("stays with a section until the next one arrives", () => {
    expect(currentSection(at({ overview: -900, features: -400, install: 101 }), line)).toBe("features");
    expect(currentSection(at({ overview: -2000, features: -1500, install: -1000 }), line)).toBe("install");
  });

  it("prefers a part over the section that holds it once the part reaches the line", () => {
    const sections = { all: -800, api: 20, "api-core": 96, "api-search": 3000 };
    expect(currentSection(at(sections), line)).toBe("api-core");
    expect(currentSection(at({ ...sections, api: 96, "api-core": 170 }), line)).toBe("api");
  });

  it("is the last section at the end of the page", () => {
    expect(currentSection(at({ overview: -9000, "bundle-size": -1200, "browser-support": -300 }), line)).toBe(
      "browser-support",
    );
  });

  it("has no answer when the page has no sections", () => {
    expect(currentSection([], line)).toBeUndefined();
  });
});

describe("scrollTopToShow", () => {
  // A list 360px tall, scrolled 100px down: it shows what lies between 100 and 460.
  const list = { scrollTop: 100, height: 360 };

  it("leaves the list where it is while the item shows", () => {
    expect(scrollTopToShow(list, { top: 200, bottom: 244 }, 44)).toBe(100);
    expect(scrollTopToShow(list, { top: 100, bottom: 144 }, 44)).toBe(100);
    expect(scrollTopToShow(list, { top: 416, bottom: 460 }, 44)).toBe(100);
  });

  it("scrolls down just far enough for an item below, with the margin under it", () => {
    expect(scrollTopToShow(list, { top: 536, bottom: 580 }, 44)).toBe(580 + 44 - 360);
  });

  it("scrolls up just far enough for an item above, with the margin over it", () => {
    expect(scrollTopToShow(list, { top: 50, bottom: 94 }, 44)).toBe(6);
  });

  it("never asks for less than the top of the list", () => {
    expect(scrollTopToShow(list, { top: 30, bottom: 74 }, 44)).toBe(0);
  });

  it("treats an item cut off at either edge as out of view", () => {
    expect(scrollTopToShow(list, { top: 440, bottom: 484 }, 44)).toBe(484 + 44 - 360);
    expect(scrollTopToShow(list, { top: 80, bottom: 124 }, 44)).toBe(36);
  });

  it("brings the item to the edge when no margin is asked for", () => {
    expect(scrollTopToShow(list, { top: 536, bottom: 580 })).toBe(220);
    expect(scrollTopToShow(list, { top: 50, bottom: 94 })).toBe(50);
  });
});
