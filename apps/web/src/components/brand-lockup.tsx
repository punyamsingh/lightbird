import Link from "next/link";
import { LightBirdLogo, type DataAttributes } from "@/components/lightbird-logo";
import { pages } from "@/lib/site";
import { cn } from "@/lib/utils";

type Size = "sm" | "md" | "hero";

// `flex-wrap` lets the word drop under the mark when very large text leaves no room beside it.
const variants: Record<Size, { mark: string; layout: string; wordmark?: string }> = {
  sm: { mark: "1.5rem", layout: "flex-wrap gap-2 text-[0.8125rem] tracking-[0.18em]" },
  md: { mark: "2.5rem", layout: "flex-wrap gap-3 text-xl tracking-[0.18em]" },
  // The padding balances the tracking after the last letter, so the word sits centred under the mark.
  hero: { mark: "6.75rem", layout: "flex-col gap-8 text-[0.9375rem] tracking-[0.34em]", wordmark: "pl-[0.34em]" },
};

type BrandLockupProps = DataAttributes & {
  /**
   * `sm` for breadcrumbs and the footer, `md` for a section such as About,
   * `hero` for the mark stacked above the wordmark.
   */
  size?: Size;
  /** Makes the lockup a link, normally to the home page. */
  href?: string;
  className?: string;
};

/**
 * The LightBird mark with the LIGHTBIRD wordmark. `data-*` attributes land on the root element,
 * so a hero lockup can carry `data-scene-keeper`.
 */
export function BrandLockup({ size = "sm", href, className, ...data }: BrandLockupProps) {
  const { mark, layout, wordmark } = variants[size];
  const classes = cn(
    "inline-flex max-w-full items-center font-wordmark font-black leading-none text-brand",
    layout,
    className,
  );
  const content = (
    <>
      <LightBirdLogo
        size={mark}
        className={href && "transition-transform duration-500 ease-brand group-hover:-translate-y-0.5 group-hover:-rotate-6"}
      />
      {/* As a last resort the word may break rather than push the page sideways. */}
      <span className={cn("min-w-0 [overflow-wrap:anywhere]", wordmark)}>LIGHTBIRD</span>
    </>
  );
  return href ? (
    <Link
      href={href}
      aria-label={href === pages.home.path ? "LightBird home" : undefined}
      className={cn("group min-h-11", classes)}
      {...data}
    >
      {content}
    </Link>
  ) : (
    <span className={classes} {...data}>
      {content}
    </span>
  );
}
