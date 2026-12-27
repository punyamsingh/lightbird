import type { ReactNode } from "react";
import { Reveal } from "@/components/reveal";

type GuideSectionProps = {
  heading: string;
  /** An anchor for the heading, so the section can be linked to. The section is then named by its heading. */
  id?: string;
  /** Paragraphs, steps, code samples: they are stacked in a column of about 70 characters. */
  children: ReactNode;
};

/**
 * One part of a guide: its heading beside the content from 45em (720px at the usual text size),
 * above it on a narrower screen. Like the hero's, the breakpoint follows the reader's text size.
 */
export function GuideSection({ heading, id, children }: GuideSectionProps) {
  return (
    <Reveal
      as="section"
      aria-labelledby={id}
      className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-4 border-b border-hairline py-14 [@media(min-width:45em)]:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]"
    >
      {/* At twice the text size a word like "Troubleshooting" is wider than a phone: it breaks rather than widen the page. */}
      <h2 id={id} className="text-balance break-words text-[1.625rem] font-semibold leading-[1.2] tracking-[-0.025em] text-white">{heading}</h2>
      {/* A package name or an environment variable can be wider than a phone: let it break. */}
      <div className="flex min-w-0 flex-col gap-4 break-words text-[1.0625rem] text-subtle">{children}</div>
    </Reveal>
  );
}
