import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

type CardProps = {
  as?: "div" | "article" | "section" | "aside" | "li";
  className?: string;
  children: ReactNode;
};

/**
 * The raised surface shared by feature cards and panels: a hairline border, rounded corners and,
 * on hover, a highlight that follows the pointer. It sets no padding or layout of its own;
 * the usual card body is `flex flex-col gap-3 p-6`.
 */
export function Card({ as: Tag = "div", className, children }: CardProps) {
  return <Tag className={cn("surface-card", className)}>{children}</Tag>;
}

/** A card that is one link, for example to another guide. Takes every `next/link` prop. */
export function CardLink({ className, ...link }: ComponentProps<typeof Link>) {
  return <Link className={cn("surface-card block", className)} {...link} />;
}
