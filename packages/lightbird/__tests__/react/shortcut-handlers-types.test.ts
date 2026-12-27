import * as path from "path";
import * as ts from "typescript";

/**
 * Type-checks a snippet as if it were a file next to this test, and returns
 * the error messages.
 *
 * ts-jest only transpiles here, because the shared tsconfig sets
 * `isolatedModules`. An assignment written directly in a test file is
 * therefore never checked against the type it names.
 */
function typeErrors(source: string): string[] {
  const fileName = path.join(__dirname, "type-check-snippet.ts").replace(/\\/g, "/");
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2020.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    types: [],
  };

  const host = ts.createCompilerHost(options);
  const onDisk = {
    fileExists: host.fileExists.bind(host),
    readFile: host.readFile.bind(host),
    getSourceFile: host.getSourceFile.bind(host),
  };
  host.fileExists = (name) => name === fileName || onDisk.fileExists(name);
  host.readFile = (name) => (name === fileName ? source : onDisk.readFile(name));
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name === fileName
      ? ts.createSourceFile(name, source, languageVersion, true)
      : onDisk.getSourceFile(name, languageVersion, ...rest);

  const program = ts.createProgram([fileName], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
}

const IMPORTS = `
  import { useKeyboardShortcuts } from "../../src/react/use-keyboard-shortcuts";
  import type { ShortcutHandlers } from "../../src/react/use-keyboard-shortcuts";
  import { DEFAULT_SHORTCUTS } from "../../src/utils/keyboard-shortcuts";
  declare const video: HTMLVideoElement;
  declare const player: HTMLElement;
`;

describe("ShortcutHandlers", () => {
  it("accepts every kind of handler that returns something other than false", () => {
    const errors = typeErrors(`${IMPORTS}
      export const handlers: ShortcutHandlers = {
        "play-pause": async () => {
          await video.play();
        },
        fullscreen: () => player.requestFullscreen(),
        mute: () => video.play(),
        "seek-forward-5": () => (video.currentTime += 5),
        "volume-up": () => "louder",
        "loop-toggle": () => {
          video.loop = !video.loop;
        },
        "next-item": function () {},
      };
    `);
    expect(errors).toEqual([]);
  });

  it("accepts a handler that returns false or a boolean", () => {
    const errors = typeErrors(`${IMPORTS}
      export const handlers: ShortcutHandlers = {
        "play-pause": () => false,
        mute: () => video.muted,
        fullscreen: (): boolean | void => undefined,
      };
    `);
    expect(errors).toEqual([]);
  });

  it("is what useKeyboardShortcuts takes, with or without a scope", () => {
    const errors = typeErrors(`${IMPORTS}
      const handlers: ShortcutHandlers = { "play-pause": async () => {} };
      export function Player() {
        useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers);
        useKeyboardShortcuts(DEFAULT_SHORTCUTS, { mute: () => video.play() }, { scope: { current: player } });
        useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers, { scope: { current: null } });
      }
    `);
    expect(errors).toEqual([]);
  });

  it("rejects a handler that is not a function, or an action that does not exist", () => {
    // The check must be able to fail, or the tests above would prove nothing.
    expect(typeErrors(`${IMPORTS}
      export const handlers: ShortcutHandlers = { mute: "m" };
    `)).toHaveLength(1);
    expect(typeErrors(`${IMPORTS}
      export const handlers: ShortcutHandlers = { rewind: () => {} };
    `)).toHaveLength(1);
  });
});
