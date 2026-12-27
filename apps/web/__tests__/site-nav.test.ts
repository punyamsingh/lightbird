import { guides } from "../src/content/guides";
import { ABOUT_SECTION_ID, activeNavItem, navItems } from "../src/lib/site-nav";

describe("island navigation items", () => {
  it("lists Home, Playground, Docs and About, with About pointing into the home page", () => {
    expect(navItems.map(({ label, href }) => [label, href])).toEqual([
      ["Home", "/"],
      ["Playground", "/playground"],
      ["Docs", "/docs"],
      ["About", `/#${ABOUT_SECTION_ID}`],
    ]);
  });

  it("keeps the repository out of the navigation", () => {
    expect(navItems.some(({ href }) => href.startsWith("http"))).toBe(false);
  });
});

describe("activeNavItem", () => {
  it.each([
    ["/", "home"],
    ["/playground", "playground"],
    ["/docs", "docs"],
  ])("marks %s as %s", (location, expected) => {
    expect(activeNavItem(location)).toBe(expected);
  });

  it.each(["/playground/", "/docs/", "/docs//"])("ignores the trailing slash in %s", (location) => {
    expect(activeNavItem(location)).toBe(location.startsWith("/docs") ? "docs" : "playground");
  });

  it.each(["/docs#install", "/docs?tab=react", "/docs/?tab=react#install", "/playground#snippet"])(
    "ignores the query and fragment in %s",
    (location) => {
      expect(activeNavItem(location)).toBe(location.startsWith("/docs") ? "docs" : "playground");
    },
  );

  it("keeps a section current for the pages beneath it", () => {
    expect(activeNavItem("/docs/hooks")).toBe("docs");
    expect(activeNavItem("/playground/embed/")).toBe("playground");
  });

  it("does not confuse a page that merely starts with a section name", () => {
    expect(activeNavItem("/docs-archive")).toBeNull();
    expect(activeNavItem("/playgrounds")).toBeNull();
  });

  it.each(guides.map(({ page }) => page.path))("marks nothing on the guide %s", (path) => {
    expect(activeNavItem(path)).toBeNull();
    expect(activeNavItem(`${path}/`)).toBeNull();
    expect(activeNavItem(path, true)).toBeNull();
  });

  it("marks nothing on an unknown page or before the location is known", () => {
    expect(activeNavItem("/not-a-lightbird-page")).toBeNull();
    expect(activeNavItem(null)).toBeNull();
  });

  it("marks About on the home page only while its section is on screen", () => {
    expect(activeNavItem("/", true)).toBe("about");
    expect(activeNavItem("", true)).toBe("about");
    expect(activeNavItem("/", false)).toBe("home");
  });

  it("lets the section on screen decide, not the fragment in the address", () => {
    expect(activeNavItem(`/#${ABOUT_SECTION_ID}`)).toBe("home");
    expect(activeNavItem(`/#${ABOUT_SECTION_ID}`, true)).toBe("about");
    expect(activeNavItem("/?utm_source=newsletter")).toBe("home");
  });

  it("never marks About away from the home page", () => {
    expect(activeNavItem("/docs", true)).toBe("docs");
    expect(activeNavItem("/playground", true)).toBe("playground");
  });
});
