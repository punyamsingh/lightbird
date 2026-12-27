import { HighlightedCode } from "@/components/code-block";
import { CopyButton } from "@/components/copy-button";
import type { GeneratedSnippet } from "@/lib/playground-snippet";
import { cn } from "@/lib/utils";

/**
 * A caption with the button that copies what sits under it. The button moves to a line of
 * its own when the two no longer fit side by side, as with much enlarged text.
 */
function Head({ label, text, copyLabel, className }: { label: string; text: string; copyLabel: string; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 border-b border-hairline pl-3", className)}>
      <span className="font-mono text-xs uppercase tracking-[0.14em] text-dim">{label}</span>
      {/* The card clips its content, so the focus ring is drawn inside it. */}
      <CopyButton text={text} label={copyLabel} className="my-2 ml-auto mr-1 shrink-0 focus-visible:outline-offset-0" />
    </div>
  );
}

// Both samples scroll sideways when a line is too long, so a keyboard has to be able to reach them.
const sample = "overflow-x-auto px-4 font-mono text-[0.8125rem] focus-visible:-outline-offset-2";

/**
 * The code for the current target and options: the install command, then the file to paste.
 * One card rather than two code blocks, because the two are copied one after the other.
 */
export function SnippetCard({ snippet, className }: { snippet: GeneratedSnippet; className?: string }) {
  return (
    <section
      aria-labelledby="playground-code"
      className={cn("min-w-0 overflow-hidden rounded-2xl border border-hairline bg-black", className)}
    >
      <h2 id="playground-code" className="sr-only">
        Code
      </h2>
      <Head label="Install" text={snippet.install} copyLabel="Copy install command" />
      <pre role="region" aria-label="Install command" tabIndex={0} className={cn(sample, "py-3.5 text-foreground")}>
        <span aria-hidden="true" className="select-none text-link">
          ${" "}
        </span>
        <code>{snippet.install}</code>
      </pre>
      <Head
        label={snippet.language === "tsx" ? "App.tsx" : "index.html"}
        text={snippet.code}
        copyLabel="Copy code snippet"
        className="border-t"
      />
      <pre
        role="region"
        aria-label="Generated code snippet"
        tabIndex={0}
        className={cn(sample, "py-[1.125rem] leading-[1.7] text-[#D6DEE6] [tab-size:2]")}
      >
        <code>
          <HighlightedCode>{snippet.code}</HighlightedCode>
        </code>
      </pre>
    </section>
  );
}
