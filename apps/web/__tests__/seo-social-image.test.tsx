import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import SocialImage, { contentType, size } from "../src/app/opengraph-image";
import { SITE_URL } from "../src/lib/site";

// The card that a link to the site unfolds into. The renderer loads itself in a way the test
// runner cannot follow, so a stand-in keeps what it was asked to draw and at what size.
const mockDrawn: ReactElement[] = [];
const mockSizes: unknown[] = [];
jest.mock("next/og", () => ({
  ImageResponse: class {
    constructor(element: ReactElement, options: unknown) {
      mockDrawn.push(element);
      mockSizes.push(options);
    }
  },
}));

type Node = ReactElement<{ children?: ReactNode; src?: string; width?: number; height?: number }>;

/** Every element of a tree, the root first. */
function elements(node: ReactNode): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}

describe("the social card", () => {
  it("is a PNG of the size that the page metadata promises", async () => {
    mockSizes.length = 0;
    await SocialImage();

    expect(contentType).toBe("image/png");
    expect(size).toEqual({ width: 1200, height: 630 });
    expect(mockSizes).toEqual([size]);
  });

  it("draws the LightBird mark from the logo file the site serves", async () => {
    mockDrawn.length = 0;
    await SocialImage();

    const logo = readFileSync(join(__dirname, "../public/lightbird-logo.png")).toString("base64");
    const images = elements(mockDrawn[0]).filter(({ type }) => type === "img");
    expect(images).toHaveLength(1);
    expect(images[0].props).toMatchObject({ src: `data:image/png;base64,${logo}`, width: 72, height: 72 });
    // No stand-in drawing is left beside it.
    expect(elements(mockDrawn[0]).filter(({ type }) => type === "svg")).toEqual([]);
  });

  it("still names the project and where to find it", async () => {
    mockDrawn.length = 0;
    await SocialImage();
    const words = elements(mockDrawn[0]).flatMap(({ props }) => (typeof props.children === "string" ? [props.children] : []));
    expect(words).toEqual(expect.arrayContaining(["LIGHTBIRD", new URL(SITE_URL).host]));
  });
});
