/**
 * @jest-environment jsdom
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FileDropGuard } from "../src/components/file-drop-guard";
import { mountPoint } from "../test-utils/browser";

// jsdom has no drag and drop, so the tests play the browser's part: they send the events a
// drag produces, each carrying the kinds of thing that are being dragged.

const { render, unmount } = mountPoint();
const root = document.documentElement;

type DragType = "dragenter" | "dragover" | "dragleave" | "drop" | "dragend";

/** Send `target` an event of a drag that carries `types`. The browser would offer to copy. */
function drag(target: EventTarget, type: DragType, types: string[] = ["Files"]) {
  const dataTransfer = { types, dropEffect: "copy" };
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
  target.dispatchEvent(event);
  return event;
}
/** The mark the stylesheet reads: `:root[data-file-drag]`. */
const marked = () => root.hasAttribute("data-file-drag");
/** Something on the page for a drag to pass over. It goes with the page after each test. */
const addElement = () => document.body.appendChild(document.createElement("div"));

/** An element that takes dropped files itself, as the player does. */
function addDropZone() {
  const zone = addElement();
  const taken: string[] = [];
  for (const type of ["dragover", "drop"]) {
    zone.addEventListener(type, (event) => {
      event.preventDefault();
      (event as DragEvent).dataTransfer!.dropEffect = "copy";
      taken.push(type);
    });
  }
  return { zone, taken };
}

describe("a file dragged over the page, away from anything that takes it", () => {
  it("is refused while it is held there, so that letting go opens nothing", () => {
    render(<FileDropGuard />);
    const over = drag(document.body, "dragover");

    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe("none");
  });

  it("does not replace the page if it is dropped all the same", () => {
    render(<FileDropGuard />);
    expect(drag(document.body, "drop").defaultPrevented).toBe(true);
  });
});

describe("an image dragged from a page", () => {
  const image = ["text/uri-list", "text/html", "Files"];

  it("does not mark the page as a place to drop a file", () => {
    render(<FileDropGuard />);
    drag(document.body, "dragenter", image);
    expect(marked()).toBe(false);
  });

  it("is still refused, because dropping it can open it in place of the page", () => {
    render(<FileDropGuard />);
    expect(drag(document.body, "dragover", image).defaultPrevented).toBe(true);
    expect(drag(document.body, "drop", image).defaultPrevented).toBe(true);
  });
});

describe("a file dragged over a drop zone", () => {
  it("is left to the zone: the offer to copy stands, and the zone gets the drop", () => {
    render(<FileDropGuard />);
    const { zone, taken } = addDropZone();

    const over = drag(zone, "dragover");
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe("copy");

    drag(zone, "drop");
    expect(taken).toEqual(["dragover", "drop"]);
  });
});

describe("anything else that is dragged", () => {
  it.each([
    ["text", ["text/plain"]],
    ["a link", ["text/uri-list", "text/plain"]],
    ["nothing the page can name", []],
  ])("is left to the browser: %s", (_what, types) => {
    render(<FileDropGuard />);
    drag(document.body, "dragenter", types);
    const over = drag(document.body, "dragover", types);
    const dropped = drag(document.body, "drop", types);

    expect(marked()).toBe(false);
    expect(over.defaultPrevented).toBe(false);
    expect(over.dataTransfer.dropEffect).toBe("copy");
    expect(dropped.defaultPrevented).toBe(false);
  });
});

describe("the mark on the root element", () => {
  it("is there from the moment a file enters the window until it leaves", () => {
    render(<FileDropGuard />);
    expect(marked()).toBe(false);

    drag(document.body, "dragenter");
    expect(marked()).toBe(true);

    drag(document.body, "dragleave");
    expect(marked()).toBe(false);
  });

  it("stays while the file passes from one element to the next", () => {
    render(<FileDropGuard />);
    const inner = addElement();
    // Entering a child is reported before leaving its parent.
    drag(document.body, "dragenter");
    drag(inner, "dragenter");
    drag(document.body, "dragleave");
    expect(marked()).toBe(true);

    drag(inner, "dragleave");
    expect(marked()).toBe(false);
  });

  it.each(["drop", "dragend"] as const)("goes when the drag ends with a %s, however deep it was", (ending) => {
    render(<FileDropGuard />);
    const inner = addElement();
    drag(document.body, "dragenter");
    drag(inner, "dragenter");

    drag(inner, ending);
    expect(marked()).toBe(false);

    // The count starts afresh with the next drag.
    drag(document.body, "dragenter");
    drag(document.body, "dragleave");
    expect(marked()).toBe(false);
  });

  it("is set even where a handler on the page keeps the events to itself", () => {
    render(<FileDropGuard />);
    const inner = addElement();
    inner.addEventListener("dragenter", (event) => event.stopPropagation());

    drag(inner, "dragenter");
    expect(marked()).toBe(true);
  });
});

describe("FileDropGuard", () => {
  it("leaves nothing behind when it is removed: no mark, and no say in what is dragged", () => {
    render(<FileDropGuard />);
    drag(document.body, "dragenter");
    unmount();
    expect(marked()).toBe(false);

    drag(document.body, "dragenter");
    expect(marked()).toBe(false);
    expect(drag(document.body, "dragover").defaultPrevented).toBe(false);
    expect(drag(document.body, "drop").defaultPrevented).toBe(false);
  });

  it("is part of the root layout, so it serves every page", () => {
    const layout = readFileSync(join(__dirname, "../src/app/layout.tsx"), "utf8");
    expect(layout.includes("<FileDropGuard />")).toBe(true);
  });
});
