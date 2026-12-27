/**
 * @jest-environment jsdom
 */
import { useRef } from "react";
import { useSlidingHighlight } from "../src/lib/use-sliding-highlight";
import { layOut, mountPoint, resize, resizing } from "../test-utils/browser";

// The highlight that slides along the island, the tab lists and the playground's switch, run
// in a document on a row of three toggle buttons. jsdom lays nothing out, so the tests say
// how big each button is and when a size has changed.

Object.assign(globalThis, { ResizeObserver: resizing.Observer });

const { render, unmount, one } = mountPoint();
const onResize = jest.fn();

function Row({ pressed, reporting = false }: { pressed?: string; reporting?: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  useSlidingHighlight(row, pill, {
    items: "button",
    current: '[aria-pressed="true"]',
    selection: pressed,
    onResize: reporting ? onResize : undefined,
  });
  return (
    <div ref={row}>
      <span ref={pill} />
      {["One", "Two", "Three"].map((name) => (
        <button key={name} type="button" aria-pressed={name === pressed}>
          {name}
        </button>
      ))}
    </div>
  );
}

const row = () => one("div");
const pill = () => one("span");
const button = (name: string) => [...row().querySelectorAll("button")].find(({ textContent }) => textContent === name) as HTMLElement;

afterEach(() => onResize.mockClear());

describe("useSlidingHighlight", () => {
  it("lays the highlight over the current item at once, and marks the pill as placed", () => {
    render(<Row pressed="One" />);
    expect(pill().dataset.placed).toBe("");
    // A highlight that is just appearing has nowhere to slide from.
    expect(pill().style.transitionDuration).toBe("0s");
    // The mark is the pill's alone: the stylesheets read it there.
    expect(row().hasAttribute("data-placed")).toBe(false);
  });

  it("slides to the item that becomes current", () => {
    render(<Row pressed="One" />);
    layOut(button("Two"), { left: 84, top: 4, width: 120, height: 44 });

    render(<Row pressed="Two" />);
    expect(pill().style.transitionDuration).toBe("");
    expect(pill().style).toMatchObject({ width: "120px", height: "44px", transform: "translate(84px, 4px)" });
  });

  it("follows the row when it changes size, without sliding", () => {
    render(<Row pressed="One" />);
    render(<Row pressed="Two" />);
    expect(pill().style.transitionDuration).toBe("");

    layOut(button("Two"), { left: 4, top: 48, width: 200, height: 44 });
    resize(row());
    expect(pill().style.transitionDuration).toBe("0s");
    expect(pill().style).toMatchObject({ width: "200px", height: "44px", transform: "translate(4px, 48px)" });
  });

  it("follows an item that changes size inside a row that keeps its own, as when the web font arrives", () => {
    render(<Row pressed="One" />);
    layOut(button("One"), { left: 4, top: 4, width: 96, height: 44 });

    resize(button("One"));
    expect(pill().style).toMatchObject({ width: "96px", transform: "translate(4px, 4px)" });
    expect(pill().style.transitionDuration).toBe("0s");
  });

  it("hides the highlight while no item is current, and brings it back without sliding", () => {
    render(<Row pressed="One" />);
    render(<Row />);
    expect(pill().hasAttribute("data-placed")).toBe(false);

    resize(row());
    expect(pill().hasAttribute("data-placed")).toBe(false);

    render(<Row pressed="Three" />);
    expect(pill().dataset.placed).toBe("");
    expect(pill().style.transitionDuration).toBe("0s");
  });

  it("tells its caller about every change of size, and not about a change of selection", () => {
    render(<Row pressed="One" reporting />);
    render(<Row pressed="Two" reporting />);
    expect(onResize).not.toHaveBeenCalled();

    resize(row());
    resize(button("Three"));
    expect(onResize.mock.calls).toEqual([[row()], [row()]]);
  });

  it("stops watching when it is removed", () => {
    render(<Row pressed="One" />);
    const watched = [row(), button("One"), button("Two"), button("Three")];
    expect(watched.map((element) => resizing.watching(element).length)).toEqual([1, 1, 1, 1]);

    unmount();
    expect(watched.map((element) => resizing.watching(element).length)).toEqual([0, 0, 0, 0]);
  });

  it("still places the highlight, and follows the selection, in a browser without ResizeObserver", () => {
    Reflect.deleteProperty(globalThis, "ResizeObserver");
    try {
      render(<Row pressed="One" />);
      expect(pill().dataset.placed).toBe("");

      layOut(button("Three"), { left: 204, top: 4, width: 70, height: 44 });
      render(<Row pressed="Three" />);
      expect(pill().style).toMatchObject({ width: "70px", transform: "translate(204px, 4px)" });
    } finally {
      Object.assign(globalThis, { ResizeObserver: resizing.Observer });
    }
  });
});
