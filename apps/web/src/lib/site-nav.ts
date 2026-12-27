import { pages } from "@/lib/site";

/** The home page section that the About item of the island points at. */
export const ABOUT_SECTION_ID = "about";

export type NavItemId = "home" | "playground" | "docs" | "about";
export type NavItem = { id: NavItemId; label: string; href: string };

/** The island navigation, in display order. */
export const navItems: readonly NavItem[] = [
  { id: "home", label: "Home", href: pages.home.path },
  { id: "playground", label: "Playground", href: pages.playground.path },
  { id: "docs", label: "Docs", href: pages.docs.path },
  { id: "about", label: "About", href: `${pages.home.path}#${ABOUT_SECTION_ID}` },
];

/** Strip the query, fragment and trailing slashes from a site-relative location. */
function toPath(location: string): string {
  const path = location.split(/[?#]/, 1)[0].replace(/\/+$/, "");
  return path === "" ? pages.home.path : path;
}

/**
 * The island item to highlight for a location, or null when none applies (guide pages).
 * Home and About share the home page: About wins only while its section is on screen,
 * so a fragment in the location never decides on its own.
 */
export function activeNavItem(location: string | null, aboutInView = false): NavItemId | null {
  if (location === null) return null;
  const path = toPath(location);
  if (path === pages.home.path) return aboutInView ? "about" : "home";
  const item = navItems.find(({ href }) => path === href || path.startsWith(`${href}/`));
  return item?.id ?? null;
}
