import { readFileSync } from "node:fs";
import { join } from "node:path";
import { integrations } from "../src/components/home/integrations";

const packages = join(__dirname, "../../../packages");
const read = (path: string) => readFileSync(join(packages, path), "utf8");
const manifest = (directory: string) =>
  JSON.parse(read(`${directory}/package.json`)) as { name: string; exports: Record<string, unknown> };

const byId = (id: string) => {
  const found = integrations.find((integration) => integration.id === id);
  if (!found) throw new Error(`No integration called ${id}`);
  return found;
};

/** The module specifiers a sample imports, with and without bindings. */
const imported = (code: string) => [...code.matchAll(/import\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g)].map(([, name]) => name);

describe("integrations", () => {
  it("offers React, the Web Component and the core engine, in that order", () => {
    expect(integrations.map(({ id, label }) => [id, label])).toEqual([
      ["react", "React"],
      ["web-component", "Web Component"],
      ["core", "Core engine"],
    ]);
  });

  it("names the package each one comes from, as published", () => {
    expect(byId("react").packageName).toBe(manifest("ui").name);
    expect(byId("web-component").packageName).toBe(manifest("web-component").name);
    expect(byId("core").packageName).toBe(manifest("lightbird").name);
  });

  it("installs its own package with npm, and nothing the sample does not need", () => {
    for (const { install, packageName, code } of integrations) {
      const [command, verb, ...names] = install.split(" ");
      expect([command, verb]).toEqual(["npm", "install"]);
      expect(names).toContain(packageName);
      // Everything the sample imports is installed; subpaths belong to their package.
      for (const specifier of imported(code)) {
        expect(names.some((name) => specifier === name || specifier.startsWith(`${name}/`))).toBe(true);
      }
    }
  });

  it("gives the install command that each package's own README gives", () => {
    expect(byId("react").install).toBe("npm install @lightbird/core @lightbird/player-react");
    expect(read("ui/README.md")).toContain(byId("react").install);
    expect(read("web-component/README.md")).toContain(byId("web-component").install);
    expect(read("lightbird/README.md")).toContain(byId("core").install);
  });

  it("imports only what the React package exports", () => {
    const { code } = byId("react");
    const source = read("ui/src/index.ts");
    const [, names] = code.match(/import \{([^}]+)\} from '@lightbird\/player-react'/) ?? [];
    expect(names.split(",").map((name) => name.trim())).toEqual(["FeatureFlagsProvider", "LightBirdPlayer"]);
    for (const name of names.split(",")) expect(source).toMatch(new RegExp(`export \\{[^}]*\\b${name.trim()}\\b`));
    expect(code).toContain("import '@lightbird/player-react/styles.css';");
    expect(manifest("ui").exports).toHaveProperty(["./styles.css"]);
  });

  it("uses the tag that the Web Component package registers", () => {
    const { code } = byId("web-component");
    expect(code).toContain("import '@lightbird/player';");
    expect(code).toMatch(/<lightbird-player[\s\S]*><\/lightbird-player>/);
    expect(read("web-component/src/index.ts")).toContain("lightbird-player");
  });

  it("says beside the Web Component's import what resolves a package name in a page", () => {
    const { code } = byId("web-component");
    const [, note] = code.match(/<script type="module">\n\s*\/\/ ([^\n]+)\n\s*import '@lightbird\/player';/) ?? [];
    expect(note).toMatch(/\bbundler\b/);
    expect(note).toMatch(/\bimport map\b/);
  });

  it("calls the engine the way it is exported", () => {
    const { code } = byId("core");
    expect(code).toContain("import { createVideoPlayer } from '@lightbird/core';");
    expect(read("lightbird/src/index.ts")).toMatch(/export \{[^}]*\bcreateVideoPlayer\b/);
    const engine = read("lightbird/src/video-processor.ts");
    for (const method of ["initialize", "getAudioTracks"]) {
      expect(code).toContain(`player.${method}(`);
      expect(engine).toMatch(new RegExp(`\\b${method}\\(`));
    }
  });

  it("labels every sample with its language", () => {
    expect(integrations.map(({ language }) => language)).toEqual(["TSX", "HTML", "TypeScript"]);
  });

  it("keeps the samples free of version numbers", () => {
    for (const { install, code } of integrations) expect(`${install}\n${code}`).not.toMatch(/@\d|\bv?\d+\.\d+\.\d+/);
  });
});
