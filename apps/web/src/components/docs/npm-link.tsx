import { ArrowUpRightIcon } from "@/components/icons";
import { newTab, NewTabNote } from "@/components/new-tab";
import { NPM_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

/**
 * A link to the core package on npm, tall enough to press on a line of its own. It opens in
 * a new tab and says so: with an arrow for the eye, in words for a screen reader.
 */
export function NpmLink({ className }: { className?: string }) {
  return (
    <a
      href={NPM_URL}
      {...newTab}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 text-sm text-link transition-colors duration-300 hover:text-link-hover",
        className,
      )}
    >
      @lightbird/core on npm
      <ArrowUpRightIcon size={14} />
      <NewTabNote />
    </a>
  );
}
