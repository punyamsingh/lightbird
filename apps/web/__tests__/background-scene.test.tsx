import { renderToStaticMarkup } from "react-dom/server";
import { BackgroundScene } from "../src/components/background-scene";

describe("BackgroundScene", () => {
  it("renders one empty layer: fixed behind the page, hidden from assistive technology and from input", () => {
    // Nothing is drawn on the server and nothing in the layer can take focus; the canvas is
    // added in the browser, once the page is idle.
    expect(renderToStaticMarkup(<BackgroundScene />)).toBe(
      '<div aria-hidden="true" class="pointer-events-none fixed inset-0 -z-10"></div>',
    );
  });
});
