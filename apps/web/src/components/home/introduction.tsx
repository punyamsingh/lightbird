import { Reveal } from "@/components/reveal";
import { pages } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { INTRODUCTION_ID } from "./stage-hero";

/** What LightBird is, under the stage. It carries the page's only h1. */
export function Introduction() {
  return (
    // The section brings its own space above, so it starts at the very top when scrolled to.
    <section id={INTRODUCTION_ID} aria-labelledby="home-title" className="site-wrap -scroll-mt-island pt-[7.5rem]">
      <Reveal
        as="p"
        className="inline-flex min-h-8 items-center gap-2.5 rounded-full border border-hairline-strong bg-white/[0.04] px-3.5 py-1 text-[0.8125rem] text-subtle"
      >
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-brand shadow-[0_0_10px_hsl(var(--brand))]" />
        Free and open source · MIT licensed
      </Reveal>
      <Reveal delay={80}>
        <h1
          id="home-title"
          className="mt-6 max-w-[56.25rem] text-balance break-words text-[length:clamp(2.125rem,4.4vw,3.5rem)] font-semibold leading-[1.05] tracking-[-0.035em] text-white"
        >
          An online video player for your browser. <span className="text-[#8FA3B5]">A video toolkit for your app.</span>
        </h1>
      </Reveal>
      <Reveal as="p" delay={160} className="mt-[1.375rem] max-w-[40rem] text-pretty text-lg leading-[1.6] text-subtle">
        LightBird plays local videos in your browser and provides reusable JavaScript, React, and Web Component
        packages. Open a file above, or explore the documentation to add video playback to your own project.
      </Reveal>
      <Reveal as="p" delay={240} className="mt-5 flex flex-wrap gap-x-7 gap-y-1">
        <ArrowLink href={pages.docs.path}>Read the documentation</ArrowLink>
        <ArrowLink href={pages.playground.path}>Open the playground</ArrowLink>
      </Reveal>
    </section>
  );
}
