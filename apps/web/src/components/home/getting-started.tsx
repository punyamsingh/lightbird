import Link from "next/link";
import { Eyebrow } from "@/components/eyebrow";
import { ArrowRightIcon } from "@/components/icons";
import { Reveal } from "@/components/reveal";
import { pages } from "@/lib/site";

const watchSteps = [
  "Choose Open video in the player above. No account is required.",
  "Use the playlist to queue more files.",
  "Use the subtitles menu to add captions.",
];

const buildLinks = [
  { href: `${pages.docs.path}#install`, label: "Follow the installation guide" },
  { href: pages.playground.path, label: "Test options in the playground" },
  { href: pages.component.path, label: "Use a Web Component in Vue, Svelte, Angular, or HTML" },
];

/** The first steps for the two kinds of visitor: someone with a video, and someone with an app. */
export function GettingStarted() {
  return (
    <section
      id="getting-started"
      aria-labelledby="getting-started-title"
      className="site-wrap -scroll-mt-island pt-[7.5rem]"
    >
      <Reveal>
        <h2 id="getting-started-title" className="section-title">
          Start watching or start building
        </h2>
      </Reveal>
      <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(min(22.5rem,100%),1fr))] gap-x-[4.5rem] gap-y-10">
        <Reveal>
          <Eyebrow as="h3" id="getting-started-watch">
            Watch
          </Eyebrow>
          {/* The lists carry no markers, and without the role Safari stops announcing them as lists. */}
          <ol role="list" aria-labelledby="getting-started-watch" className="mt-4">
            {watchSteps.map((step, index) => (
              <li key={step} className="flex gap-4 py-3 text-[1.0625rem] text-foreground">
                <span aria-hidden="true" className="font-mono text-xs leading-[1.625rem] text-link">
                  {String(index + 1).padStart(2, "0")}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="mt-3.5 text-sm text-dim">
            MKV support depends on the file&apos;s codecs and the device&apos;s resources.
          </p>
        </Reveal>
        <Reveal delay={120}>
          <Eyebrow as="h3" id="getting-started-build">
            Build
          </Eyebrow>
          <ul role="list" aria-labelledby="getting-started-build" className="mt-4 border-t border-hairline">
            {buildLinks.map(({ href, label }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="group flex min-h-[3.75rem] items-center justify-between gap-4 border-b border-hairline py-2 text-[1.0625rem] text-foreground transition-[padding,color] [transition-duration:400ms] ease-brand hover:pl-2 hover:text-white"
                >
                  {label}
                  <ArrowRightIcon
                    size={16}
                    className="text-link transition-transform [transition-duration:400ms] ease-brand group-hover:translate-x-1"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </section>
  );
}
