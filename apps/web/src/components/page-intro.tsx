import type { ReactNode } from "react";
import { BrandLockup } from "@/components/brand-lockup";
import { Eyebrow } from "@/components/eyebrow";
import { pages } from "@/lib/site";
import { cn } from "@/lib/utils";

type PageIntroProps = {
  /** The page's short name, shown after the lockup: LIGHTBIRD / PLAYGROUND. */
  label: string;
  /** A short line above the title, such as who a guide is for. */
  eyebrow?: ReactNode;
  /** The text of the page's only h1. */
  title: ReactNode;
  /** The introduction. It is set in one paragraph, so pass text and inline elements. */
  children?: ReactNode;
  /** Buttons under the introduction. */
  actions?: ReactNode;
  /** Content beside the text on a wide screen and below it on a narrow one. */
  aside?: ReactNode;
  className?: string;
};

/**
 * The opening of a page: a breadcrumb back to the home page, the page's single h1 and an
 * introduction. It adds no outer spacing: a page that starts with it clears the navigation
 * with `pt-page-top`.
 */
export function PageIntro({ label, eyebrow, title, children, actions, aside, className }: PageIntroProps) {
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-x-10 gap-y-6", className)}>
      <div className="min-w-0 max-w-[56rem]">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-x-3 font-mono text-xs uppercase tracking-[0.16em] text-dim">
            <li>
              <BrandLockup href={pages.home.path} />
            </li>
            <li aria-current="page" className="flex items-center gap-x-3">
              <span aria-hidden="true">/</span>
              {label}
            </li>
          </ol>
        </nav>
        {eyebrow && (
          <Eyebrow tone="link" className="mt-2">
            {eyebrow}
          </Eyebrow>
        )}
        <h1 className="mt-3 text-balance break-words text-[length:clamp(2.125rem,4.4vw,3.5rem)] font-semibold leading-[1.05] tracking-[-0.035em] text-white">
          {title}
        </h1>
        {children && <p className="mt-4 max-w-[40rem] text-pretty leading-[1.6] text-subtle">{children}</p>}
        {actions && <div className="mt-8 flex flex-wrap gap-3">{actions}</div>}
      </div>
      {aside}
    </header>
  );
}
