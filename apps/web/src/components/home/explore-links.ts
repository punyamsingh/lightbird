import { guides } from "@/content/guides";
import { pages, type SearchPage } from "@/lib/site";

export type ExploreLink = { label: string; href: string; external?: true };
export type ExploreGroup = { title: string; links: readonly ExploreLink[] };

const guidePages = (section: SearchPage["section"]) =>
  guides.map(({ page }) => page).filter((page) => page.section === section);

/** The published packages, the engine first: the other two are built on it. */
const packageNames = ["@lightbird/core", "@lightbird/player-react", "@lightbird/player"];

/** The link columns of the About section. A new guide joins Watch or Build on its own. */
export const exploreGroups: readonly ExploreGroup[] = [
  {
    title: "Watch",
    links: [
      { label: "Online video player", href: pages.home.path },
      ...guidePages("watch").map(({ label, path }) => ({ label: `Online ${label}`, href: path })),
    ],
  },
  {
    title: "Build",
    links: [
      { label: pages.docs.label, href: pages.docs.path },
      { label: "Developer playground", href: pages.playground.path },
      ...guidePages("build").map(({ label, path }) => ({ label, href: path })),
    ],
  },
  {
    title: "Packages",
    links: packageNames.map((name) => ({
      label: name,
      href: `https://www.npmjs.com/package/${name}`,
      external: true,
    })),
  },
];
