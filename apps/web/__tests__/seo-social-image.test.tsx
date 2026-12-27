import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import SocialImage, { contentType, size } from "../src/app/opengraph-image";
import { packageNames, SITE_URL } from "../src/lib/site";

// The card that a link to the site unfolds into. The renderer loads itself in a way the test
// runner cannot follow, so a stand-in keeps what it was asked to draw and with what options.
type Face = { name: string; weight: number; style: string; data: Buffer };
type Options = { width: number; height: number; fonts: Face[] };
const mockDrawn: ReactElement[] = [];
const mockOptions: Options[] = [];
jest.mock("next/og", () => ({
  ImageResponse: class {
    constructor(element: ReactElement, options: Options) {
      mockDrawn.push(element);
      mockOptions.push(options);
    }
  },
}));

type Node = ReactElement<{ children?: ReactNode; src?: string; width?: number; height?: number; style?: CSSProperties }>;

/** Every element of a tree, the root first. */
function elements(node: ReactNode): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}

/** The words of a tree in reading order, an element's own words joined. */
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string") return node;
  return typeof node === "object" && node !== null && "props" in node ? text((node as Node).props.children) : "";
}

/** Each font and weight that words are set in, after inheritance. */
function facesUsed(node: ReactNode, family = "", weight = 400): string[] {
  if (Array.isArray(node)) return node.flatMap((child) => facesUsed(child, family, weight));
  if (typeof node === "string") return [`${family} ${weight}`];
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const { style, children } = (node as Node).props;
  return facesUsed(children, style?.fontFamily ?? family, Number(style?.fontWeight ?? weight));
}

describe("the social card", () => {
  beforeEach(async () => {
    mockDrawn.length = 0;
    mockOptions.length = 0;
    await SocialImage();
  });

  it("is a PNG of the size that the page metadata promises", () => {
    expect(contentType).toBe("image/png");
    expect(size).toEqual({ width: 1200, height: 630 });
    expect(mockOptions).toEqual([expect.objectContaining(size)]);
  });

  it("fills the card with the artwork", () => {
    const artwork = readFileSync(join(__dirname, "../assets/social-card/artwork.svg")).toString("base64");
    const images = elements(mockDrawn[0]).filter(({ type }) => type === "img");
    expect(images).toHaveLength(1);
    expect(images[0].props).toMatchObject({ src: `data:image/svg+xml;base64,${artwork}`, ...size });
  });

  it("names the project, its packages and where to find it", () => {
    const words = elements(mockDrawn[0]).map(text);
    expect(words).toEqual(expect.arrayContaining(["LIGHTBIRD", ...packageNames, new URL(SITE_URL).host]));
  });

  // The renderer does not complain about a missing face: it draws the words in another one.
  it("hands the renderer every font and weight it uses, and no others", () => {
    const { fonts } = mockOptions[0];
    const given = fonts.map(({ name, weight }) => `${name} ${weight}`);
    expect(new Set(facesUsed(mockDrawn[0]))).toEqual(new Set(given));
    for (const { data } of fonts) expect(data.subarray(0, 4).toString("latin1")).toBe("wOFF");
  });
});
