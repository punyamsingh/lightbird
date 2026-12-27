import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const cellPadding = "p-3.5 sm:px-[1.125rem]";

type TableCardProps = {
  /** Names the scrolling area for assistive technology, e.g. "Package bundle sizes". */
  label: string;
  /** Classes for the table, such as a minimum width below which it scrolls instead of squeezing. */
  className?: string;
  /** The table's caption, head and body. */
  children: ReactNode;
};

/**
 * A reference table on a raised surface. A table wider than the column scrolls inside the
 * card, never the page, and the card takes keyboard focus so the arrow keys can scroll it.
 */
export function TableCard({ label, className, children }: TableCardProps) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto rounded-2xl border border-hairline bg-surface-1/[0.94] focus-visible:-outline-offset-2"
    >
      <table className={cn("w-full text-left text-sm/[1.5]", className)}>{children}</table>
    </div>
  );
}

type CellProps = { className?: string; children: ReactNode };

type HeaderProps = CellProps & {
  /**
   * Keeps the first column in view while a wide table scrolls sideways. A pinned header covers
   * the cells that pass under it, so it is opaque and repeats the row's tint itself.
   */
  pinned?: boolean;
};

/** A cell of the head row. */
export function ColumnHeader({ pinned = false, className, children }: HeaderProps) {
  return (
    <th
      scope="col"
      className={cn(
        cellPadding,
        "border-b border-hairline align-top font-mono text-xs/[1.5] font-normal uppercase tracking-[0.12em] text-dim",
        pinned
          ? "sticky left-0 bg-surface-1 bg-[linear-gradient(rgb(255_255_255/0.02),rgb(255_255_255/0.02))]"
          : "bg-white/[0.02]",
        className,
      )}
    >
      {children}
    </th>
  );
}

/** A body row: a `RowHeader` followed by its `Cell`s. */
export function TableRow({ children }: { children: ReactNode }) {
  return (
    <tr className="group border-b border-hairline transition-colors duration-300 last:border-b-0 hover:bg-brand/5">
      {children}
    </tr>
  );
}

/** The first cell of a body row, which names the row. */
export function RowHeader({ pinned = false, className, children }: HeaderProps) {
  return (
    <th
      scope="row"
      className={cn(
        cellPadding,
        "align-top font-semibold text-white",
        pinned &&
          "sticky left-0 bg-surface-1 group-hover:bg-[linear-gradient(hsl(var(--brand)/0.05),hsl(var(--brand)/0.05))]",
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Cell({ className, children }: CellProps) {
  return <td className={cn(cellPadding, "align-top text-subtle", className)}>{children}</td>;
}
