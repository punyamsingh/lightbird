import Link from "next/link";
import type { ComponentProps } from "react";
import { ArrowRightIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/** An in-site text link that ends in an arrow, which leans forward on hover. */
export function ArrowLink({ className, children, ...link }: ComponentProps<typeof Link>) {
  return (
    <Link
      className={cn(
        "group inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium text-link transition-colors hover:text-link-hover",
        className,
      )}
      {...link}
    >
      {children}
      <ArrowRightIcon size={14} className="transition-transform duration-300 ease-brand group-hover:translate-x-1" />
    </Link>
  );
}
