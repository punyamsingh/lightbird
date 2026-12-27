import { guides } from "../src/content/guides";
import { footerLinks } from "../src/lib/footer-links";
import { ABOUT_SECTION_ID } from "../src/lib/site-nav";

describe("footer links", () => {
  const hrefs = footerLinks.map(({ href }) => href);

  it("lists every page in reading order: home, the guides, the documentation, the playground, About", () => {
    expect(footerLinks).toEqual([
      { label: "Home", href: "/" },
      { label: "MKV player", href: "/mkv-player" },
      { label: "HLS player", href: "/hls-player" },
      { label: "React video player", href: "/react-video-player" },
      { label: "Web Component video player", href: "/web-component-video-player" },
      { label: "Documentation", href: "/docs" },
      { label: "Playground", href: "/playground" },
      { label: "About", href: "/#about" },
    ]);
  });

  it("links to the documentation and every guide exactly once", () => {
    for (const path of ["/docs", ...guides.map(({ page }) => page.path)]) {
      expect(hrefs.filter((href) => href === path)).toHaveLength(1);
    }
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("points About at the section of the home page that carries that id", () => {
    expect(hrefs).toContain(`/#${ABOUT_SECTION_ID}`);
  });

  it("stays inside the site: the repository and npm are linked from the About section instead", () => {
    expect(hrefs.every((href) => href.startsWith("/") && !href.startsWith("//"))).toBe(true);
  });
});
