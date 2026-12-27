export type ExportKind = "function" | "class" | "const" | "interface" | "type";

const declaration = /^(?:declare )?(function|class|const|interface|type)\b/;

/**
 * What an export is, read from the first words of its generated declaration:
 * `declare function createVideoPlayer(...)` is a function, `interface VideoPlayer {` an interface.
 */
export function exportKind(signature: string): ExportKind | undefined {
  return declaration.exec(signature)?.[1] as ExportKind | undefined;
}
