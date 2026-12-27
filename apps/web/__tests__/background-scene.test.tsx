import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { BackgroundScene } from "../src/components/background-scene";

describe("BackgroundScene", () => {
  it("renders one empty layer: fixed behind the page, hidden from assistive technology and from input", () => {
    // Nothing is drawn on the server and nothing in the layer can take focus; the canvas is
    // added in the browser, once the page is idle.
    expect(renderToStaticMarkup(<BackgroundScene />)).toBe(
      '<div aria-hidden="true" data-background-scene="" class="pointer-events-none fixed inset-0 -z-10"></div>',
    );
  });

  it("carries the name by which the home page's stylesheet waits for its canvas", () => {
    // The hero darkens a zone behind its text once the scene is drawing, and not before.
    const styles = readFileSync(join(__dirname, "../src/components/home/home.css"), "utf8");
    const [, name] = styles.match(/:root:has\(\[([\w-]+)\] > canvas\) \.home-page/) ?? [];
    expect(name).toBeDefined();
    expect(renderToStaticMarkup(<BackgroundScene />)).toContain(` ${name}=""`);
  });
});
