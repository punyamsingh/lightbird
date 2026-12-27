import type { ReactNode } from "react";

/**
 * The documentation sits on the veil rather than straight on the background scene. From the
 * `lg` breakpoint up the "On this page" navigation takes a column of its own beside the content.
 */
export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bg-veil">
      <div className="site-wrap grid grid-cols-[minmax(0,1fr)] pt-page-top lg:grid-cols-[13.75rem_minmax(0,1fr)] lg:gap-x-14">
        {children}
      </div>
    </div>
  );
}
