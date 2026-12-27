import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type EyebrowProps = {
  /** Use a heading when the label names the group of content that follows it. */
  as?: "p" | "span" | "h2" | "h3";
  /** `dim` for a quiet label, `link` when it should stand out beside a title. */
  tone?: "dim" | "link";
  id?: string;
  className?: string;
  children: ReactNode;
};

/** A small uppercase label in the mono face, set above a title or a group of links. */
export function Eyebrow({ as: Tag = "p", tone = "dim", id, className, children }: EyebrowProps) {
  return (
    <Tag
      id={id}
      className={cn("font-mono text-xs uppercase tracking-[0.14em]", tone === "link" ? "text-link" : "text-dim", className)}
    >
      {children}
    </Tag>
  );
}
