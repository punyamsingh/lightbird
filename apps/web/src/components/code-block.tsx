import { CopyButton } from "@/components/copy-button";
import { highlightCode, type CodeTokenKind } from "@/lib/highlight-code";
import { cn } from "@/lib/utils";

const tints: Record<CodeTokenKind, string> = {
  comment: "text-[#6F7B88]",
  string: "text-[#A8E0C0]",
  keyword: "text-link",
  tag: "text-white",
};

/** A sample with the site's light syntax tint. Goes inside a `<code>` element. */
export function HighlightedCode({ children }: { children: string }) {
  return (
    <>
      {highlightCode(children).map(({ text, kind }, index) =>
        kind ? (
          <span key={index} className={tints[kind]}>
            {text}
          </span>
        ) : (
          text
        ),
      )}
    </>
  );
}

type CodeBlockProps = {
  /** The sample. It is also what the copy button copies. */
  children: string;
  /** Caption for the header row, such as a file name. */
  label?: string;
  /** Accessible name for the copy button, e.g. "Copy install command". */
  copyLabel?: string;
  className?: string;
};

/**
 * A code sample on the black stage surface, lightly tinted, with a copy button. A one-line
 * sample without a label keeps the button beside it; anything else gets a header row.
 */
export function CodeBlock({ children, label, copyLabel, className }: CodeBlockProps) {
  const compact = !label && !children.includes("\n");
  // The frame clips its content, so both focus rings are drawn inside it.
  const copy = <CopyButton text={children} label={copyLabel} className="m-1 ml-auto shrink-0 focus-visible:outline-offset-0" />;
  return (
    <div className={cn("overflow-hidden rounded-2xl border border-hairline bg-black", compact && "flex items-start", className)}>
      {!compact && (
        // With much enlarged text the button moves to a line of its own instead of being clipped.
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-hairline">
          <span className="min-w-0 py-1 pl-4 font-mono text-xs uppercase tracking-[0.14em] text-dim [overflow-wrap:anywhere]">
            {label}
          </span>
          {copy}
        </div>
      )}
      {/* Focusable so a keyboard can scroll a long line. */}
      <pre
        role="group"
        aria-label="Code example"
        tabIndex={0}
        className="min-w-0 flex-1 overflow-x-auto px-4 py-[1.125rem] font-mono text-[0.8125rem] leading-[1.7] text-[#D6DEE6] [tab-size:2] focus-visible:-outline-offset-2"
      >
        <code>
          <HighlightedCode>{children}</HighlightedCode>
        </code>
      </pre>
      {compact && copy}
    </div>
  );
}
