/**
 * @jest-environment jsdom
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CardSpotlight } from "../src/components/card-spotlight";
import { CopyButton } from "../src/components/copy-button";
import { Reveal } from "../src/components/reveal";
import { SiteNav } from "../src/components/site-nav";
import { ABOUT_SECTION_ID } from "../src/lib/site-nav";

// These tests run the components in a document, for what they do once their scripts are
// running: observers, measurements, timers and the clipboard. jsdom lays nothing out and
// has no observers or media queries, so the tests play the browser's part.

let mockPathname = "/";
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname }));
// The router's link needs a running application; a plain anchor stands in for it.
jest.mock("next/link", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  return { __esModule: true, default: (props: object) => createElement("a", props) };
});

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

const intersection = fakeObserver<IntersectionObserverCallback>();
const resizing = fakeObserver<ResizeObserverCallback>();

// The device the tests pretend to run on. A media query that is not listed here throws,
// so a component that starts asking a new one does not go unnoticed.
const device = { hover: true, reducedMotion: false };
const mediaQueries: Record<string, () => boolean> = {
  "(prefers-reduced-motion: reduce)": () => device.reducedMotion,
  "(hover: hover) and (prefers-reduced-motion: no-preference)": () => device.hover && !device.reducedMotion,
};

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  IntersectionObserver: intersection.Observer,
  ResizeObserver: resizing.Observer,
  matchMedia: (query: string) => ({ matches: mediaQueries[query]() }),
});

/** Tell whoever watches `target` that it came on screen or left it. */
function setOnScreen(target: Element, isIntersecting: boolean) {
  act(() => {
    for (const observer of intersection.watching(target)) {
      observer.notify([{ target, isIntersecting } as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
    }
  });
}

/** Tell whoever watches `target` that its box changed. */
function resize(target: Element) {
  act(() => {
    for (const observer of resizing.watching(target)) observer.notify([], observer as unknown as ResizeObserver);
  });
}

let container: HTMLElement;
let root: Root;
const render = (element: ReactElement) => act(() => root.render(element));
const unmount = () => act(() => root.unmount());

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  jest.restoreAllMocks();
  Object.assign(device, { hover: true, reducedMotion: false });
  Object.assign(window, { scrollY: 0 });
});

describe("SiteNav", () => {
  const renderAt = (pathname: string) => {
    mockPathname = pathname;
    render(<SiteNav />);
    return container.querySelector("nav") as HTMLElement;
  };
  const link = (label: string) =>
    [...container.querySelectorAll("a")].find(({ textContent }) => textContent === label) as HTMLAnchorElement;
  const current = () =>
    [...container.querySelectorAll("a[aria-current]")].map((item) => [item.textContent, item.getAttribute("aria-current")]);
  const pill = () => container.querySelector(".island-pill") as HTMLElement;
  const addAboutSection = () => {
    const section = document.createElement("section");
    section.id = ABOUT_SECTION_ID;
    return document.body.appendChild(section);
  };
  /** Give a link the box that layout would have given it. */
  const layOut = (element: HTMLElement, box: { left: number; top: number; width: number; height: number }) =>
    Object.defineProperties(element, {
      offsetLeft: { configurable: true, value: box.left },
      offsetTop: { configurable: true, value: box.top },
      offsetWidth: { configurable: true, value: box.width },
      offsetHeight: { configurable: true, value: box.height },
    });

  it("makes About the current item while its section is on screen, and Home again once it has left", () => {
    const about = addAboutSection();
    renderAt("/");
    expect(current()).toEqual([["Home", "page"]]);

    setOnScreen(about, true);
    expect(current()).toEqual([["About", "location"]]);

    setOnScreen(about, false);
    expect(current()).toEqual([["Home", "page"]]);
  });

  it("starts watching the About section when the visitor arrives on the home page, and stops when they leave", () => {
    const about = addAboutSection();
    renderAt("/docs");
    expect(intersection.watching(about)).toHaveLength(0);

    renderAt("/");
    expect(intersection.watching(about)).toHaveLength(1);
    setOnScreen(about, true);
    expect(current()).toEqual([["About", "location"]]);

    renderAt("/playground");
    expect(intersection.watching(about)).toHaveLength(0);
    expect(current()).toEqual([["Playground", "page"]]);

    // Back on the home page, About waits until its section is seen again.
    renderAt("/");
    expect(current()).toEqual([["Home", "page"]]);
  });

  it("keeps Home current on a home page that has no About section", () => {
    renderAt("/");
    expect(current()).toEqual([["Home", "page"]]);
  });

  it("lays the highlight over the current link at once, then slides it to the link that becomes current", () => {
    const about = addAboutSection();
    renderAt("/");
    expect(pill().hasAttribute("data-placed")).toBe(true);
    expect(pill().style.transitionDuration).toBe("0s");

    layOut(link("About"), { left: 262, top: 4, width: 76, height: 44 });
    setOnScreen(about, true);
    expect(pill().style.transitionDuration).toBe("");
    expect(pill().style.width).toBe("76px");
    expect(pill().style.height).toBe("44px");
    expect(pill().style.transform).toBe("translate(262px, 4px)");
  });

  it("follows a link that changes size, as when the web font arrives, without sliding", () => {
    const about = addAboutSection();
    renderAt("/");
    setOnScreen(about, true);
    expect(pill().style.transitionDuration).toBe("");

    layOut(link("About"), { left: 250, top: 4, width: 90, height: 44 });
    resize(link("About"));
    expect(pill().style.transitionDuration).toBe("0s");
    expect(pill().style.width).toBe("90px");
    expect(pill().style.transform).toBe("translate(250px, 4px)");
  });

  it("hides the highlight on a page with no item in the island, and brings it back without sliding", () => {
    renderAt("/docs");
    expect(pill().hasAttribute("data-placed")).toBe(true);

    renderAt("/mkv-player");
    expect(pill().hasAttribute("data-placed")).toBe(false);

    renderAt("/playground");
    expect(pill().hasAttribute("data-placed")).toBe(true);
    expect(pill().style.transitionDuration).toBe("0s");
  });

  it("tells the page how tall it is, and takes the measurement back when it goes away", () => {
    const nav = renderAt("/docs");
    const page = document.documentElement.style;
    expect(page.getPropertyValue("--island-height")).toBe("");

    jest.spyOn(nav, "getBoundingClientRect").mockReturnValue({ height: 110 } as DOMRect);
    resize(nav);
    expect(page.getPropertyValue("--island-height")).toBe("110px");

    unmount();
    expect(page.getPropertyValue("--island-height")).toBe("");
  });

  it("tightens once the page has scrolled, and relaxes back at the top", () => {
    const nav = renderAt("/docs");
    const scrollTo = (scrollY: number) =>
      act(() => {
        Object.assign(window, { scrollY });
        window.dispatchEvent(new Event("scroll"));
      });
    expect(nav.hasAttribute("data-scrolled")).toBe(false);

    scrollTo(25);
    expect(nav.hasAttribute("data-scrolled")).toBe(true);

    scrollTo(0);
    expect(nav.hasAttribute("data-scrolled")).toBe(false);
  });
});

describe("Reveal", () => {
  /** Render a Reveal whose top edge sits `top` pixels down the viewport. */
  const renderAtTop = (top: number) => {
    jest.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top } as DOMRect);
    render(
      <Reveal className="mt-8" delay={120}>
        Features
      </Reveal>,
    );
    return container.firstElementChild as HTMLElement;
  };
  const belowTheFold = window.innerHeight + 400;

  it("waits below the fold, then fades in once it scrolls into view, after its delay", () => {
    const element = renderAtTop(belowTheFold);
    expect(element.className).toBe("mt-8 reveal-waiting");

    setOnScreen(element, false);
    expect(element.className).toBe("mt-8 reveal-waiting");

    setOnScreen(element, true);
    expect(element.className).toBe("mt-8 reveal-in");
    expect(element.style.transitionDelay).toBe("120ms");
    // It reveals once: nothing watches it any more.
    expect(intersection.watching(element)).toHaveLength(0);
  });

  it("stays as the server rendered it when it is already on screen", () => {
    const element = renderAtTop(200);
    expect(element.className).toBe("mt-8");
    expect(intersection.watching(element)).toHaveLength(0);
  });

  it("stays as the server rendered it under reduced motion", () => {
    device.reducedMotion = true;
    const element = renderAtTop(belowTheFold);
    expect(element.className).toBe("mt-8");
    expect(intersection.watching(element)).toHaveLength(0);
  });

  it("stays as the server rendered it in a browser without IntersectionObserver", () => {
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
    try {
      expect(renderAtTop(belowTheFold).className).toBe("mt-8");
    } finally {
      Object.assign(globalThis, { IntersectionObserver: intersection.Observer });
    }
  });

  it("stops watching when it is removed before it was seen", () => {
    const element = renderAtTop(belowTheFold);
    expect(intersection.watching(element)).toHaveLength(1);

    unmount();
    expect(intersection.watching(element)).toHaveLength(0);
  });
});

describe("CopyButton", () => {
  const command = "npm install @lightbird/core";
  const button = () => container.querySelector("button") as HTMLButtonElement;
  const status = () => container.querySelector('[role="status"]') as HTMLElement;
  const press = () => act(async () => button().click());
  const wait = (milliseconds: number) => act(() => jest.advanceTimersByTime(milliseconds));
  const giveClipboard = (writeText: (text: string) => Promise<void>) =>
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("copies the text, confirms on the button and to screen readers, then returns to its caption", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    giveClipboard(writeText);
    render(<CopyButton text={command} />);
    expect(status().textContent).toBe("");

    await press();
    expect(writeText).toHaveBeenCalledWith(command);
    expect(button().textContent).toBe("Copied");
    expect(status().textContent).toBe("Copied to the clipboard.");

    wait(1599);
    expect(button().textContent).toBe("Copied");

    wait(1);
    expect(button().textContent).toBe("Copy");
    expect(status().textContent).toBe("");
  });

  it.each([
    ["the browser refuses", () => giveClipboard(() => Promise.reject(new DOMException("Denied", "NotAllowedError")))],
    ["the page has no clipboard, as on an insecure origin", () => undefined],
  ])("says the text was not copied when %s", async (_, arrange) => {
    arrange();
    render(<CopyButton text={command} />);

    await press();
    expect(button().textContent).toBe("Not copied");
    expect(status().textContent).toBe("Copying is blocked here. Select the text to copy it.");

    wait(1600);
    expect(button().textContent).toBe("Copy");
    expect(status().textContent).toBe("");
  });

  it("is named by its label only while idle, so the outcome on the button is what gets read", async () => {
    giveClipboard(() => Promise.resolve());
    render(<CopyButton text={command} label="Copy install command" />);
    expect(button().getAttribute("aria-label")).toBe("Copy install command");

    await press();
    expect(button().hasAttribute("aria-label")).toBe(false);
    expect(button().textContent).toBe("Copied");

    wait(1600);
    expect(button().getAttribute("aria-label")).toBe("Copy install command");
  });

  it("restarts the countdown when the text is copied again", async () => {
    giveClipboard(() => Promise.resolve());
    render(<CopyButton text={command} />);

    await press();
    wait(1000);
    await press();
    wait(1000);
    expect(button().textContent).toBe("Copied");

    wait(600);
    expect(button().textContent).toBe("Copy");
  });

  it("leaves no countdown running when it is removed", async () => {
    giveClipboard(() => Promise.resolve());
    render(<CopyButton text={command} />);

    await press();
    expect(jest.getTimerCount()).toBe(1);

    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("CardSpotlight", () => {
  /** A card 100px from the left edge and 40px from the top, with a paragraph inside it. */
  const addCard = () => {
    const card = document.body.appendChild(document.createElement("div"));
    card.className = "surface-card";
    card.appendChild(document.createElement("p"));
    jest.spyOn(card, "getBoundingClientRect").mockReturnValue({ left: 100, top: 40 } as DOMRect);
    return card;
  };
  const movePointerOver = (target: Element, clientX: number, clientY: number) =>
    target.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX, clientY }));
  const spot = (card: HTMLElement) => [card.style.getPropertyValue("--spot-x"), card.style.getPropertyValue("--spot-y")];

  it("points the highlight of a card at the pointer, wherever inside the card the pointer is", () => {
    render(<CardSpotlight />);
    const card = addCard();

    movePointerOver(card.firstElementChild as Element, 160, 70);
    expect(spot(card)).toEqual(["60px", "30px"]);
  });

  it("ignores the pointer away from a card", () => {
    render(<CardSpotlight />);
    const card = addCard();

    movePointerOver(document.body, 160, 70);
    expect(spot(card)).toEqual(["", ""]);
  });

  it.each([
    ["on a touch screen", { hover: false }],
    ["under reduced motion", { reducedMotion: true }],
  ])("leaves the highlight at rest %s", (_, setting) => {
    Object.assign(device, setting);
    render(<CardSpotlight />);
    const card = addCard();

    movePointerOver(card, 160, 70);
    expect(spot(card)).toEqual(["", ""]);
  });

  it("stops following the pointer when it is removed", () => {
    render(<CardSpotlight />);
    const card = addCard();
    unmount();

    movePointerOver(card, 160, 70);
    expect(spot(card)).toEqual(["", ""]);
  });
});
