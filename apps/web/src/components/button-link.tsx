import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const variants = {
  primary: "btn-primary",
  ghost: "btn-ghost",
  quiet: "btn-quiet",
} as const;

export type ButtonStyle = {
  /**
   * `primary` for the main action, `ghost` for the action beside it, `quiet` for small
   * controls. A quiet `<button>` also shows `aria-pressed="true"` as selected.
   */
  variant?: keyof typeof variants;
  /** `md` is 48px tall, `sm` 44px. Both grow rather than clip when a long label wraps. */
  size?: "md" | "sm";
  className?: string;
};

/**
 * Class names for the site's buttons, for an `<a>` or a `<button>`:
 * `<button type="button" className={buttonClasses({ variant: "ghost" })}>`.
 */
export function buttonClasses({ variant = "primary", size = "md", className }: ButtonStyle = {}): string {
  return cn("btn", variants[variant], size === "sm" && "btn-sm", className);
}

type ButtonLinkProps = Omit<ComponentProps<typeof Link>, "className"> & ButtonStyle;

/** An in-site link that looks like a button. Takes every `next/link` prop. */
export function ButtonLink({ variant, size, className, ...link }: ButtonLinkProps) {
  return <Link className={buttonClasses({ variant, size, className })} {...link} />;
}
