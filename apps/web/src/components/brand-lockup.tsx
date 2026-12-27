"use client";

import Link from "next/link";
import { useState } from "react";
import { LightBirdLogo, type DataAttributes } from "@/components/lightbird-logo";
import { pages } from "@/lib/site";
import { cn } from "@/lib/utils";

type Size = "sm" | "md";

// `flex-wrap` lets the word drop under the mark when very large text leaves no room beside it.
const variants: Record<Size, { mark: string; layout: string }> = {
  sm: { mark: "1.5rem", layout: "flex-wrap gap-2 text-[0.8125rem] tracking-[0.18em]" },
  md: { mark: "2.5rem", layout: "flex-wrap gap-3 text-xl tracking-[0.18em]" },
};

type BrandLockupProps = DataAttributes & {
  /** `sm` for breadcrumbs and the footer, `md` for a section such as About. */
  size?: Size;
  /** Makes the lockup a link, normally to the home page. */
  href?: string;
  className?: string;
};

/**
 * The LightBird mark with the LIGHTBIRD wordmark. `data-*` attributes land on the root element.
 *
 * As a link it opens most pages and closes all of them, and it leads to the page with the
 * player. That page is fetched once the visitor reaches for the link, with the pointer or the
 * keyboard, not for the link being in view.
 */
export function BrandLockup({ size = "sm", href, className, ...data }: BrandLockupProps) {
  const [reached, setReached] = useState(false);
  const { mark, layout } = variants[size];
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
      <span className="min-w-0 [overflow-wrap:anywhere]">LIGHTBIRD</span>
    </>
  );
  return href ? (
    <Link
      href={href}
      aria-label={href === pages.home.path ? "LightBird home" : undefined}
      className={cn("group min-h-11", classes)}
      // `false` keeps the page from being fetched; `null` hands the decision back to the router.
      prefetch={reached ? null : false}
      onPointerEnter={() => setReached(true)}
      onFocus={() => setReached(true)}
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
