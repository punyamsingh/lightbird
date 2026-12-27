import Link from "next/link";
import { BrandLockup } from "@/components/brand-lockup";
import { footerLinks } from "@/lib/footer-links";
import { pages } from "@/lib/site";

/**
 * The quiet footer under every page. Its links are part of the server response, so every
 * page links to the documentation and to each guide without relying on scripts. The
 * repository is linked from the About section of the home page, not from here.
 */
export function SiteFooter() {
  return (
    <footer className="border-t border-hairline bg-veil">
      <div className="site-wrap flex flex-wrap items-center justify-between gap-x-8 gap-y-1 pb-12 pt-6 text-sm text-dim">
        <BrandLockup href={pages.home.path} />
        <nav aria-label="Footer" className="min-w-0">
          <ul className="flex flex-wrap gap-x-7">
            {footerLinks.map(({ label, href }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="inline-flex min-h-11 items-center text-foreground transition-colors duration-300 hover:text-link"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <p className="basis-full">Free and open source · MIT licensed</p>
      </div>
    </footer>
  );
}
