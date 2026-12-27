import content from "../src/app/docs/api-content.json";
import signatures from "../src/app/docs/api-signatures.json";
import { exportKind } from "../src/components/docs/export-kind";

describe("exportKind", () => {
  it.each([
    ["declare function createVideoPlayer(source: File | string): VideoPlayer;", "function"],
    ["declare class MKVPlayer implements VideoPlayer {\n}", "class"],
    ["declare const SUPPORTED_FORMATS: readonly string[];", "const"],
    ["interface VideoPlayer {\n    destroy(): void;\n}", "interface"],
    ["type ProcessedFile = {\n    name: string;\n};", "type"],
  ])("reads %j as a %s", (signature, kind) => {
    expect(exportKind(signature)).toBe(kind);
  });

  it("only reads the start of the declaration", () => {
    expect(exportKind("interface PlayerOptions {\n    type: string;\n    class: string;\n}")).toBe("interface");
    expect(exportKind("declare const createPlayer: () => void; function later() {}")).toBe("const");
  });

  it("does not mistake a name that starts with a keyword", () => {
    expect(exportKind("typeOf(value)")).toBeUndefined();
    expect(exportKind("declare functional")).toBeUndefined();
  });

  it("has no answer for anything else", () => {
    expect(exportKind("")).toBeUndefined();
    expect(exportKind("export default player")).toBeUndefined();
    expect(exportKind("  interface Indented {}")).toBeUndefined();
  });
});

describe("the generated API reference", () => {
  type Signatures = Record<string, Record<string, { signature: string; typeOnly: boolean }>>;
  const documented = Object.entries(content as Record<string, Record<string, string[]>>).flatMap(([entryPoint, entries]) =>
    Object.keys(entries).map((name) => [entryPoint, name] as const),
  );

  it("documents exports", () => {
    expect(documented.length).toBeGreaterThan(100);
  });

  it.each(documented)("%s: %s has a declaration whose kind the reference can show", (entryPoint, name) => {
    const entry = (signatures as Signatures)[entryPoint]?.[name];
    expect(entry).toBeDefined();
    expect(exportKind(entry.signature)).toBeDefined();
  });
});
