/**
 * @jest-environment jsdom
 */
import { GuideMark } from "../src/components/guide/guide-mark";
import { intersection, mountPoint, setOnScreen } from "../test-utils/browser";

// These tests run the mark of a guide in a document. jsdom lays nothing out, so the tests
// play the browser's part and say when the mark's column leaves the screen and returns.

// The image loader needs a running application; a plain image stands in for it.
jest.mock("next/image", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  return {
    __esModule: true,
    default: ({ alt, className }: { alt: string; className?: string }) => createElement("img", { alt, className }),
  };
});

Object.assign(globalThis, { IntersectionObserver: intersection.Observer });

const { container, render, unmount } = mountPoint();

beforeEach(() => {
  render(<GuideMark />);
});

const column = () => container.firstElementChild as HTMLElement;

describe("GuideMark", () => {
  it("is decoration: one hidden column that holds the mark inside the scene's square", () => {
    expect(column().getAttribute("aria-hidden")).toBe("true");
    expect(column().querySelectorAll("[data-scene-keeper] > img.guide-mark")).toHaveLength(1);
  });

  it("marks its column while it is off screen, and clears the mark when it returns", () => {
    expect(intersection.watching(column())).toHaveLength(1);
    expect(column().hasAttribute("data-offscreen")).toBe(false);

    setOnScreen(column(), false);
    expect(column().hasAttribute("data-offscreen")).toBe(true);

    setOnScreen(column(), true);
    expect(column().hasAttribute("data-offscreen")).toBe(false);
  });

  it("stops watching when it is removed", () => {
    const watched = column();
    expect(intersection.watching(watched)).toHaveLength(1);
    unmount();
    expect(intersection.watching(watched)).toHaveLength(0);
  });
});
