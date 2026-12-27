import Link from "next/link";
import { CardLink } from "@/components/card";
import { Eyebrow } from "@/components/eyebrow";
import { Reveal } from "@/components/reveal";
import { otherGuides, type Guide } from "@/content/guides";
import { pages } from "@/lib/site";

// Underlined, because colour alone would not set a link apart from the sentence around it.
const linkClasses = "text-link underline underline-offset-4 transition-colors hover:text-link-hover";

/** The close of a guide: a card for every other guide, then the way on to the documentation and the playground. */
export function MoreGuides({ current }: { current: Guide }) {
  return (
    <section aria-labelledby="more-guides" className="site-wrap pt-[4.5rem]">
      <Eyebrow as="h2" id="more-guides">
        More guides
      </Eyebrow>
      <ul className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(17.5rem,100%),1fr))] gap-4">
        {otherGuides(current).map(({ page, heading, audience }) => (
          <Reveal as="li" key={page.path}>
            <CardLink href={page.path} className="flex h-full flex-col gap-3 p-6">
              <h3 className="text-balance text-[1.0625rem] font-semibold leading-tight tracking-[-0.02em] text-white">{heading}</h3>
              <span className="text-[0.8125rem] text-dim">{audience}</span>
            </CardLink>
          </Reveal>
        ))}
      </ul>
      <p className="mt-3.5 text-sm leading-relaxed text-dim">
        For setup details, APIs, and browser requirements, read the{" "}
        <Link href={pages.docs.path} className={linkClasses}>
          LightBird documentation
        </Link>
        . To change the player&apos;s options and copy a snippet, open the{" "}
        <Link href={pages.playground.path} className={linkClasses}>
          playground
        </Link>
        .
      </p>
    </section>
  );
}
