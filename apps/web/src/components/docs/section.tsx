import type { ReactNode } from "react";
import { Reveal } from "@/components/reveal";
import { cn } from "@/lib/utils";

type DocsSectionProps = {
  /** The anchor of the section. Its heading gets `<id>-heading`. */
  id: string;
  title: ReactNode;
  children: ReactNode;
};

/**
 * A top-level section of the documentation. The section element itself never moves, so a
 * link to its id lands exactly below the navigation; only what is inside it fades up.
 */
export function DocsSection({ id, title, children }: DocsSectionProps) {
  return (
    <section id={id} className="pb-[5.5rem]">
      <Reveal>
        <h2
          id={`${id}-heading`}
          className="text-balance text-[length:clamp(1.75rem,3vw,2.375rem)] font-semibold leading-[1.1] tracking-[-0.03em] text-white"
        >
          {title}
        </h2>
      </Reveal>
      {children}
    </section>
  );
}

type SubHeadingProps = { id?: string; className?: string; children: ReactNode };

/** The heading of a part inside a section, such as one group of the API reference. */
export function SubHeading({ id, className, children }: SubHeadingProps) {
  return (
    <h3 id={id} className={cn("text-lg font-bold leading-snug text-white", className)}>
      {children}
    </h3>
  );
}
