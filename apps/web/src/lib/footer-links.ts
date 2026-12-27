import { guides } from "@/content/guides";
import { pages, type SearchPage } from "@/lib/site";
import { ABOUT_SECTION_ID } from "@/lib/site-nav";

export type FooterLink = { label: string; href: string };

const pageLink = ({ label, path }: SearchPage): FooterLink => ({ label, href: path });

/**
 * The footer's one row of links: every page of the site, in reading order. A new guide joins
 * on its own. Kept apart from the navigation helpers so the guide texts stay out of the
 * script the browser downloads.
 */
export const footerLinks: readonly FooterLink[] = [
  pageLink(pages.home),
  ...guides.map(({ page }) => pageLink(page)),
  pageLink(pages.docs),
  pageLink(pages.playground),
  { label: "About", href: `${pages.home.path}#${ABOUT_SECTION_ID}` },
];
