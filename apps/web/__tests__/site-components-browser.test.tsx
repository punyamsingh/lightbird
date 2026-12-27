/**
 * @jest-environment jsdom
 */
import { act } from "react";
import { BrandLockup } from "../src/components/brand-lockup";
import { CardSpotlight } from "../src/components/card-spotlight";
import { CopyButton } from "../src/components/copy-button";
import { Reveal } from "../src/components/reveal";
import { SiteNav } from "../src/components/site-nav";
import { ABOUT_SECTION_ID } from "../src/lib/site-nav";
import { intersection, layOut, mountPoint, resize, resizing, setOnScreen } from "../test-utils/browser";

// These tests run the components in a document, for what they do once their scripts are
// running: observers, measurements, timers and the clipboard. jsdom lays nothing out and
// has no observers or media queries, so the tests play the browser's part.

let mockPathname = "/";
const mockPrefetch = jest.fn();
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname, useRouter: () => ({ prefetch: mockPrefetch }) }));
// The router's link needs a running application; a plain anchor stands in for it. It notes
// what the link was told about fetching its page ahead of a click.
jest.mock("next/link", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  return {
    __esModule: true,
    default: ({ prefetch, ...props }: { prefetch?: boolean | null }) =>
      createElement("a", { ...props, "data-prefetch": String(prefetch) }),
  };
});

// The device the tests pretend to run on. A media query that is not listed here throws,
// so a component that starts asking a new one does not go unnoticed.
const device = { hover: true, reducedMotion: false };
const mediaQueries: Record<string, () => boolean> = {
  "(prefers-reduced-motion: reduce)": () => device.reducedMotion,
  "(hover: hover) and (prefers-reduced-motion: no-preference)": () => device.hover && !device.reducedMotion,
};

Object.assign(globalThis, {
  IntersectionObserver: intersection.Observer,
  ResizeObserver: resizing.Observer,
  matchMedia: (query: string) => ({ matches: mediaQueries[query]() }),
});

const { container, render, unmount } = mountPoint();
const { innerHeight } = window;

afterEach(() => {
  document.head.innerHTML = "";
  jest.restoreAllMocks();
  mockPrefetch.mockClear();
  Object.assign(device, { hover: true, reducedMotion: false });
  Object.assign(window, { scrollY: 0, innerHeight });
  // Back to a page with no height, which is all jsdom knows.
  Reflect.deleteProperty(document.documentElement, "scrollHeight");
});

describe("BrandLockup as a link", () => {
  const home = () => container.querySelector("a") as HTMLAnchorElement;

  it("does not fetch the home page for being in view", () => {
    render(<BrandLockup href="/" />);
    expect(home().dataset.prefetch).toBe("false");
  });

  it("lets the router fetch the home page once the pointer reaches the link", () => {
    render(<BrandLockup href="/" />);
    // React hears a pointer entering an element as the pointer leaving the one before it.
    act(() => {
      document.body.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: home() }));
      home().dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body }));
    });
    expect(home().dataset.prefetch).toBe("null");
  });

  it("lets the router fetch the home page once the keyboard reaches the link", () => {
    render(<BrandLockup href="/" />);
    act(() => home().focus());
    expect(home().dataset.prefetch).toBe("null");
  });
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
  const scrollTo = (scrollY: number) =>
    act(() => {
      Object.assign(window, { scrollY });
      window.dispatchEvent(new Event("scroll"));
    });
  /** Say how tall the page and the window are. A resize is how the browser reports either. */
  const layOutPage = (scrollHeight: number, windowHeight: number) =>
    act(() => {
      Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: scrollHeight });
      Object.assign(window, { innerHeight: windowHeight });
      window.dispatchEvent(new Event("resize"));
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

  it("makes About the current item at the end of the page, where a tall window keeps its section in the lower half", () => {
    const about = addAboutSection();
    layOutPage(3000, 1920);
    renderAt("/");
    setOnScreen(about, false);
    expect(current()).toEqual([["Home", "page"]]);

    scrollTo(1080);
    expect(current()).toEqual([["About", "location"]]);
    // One observer on the section, as before: the end of the page is read from the scroll.
    expect(intersection.watching(about)).toHaveLength(1);

    scrollTo(1000);
    expect(current()).toEqual([["Home", "page"]]);
  });

  it("notices the end of the page when the window grows to reach it", () => {
    addAboutSection();
    layOutPage(3000, 1000);
    renderAt("/");
    scrollTo(1080);
    expect(current()).toEqual([["Home", "page"]]);

    layOutPage(3000, 1920);
    expect(current()).toEqual([["About", "location"]]);
  });

  it("keeps Home current on a home page too short to scroll, which is at its end from the start", () => {
    const about = addAboutSection();
    layOutPage(700, 768);
    renderAt("/");
    setOnScreen(about, false);
    scrollTo(0);
    expect(current()).toEqual([["Home", "page"]]);
  });

  it("stops measuring the page when the visitor leaves the home page", () => {
    addAboutSection();
    layOutPage(3000, 1920);
    renderAt("/");
    scrollTo(1080);
    expect(current()).toEqual([["About", "location"]]);

    renderAt("/docs");
    const measured = jest.fn(() => 3000);
    Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, get: measured });
    scrollTo(1000);
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(measured).not.toHaveBeenCalled();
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

  describe("where the stylesheet already gives the height of one row", () => {
    const page = document.documentElement.style;
    const measure = (nav: HTMLElement, height: number) => {
      jest.spyOn(nav, "getBoundingClientRect").mockReturnValue({ height } as DOMRect);
      resize(nav);
    };
    beforeEach(() => {
      document.head.appendChild(document.createElement("style")).textContent = ":root { --island-height: 54px; }";
    });

    it("writes nothing while the island is that tall", () => {
      const nav = renderAt("/docs");
      const written = jest.spyOn(page, "setProperty");

      measure(nav, 54);
      // A device pixel of rounding is not a different height.
      measure(nav, 54.2);

      expect(written).not.toHaveBeenCalled();
      expect(page.getPropertyValue("--island-height")).toBe("");
    });

    it("writes the height of an island that wraps, and takes it back when the island is one row again", () => {
      const nav = renderAt("/docs");

      measure(nav, 110);
      expect(page.getPropertyValue("--island-height")).toBe("110px");
      expect(getComputedStyle(document.documentElement).getPropertyValue("--island-height")).toBe("110px");

      measure(nav, 54);
      expect(page.getPropertyValue("--island-height")).toBe("");
    });

    it("leaves a height it has already written alone", () => {
      const nav = renderAt("/docs");
      measure(nav, 110);
      const written = jest.spyOn(page, "setProperty");
      const removed = jest.spyOn(page, "removeProperty");

      measure(nav, 110);

      expect(written).not.toHaveBeenCalled();
      expect(removed).not.toHaveBeenCalled();
    });
  });

  it("fetches no page for being in view: every link waits for the visitor to reach for it", () => {
    renderAt("/docs");
    const links = [...container.querySelectorAll("a")];

    expect(links.map((item) => item.dataset.prefetch)).toEqual(["false", "false", "false", "false"]);
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  it("fetches a page when the pointer reaches its link", () => {
    renderAt("/docs");
    // React hears a pointer entering an element as the pointer leaving the one before it.
    act(() => {
      document.body.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: link("Playground") }));
      link("Playground").dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body }));
    });

    expect(mockPrefetch.mock.calls).toEqual([["/playground"]]);
  });

  it("fetches a page when the keyboard reaches its link", () => {
    renderAt("/docs");
    act(() => link("About").focus());

    expect(mockPrefetch.mock.calls).toEqual([["/#about"]]);
  });

  it("tightens once the page has scrolled, and relaxes back at the top", () => {
    const nav = renderAt("/docs");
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
