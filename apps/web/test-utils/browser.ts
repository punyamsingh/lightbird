import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

// Helpers for the tests that run components in a document (`@jest-environment jsdom`). jsdom
// lays nothing out and has no observers, so a test plays the browser's part: it says how big
// an element is, and when an observer has something to report.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * A place in the document to render into, with a fresh root for every test. Call it once,
 * at the top of a test file. The container is the same element throughout, emptied between
 * tests, and everything else a test adds to the body is removed with it.
 */
export function mountPoint() {
  const container = document.createElement("div");
  let root: Root | undefined;

  const currentRoot = () => (root ??= createRoot(container));
  /** Take the rendered tree away, as when the visitor leaves the page. A later render starts afresh. */
  const unmount = () => {
    const leaving = root;
    root = undefined;
    if (leaving) act(() => leaving.unmount());
  };

  beforeEach(() => {
    document.body.appendChild(container);
  });
  afterEach(() => {
    unmount();
    document.body.innerHTML = "";
  });

  return {
    container,
    unmount,
    render: (element: ReactElement) => act(() => currentRoot().render(element)),
    /** Render, then let what the tree started settle: a dynamic import, a resolved promise. */
    renderAndSettle: (element: ReactElement) => act(async () => currentRoot().render(element)),
    /** The one element that matches, or an error that names the selector. */
    one<T extends Element = HTMLElement>(selector: string) {
      const found = container.querySelector<T>(selector);
      if (!found) throw new Error(`Nothing matches ${selector}`);
      return found;
    },
  };
}

/** Give an element the box that layout would have given it. */
export function layOut(element: HTMLElement, box: { left: number; top: number; width: number; height: number }) {
  Object.defineProperties(element, {
    offsetLeft: { configurable: true, value: box.left },
    offsetTop: { configurable: true, value: box.top },
    offsetWidth: { configurable: true, value: box.width },
    offsetHeight: { configurable: true, value: box.height },
  });
}

/** A stand-in for an observer class that remembers what each of its instances watches. */
function fakeObserver<Callback>() {
  const created: Array<{ notify: Callback; targets: Set<Element> }> = [];
  class Observer {
    readonly targets = new Set<Element>();
    constructor(readonly notify: Callback) {
      created.push(this);
    }
    observe(target: Element) {
      this.targets.add(target);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
    }
    disconnect() {
      this.targets.clear();
    }
  }
  return { Observer, watching: (target: Element) => created.filter(({ targets }) => targets.has(target)) };
}

/**
 * Stand-ins for the two observers. A test file installs the ones its components use, with
 * `Object.assign(globalThis, { ResizeObserver: resizing.Observer })`.
 */
export const intersection = fakeObserver<IntersectionObserverCallback>();
export const resizing = fakeObserver<ResizeObserverCallback>();

/** Tell whoever watches `target` that its box changed. */
export function resize(target: Element) {
  act(() => {
    for (const observer of resizing.watching(target)) observer.notify([], observer as unknown as ResizeObserver);
  });
}

/**
 * Tell whoever watches `target` how much of it is on screen: all of it, none of it, or the
 * share given as a ratio.
 */
export function setOnScreen(target: Element, onScreen: boolean | number) {
  const intersectionRatio = Number(onScreen);
  const entry = { target, intersectionRatio, isIntersecting: intersectionRatio > 0 } as IntersectionObserverEntry;
  act(() => {
    for (const observer of intersection.watching(target)) observer.notify([entry], observer as unknown as IntersectionObserver);
  });
}
