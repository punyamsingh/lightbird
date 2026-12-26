import content from "./api-content.json";
import signatures from "./api-signatures.json";

type EntryPoint = keyof typeof content;
type Signature = { signature: string; typeOnly: boolean };

const sectionIds: Record<EntryPoint, string> = {
  "@lightbird/core": "api-core",
  "@lightbird/core/search": "api-search",
  "@lightbird/core/react": "api-hooks",
  "@lightbird/player-react": "api-ui",
  "@lightbird/player": "web-component",
};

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

export function ReferenceCode({ children }: { children: string }) {
  return (
    <pre
      tabIndex={0}
      className="max-w-full overflow-auto rounded-lg bg-black/30 p-3 text-xs leading-relaxed font-code"
    >
      <code>{children}</code>
    </pre>
  );
}

export function ReferenceLink({ id, children }: { id: string; children: React.ReactNode }) {
  return <a href={`#${id}`} className="underline text-foreground underline-offset-4">{children}</a>;
}

export function ApiEntries({ entryPoint }: { entryPoint: EntryPoint }) {
  const entrySignatures: Record<string, Signature> = signatures[entryPoint];

  return (
    <div className="divide-y divide-white/[0.08] rounded-xl border border-white/[0.08]">
      {Object.entries(content[entryPoint]).map(([name, [description, example]]) => {
        const id = `${sectionIds[entryPoint]}-${name}`;
        const { signature, typeOnly } = entrySignatures[name];
        const usage = `import ${typeOnly ? "type " : ""}{ ${name} } from '${entryPoint}';`;
        return (
          <details key={name} id={id} className="scroll-mt-24">
            <summary className="cursor-pointer break-words px-4 py-2.5 text-sm text-foreground">
              <code>{name}</code>
            </summary>
            <div className="space-y-3 px-4 pb-4 text-sm text-muted-foreground">
              <p>{description}</p>
              <ReferenceCode>{signature}</ReferenceCode>
              <ReferenceCode>{example ? `${usage}\n\n${example}` : usage}</ReferenceCode>
              {related[id]?.map(([target, label]) => (
                <p key={target}>See <ReferenceLink id={target}>{label}</ReferenceLink>.</p>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}
