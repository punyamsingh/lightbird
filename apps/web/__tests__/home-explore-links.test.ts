import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { exploreGroups } from "../src/components/home/explore-links";
import { guides } from "../src/content/guides";

describe("explore links of the About section", () => {
  const group = (title: string) => exploreGroups.find((candidate) => candidate.title === title)?.links ?? [];

  it("has the columns Watch, Build and Packages, in that order", () => {
    expect(exploreGroups.map(({ title }) => title)).toEqual(["Watch", "Build", "Packages"]);
  });

  it("lists the player and the viewer guides under Watch", () => {
    expect(group("Watch")).toEqual([
      { label: "Online video player", href: "/" },
      { label: "Online MKV player", href: "/mkv-player" },
      { label: "Online HLS player", href: "/hls-player" },
    ]);
  });

  it("lists the documentation, the playground and the developer guides under Build", () => {
    expect(group("Build")).toEqual([
      { label: "Documentation", href: "/docs" },
      { label: "Developer playground", href: "/playground" },
      { label: "React video player", href: "/react-video-player" },
      { label: "Web Component video player", href: "/web-component-video-player" },
    ]);
  });

  it("links to every guide exactly once", () => {
    const hrefs = exploreGroups.flatMap(({ links }) => links).map(({ href }) => href);
    for (const { page } of guides) expect(hrefs.filter((href) => href === page.path)).toHaveLength(1);
  });

  it("links every published package to its npm page, the engine first", () => {
    const packages = join(__dirname, "../../../packages");
    const published = readdirSync(packages).map(
      (directory) => (JSON.parse(readFileSync(join(packages, directory, "package.json"), "utf8")) as { name: string }).name,
    );
    expect(group("Packages").map(({ label }) => label)).toEqual([
      "@lightbird/core",
      "@lightbird/player-react",
      "@lightbird/player",
    ]);
    expect(group("Packages").map(({ label }) => label).sort()).toEqual([...published].sort());
    for (const { label, href, external } of group("Packages")) {
      expect(href).toBe(`https://www.npmjs.com/package/${label}`);
      expect(external).toBe(true);
    }
  });

  it("marks only the npm links as external", () => {
    for (const title of ["Watch", "Build"]) {
      for (const { href, external } of group(title)) {
        expect(href.startsWith("/")).toBe(true);
        expect(external).toBeUndefined();
      }
    }
  });
});
