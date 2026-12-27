import { highlightCode, type CodeTokenKind } from "../src/lib/highlight-code";

const tinted = (code: string) =>
  highlightCode(code)
    .filter((token) => token.kind)
    .map(({ text, kind }) => [kind, text] as [CodeTokenKind, string]);

describe("highlightCode", () => {
  it("returns runs that join back into the sample", () => {
    const sample = [
      'import { LightBirdPlayer } from "@lightbird/player-react";',
      "",
      "// Mount the player",
      "export default function Page() {",
      "  return <LightBirdPlayer />;",
      "}",
    ].join("\n");
    expect(highlightCode(sample).map(({ text }) => text).join("")).toBe(sample);
  });

  it("leaves plain text as one untinted run", () => {
    expect(highlightCode("npm install @lightbird/core")).toEqual([{ text: "npm install @lightbird/core" }]);
  });

  it("returns nothing for an empty sample", () => {
    expect(highlightCode("")).toEqual([]);
  });

  it("tints keywords, strings and tags", () => {
    expect(tinted('import { Player } from "pkg";')).toEqual([
      ["keyword", "import"],
      ["keyword", "from"],
      ["string", '"pkg"'],
    ]);
    expect(tinted("<lightbird-player src='/a.mp4'></lightbird-player>")).toEqual([
      ["tag", "<lightbird-player"],
      ["string", "'/a.mp4'"],
      ["tag", "</lightbird-player"],
    ]);
  });

  it("only tints whole keywords", () => {
    expect(tinted("const constant = defaults.asyncValue;")).toEqual([["keyword", "const"]]);
  });

  it("reads line, JSX and HTML comments as comments, whatever they contain", () => {
    expect(tinted('// import "x" from <here>')).toEqual([["comment", '// import "x" from <here>']]);
    expect(tinted("{/* const <b> */}")).toEqual([["comment", "{/* const <b> */}"]]);
    expect(tinted("<!-- return 'later' -->")).toEqual([["comment", "<!-- return 'later' -->"]]);
  });

  it("does not mistake the slashes of a URL in a string for a comment", () => {
    expect(tinted('const src = "https://example.com/video.mp4";')).toEqual([
      ["keyword", "const"],
      ["string", '"https://example.com/video.mp4"'],
    ]);
  });

  it("keeps an escaped quote inside its string", () => {
    expect(tinted('const title = "A \\"quoted\\" word";')).toEqual([
      ["keyword", "const"],
      ["string", '"A \\"quoted\\" word"'],
    ]);
  });
});
