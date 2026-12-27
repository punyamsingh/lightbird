import Link from "next/link";
import { BrandLockup } from "@/components/brand-lockup";
import { Eyebrow } from "@/components/eyebrow";
import { ArrowRightIcon, GitHubIcon } from "@/components/icons";
import { newTab, NewTabNote } from "@/components/new-tab";
import { Reveal } from "@/components/reveal";
import { REPOSITORY_URL, SITE_SUMMARY } from "@/lib/site";
import { ABOUT_SECTION_ID } from "@/lib/site-nav";
import { cn } from "@/lib/utils";
import { exploreGroups } from "./explore-links";

const linkClasses =
  "inline-flex min-h-11 items-center text-foreground transition-[color,transform] duration-300 ease-brand hover:translate-x-1 hover:text-link";

/**
 * Who makes LightBird and where everything is. The island's About item points here, and this
 * is the one place on the site that links to the repository.
 */
export function About() {
  return (
    <section id={ABOUT_SECTION_ID} aria-labelledby="about-title" className="site-wrap -scroll-mt-island pt-[7.5rem]">
      <Reveal className="flex flex-wrap gap-x-[4.5rem] gap-y-12 rounded-3xl border border-hairline bg-surface-1/[0.94] p-[min(1.5rem,7.5vw)] min-[720px]:p-12">
        <div className="flex min-w-0 flex-[5_1_21.25rem] flex-col items-start gap-5">
          <BrandLockup size="md" />
          <h2 id="about-title" className="mt-2 text-[2rem] font-semibold leading-[1.1] tracking-[-0.03em] text-white [overflow-wrap:anywhere]">
            About LightBird
          </h2>
          <p className="max-w-[27.5rem] text-pretty text-subtle">
            {SITE_SUMMARY} MIT licensed. Built by Punyam Singh.
          </p>
          <a
            href={REPOSITORY_URL}
            {...newTab}
            // In a narrow card or with enlarged text the arrow moves to a row of its own, and the address keeps its width.
            className="group mt-2 flex max-w-full flex-wrap items-center gap-3.5 rounded-[0.875rem] border border-hairline-strong bg-black py-3 pl-3.5 pr-[1.125rem] text-foreground transition-[border-color,transform,box-shadow,color] [transition-duration:400ms] ease-brand hover:-translate-y-0.5 hover:border-link/60 hover:text-white hover:shadow-[0_14px_40px_hsl(var(--primary)/0.25)]"
          >
            <GitHubIcon size={24} />
            <span className="min-w-0 flex-[1_1_6.5rem] text-[0.8125rem]">
              <code className="block font-mono [overflow-wrap:anywhere]">{new URL(REPOSITORY_URL).pathname.slice(1)}</code>
              <span className="block text-dim">Source and issues on GitHub</span>
            </span>
            <ArrowRightIcon
              size={16}
              className="ml-2 text-link transition-transform [transition-duration:400ms] ease-brand group-hover:translate-x-1"
            />
            <NewTabNote />
          </a>
        </div>
        <nav
          aria-label="Explore LightBird"
          className="grid min-w-0 flex-[7_1_28.75rem] grid-cols-[repeat(auto-fit,minmax(min(12.5rem,100%),1fr))] gap-x-10 gap-y-8 text-[0.9375rem]"
        >
          {exploreGroups.map(({ title, links }) => {
            const headingId = `about-${title.toLowerCase()}`;
            return (
              <div key={title}>
                <Eyebrow as="h3" id={headingId} className="mb-2">
                  {title}
                </Eyebrow>
                <ul aria-labelledby={headingId} className="flex flex-col items-start gap-0.5">
                  {links.map(({ label, href, external }) => (
                    <li key={href}>
                      {external ? (
                        <a href={href} {...newTab} className={cn(linkClasses, "break-all font-mono text-[0.8125rem]")}>
                          {label}
                          <NewTabNote />
                        </a>
                      ) : (
                        <Link href={href} className={linkClasses}>
                          {label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
      </Reveal>
    </section>
  );
}
