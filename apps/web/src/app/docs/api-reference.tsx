import type { ReactNode } from "react";
import { codeSampleClasses } from "@/components/code-block";
import { exportKind } from "@/components/docs/export-kind";
import { SubHeading } from "@/components/docs/section";
import { inlineLinkClasses } from "@/components/inline-link";
import { Reveal } from "@/components/reveal";
import { cn } from "@/lib/utils";
import content from "./api-content.json";
import signatures from "./api-signatures.json";

type EntryPoint = keyof typeof content;
type Signature = { signature: string; typeOnly: boolean };

const sectionIds: Record<EntryPoint, string> = {
  "@lightbird/core": "api-core",
  "@lightbird/core/source": "api-source",
  "@lightbird/core/search": "api-search",
  "@lightbird/core/captions": "api-captions",
  "@lightbird/core/load-state": "api-loading",
  "@lightbird/core/fullscreen": "api-fullscreen",
  "@lightbird/core/diagnostics": "api-diagnostics",
  "@lightbird/core/react": "api-hooks",
  "@lightbird/player-react": "api-ui",
  "@lightbird/player": "web-component",
};

/** How many hooks `@lightbird/core/react` exports: the entries of its reference that are named like one. */
export const hookCount = Object.keys(content["@lightbird/core/react"]).filter((name) => /^use[A-Z]/.test(name)).length;

const related: Record<string, ReadonlyArray<readonly [string, string]>> = {
  "api-core-HLSPlayer": [["api-hooks-useHlsQuality", "useHlsQuality"]],
  "api-hooks-useHlsQuality": [["api-core-HLSPlayer", "HLSPlayer.getQualityLevels()"]],
  "api-hooks-useVideoPlayback": [["web-component-events", "Web Component events"]],
  "api-hooks-useSubtitleSearch": [["api-search-searchSubtitles", "searchSubtitles"]],
  "api-search-searchSubtitles": [["api-hooks-useSubtitleSearch", "useSubtitleSearch"]],
  "web-component-LightBirdPlayerElement": [
    ["web-component-attributes", "Attributes"],
    ["web-component-properties", "Properties and methods"],
    ["web-component-events", "Events"],
  ],
};

type ReferenceCodeProps = {
  /** Names the block for assistive technology, e.g. "Signature". */
  label: string;
  children: string;
};

/** A declaration or a short example. A long line scrolls inside the block, which a keyboard can focus. */
export function ReferenceCode({ label, children }: ReferenceCodeProps) {
  return (
    <pre
      role="group"
      aria-label={label}
      tabIndex={0}
      className={cn("max-w-full rounded-[0.625rem] border border-hairline bg-black", codeSampleClasses)}
    >
      <code>{children}</code>
    </pre>
  );
}

/** A link to another entry or part of the documentation. */
export function ReferenceLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <a href={`#${id}`} className={inlineLinkClasses}>
      {children}
    </a>
  );
}

type ApiHeadingProps = {
  /** The id of the heading. */
  id: string;
  title: string;
  entryPoint: EntryPoint;
  /** Set to false where the section around the heading already names the package. */
  showPackage?: boolean;
};

/** The heading of one entry point: its name, the package it is imported from and how much it exports. */
export function ApiHeading({ id, title, entryPoint, showPackage = true }: ApiHeadingProps) {
  return (
    <Reveal className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <SubHeading id={id} className="flex flex-wrap items-baseline gap-x-3">
        {title}
        {showPackage && (
          <>
            {/* The gap sets the two apart on screen; the space keeps them two words where only the text is read. */}
            {" "}
            <code className="text-[0.8125rem] font-normal text-foreground [overflow-wrap:anywhere]">{entryPoint}</code>
          </>
        )}
      </SubHeading>
      <p className="font-mono text-[0.8125rem] text-dim">{Object.keys(content[entryPoint]).length} exports</p>
    </Reveal>
  );
}

/** Every export of an entry point, each as a row that opens to its description, declaration and example. */
export function ApiEntries({ entryPoint }: { entryPoint: EntryPoint }) {
  const entrySignatures: Record<string, Signature> = signatures[entryPoint];

  return (
    <div className="mt-3.5 divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-surface-1/[0.94]">
      {Object.entries(content[entryPoint]).map(([name, [description, example]]) => {
        const id = `${sectionIds[entryPoint]}-${name}`;
        const { signature, typeOnly } = entrySignatures[name];
        const usage = `import ${typeOnly ? "type " : ""}{ ${name} } from '${entryPoint}';`;
        const kind = exportKind(signature);
        return (
          <details key={name} id={id}>
            {/*
              The ring is drawn inside the row: the card clips whatever spills over its edge.
              The name keeps room for twelve characters: where the kind does not fit beside
              that, as with enlarged text on a phone, the kind moves to a line of its own.
            */}
            <summary className="flex min-h-[3.25rem] cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3.5 py-2 text-sm text-link transition-colors hover:bg-white/[0.03] focus-visible:-outline-offset-2 sm:px-[1.125rem] [&::-webkit-details-marker]:hidden">
              <code className="min-w-0 flex-[1_1_12ch] [overflow-wrap:anywhere]">{name}</code>
              {kind && (
                <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-hairline-strong px-2.5 font-mono text-[0.6875rem] text-subtle">
                  {kind}
                </span>
              )}
            </summary>
            {/* An identifier wider than the card breaks rather than run under the card's clipped edge. */}
            <div className="space-y-3.5 border-t border-hairline p-3.5 text-[0.9375rem] text-subtle [overflow-wrap:anywhere] sm:p-[1.125rem]">
              <p>{description}</p>
              <ReferenceCode label="Declaration">{signature}</ReferenceCode>
              <ReferenceCode label="Example">{example ? `${usage}\n\n${example}` : usage}</ReferenceCode>
              {related[id]?.map(([target, label]) => (
                <p key={target}>
                  See <ReferenceLink id={target}>{label}</ReferenceLink>.
                </p>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}
