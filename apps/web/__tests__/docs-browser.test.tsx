/**
 * @jest-environment jsdom
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DocsNav } from "../src/app/docs/docs-nav";
import { InstallTabs } from "../src/app/docs/install-tabs";
import { tocIds } from "../src/components/docs/toc";

// These tests run the documentation's two interactive pieces in a document. jsdom lays
// nothing out and paints no frames, so the tests play the browser's part: they say where
// each section sits, how big each tab is, and when a frame is due.

const frames: FrameRequestCallback[] = [];
const resizeCallbacks: Array<() => void> = [];

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    constructor(private readonly notify: () => void) {}
    observe() {
      resizeCallbacks.push(this.notify);
    }
    disconnect() {
      resizeCallbacks.splice(resizeCallbacks.indexOf(this.notify), 1);
    }
  },
});

/** The height anchors scroll to: the root's scroll padding, which clears the site navigation. */
const SCROLL_PADDING = 96;
const VIEWPORT_HEIGHT = 768;

let container: HTMLElement;
let root: Root;
const render = (element: ReactElement) => act(() => root.render(element));
const nextFrame = () => act(() => frames.splice(0).forEach((frame) => frame(0)));

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  jest.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
  jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => frames.splice(0));
  const realStyle = window.getComputedStyle.bind(window);
  jest.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) =>
    element === document.documentElement
      ? ({ scrollPaddingTop: `${SCROLL_PADDING}px` } as CSSStyleDeclaration)
      : realStyle(element, pseudo),
  );
  Object.assign(window, { innerHeight: VIEWPORT_HEIGHT });
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  frames.length = 0;
  jest.restoreAllMocks();
});

describe("DocsNav", () => {
  /** Put the page's sections in the document, a screen apart, with the page scrolled by `scrolled`. */
  const layOutSections = (scrolled = 0) => {
    const position = { scrolled };
    tocIds.forEach((id, index) => {
      const section = document.body.appendChild(document.createElement("section"));
      section.id = id;
      section.getBoundingClientRect = () => {
        const top = 112 + index * 1000 - position.scrolled;
        return { top, bottom: top + 900 } as DOMRect;
      };
    });
    return {
      scrollTo(distance: number) {
        position.scrolled = distance;
        act(() => void window.dispatchEvent(new Event("scroll")));
        nextFrame();
      },
    };
  };
  const nav = () => container.querySelector("nav") as HTMLElement;
  const toggle = () => container.querySelector("button") as HTMLButtonElement;
  const links = () => [...container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
  const link = (label: string) => links().find(({ textContent }) => textContent === label) as HTMLAnchorElement;
  const current = () => [...container.querySelectorAll("[aria-current]")].map((item) => item.textContent);
  const list = () => document.getElementById(toggle().getAttribute("aria-controls") as string) as HTMLElement;
  // On a narrow screen these classes take the list, or the whole control, off the screen.
  const isOpen = () => toggle().getAttribute("aria-expanded") === "true" && !list().classList.contains("max-lg:hidden");
  const isParked = () => nav().classList.contains("max-lg:invisible");
  const click = (element: HTMLElement) => act(() => element.click());
  const press = (key: string) => act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

  it("is a navigation landmark named “On this page” that lists every section", () => {
    render(<DocsNav />);
    expect(document.getElementById(nav().getAttribute("aria-labelledby") as string)?.textContent).toBe("On this page");
    expect(links().map((item) => item.getAttribute("href"))).toEqual(tocIds.map((id) => `#${id}`));
  });

  describe("marking the section being read", () => {
    it("starts with the overview", () => {
      layOutSections();
      render(<DocsNav />);
      expect(current()).toEqual(["Overview"]);
      expect(link("Overview").getAttribute("aria-current")).toBe("location");
    });

    it("marks the section the page was opened at", () => {
      // Opened at #install: the browser has already scrolled it to the scroll padding.
      layOutSections(112 + 2000 - SCROLL_PADDING);
      render(<DocsNav />);
      expect(current()).toEqual(["Installation"]);
    });

    it("follows the page as it scrolls, one section at a time", () => {
      const page = layOutSections();
      render(<DocsNav />);

      page.scrollTo(112 + 1000 - SCROLL_PADDING);
      expect(current()).toEqual(["Features"]);

      page.scrollTo(112 + 4000 - SCROLL_PADDING);
      expect(current()).toEqual(["API Reference"]);

      page.scrollTo(112 + 5000 - SCROLL_PADDING);
      expect(current()).toEqual(["Core"]);

      page.scrollTo(0);
      expect(current()).toEqual(["Overview"]);
    });

    it("counts a section that stopped a hair short of the line, but not one still on its way", () => {
      const page = layOutSections();
      render(<DocsNav />);

      page.scrollTo(112 + 2000 - SCROLL_PADDING - 3);
      expect(current()).toEqual(["Installation"]);

      page.scrollTo(112 + 2000 - SCROLL_PADDING - 40);
      expect(current()).toEqual(["Features"]);
    });

    it("measures once a frame however many scroll events arrive", () => {
      const page = layOutSections();
      render(<DocsNav />);
      const measured = jest.spyOn(document.getElementById("overview") as HTMLElement, "getBoundingClientRect");

      act(() => {
        for (let event = 0; event < 5; event++) window.dispatchEvent(new Event("scroll"));
      });
      expect(frames).toHaveLength(1);
      nextFrame();
      expect(measured).toHaveBeenCalledTimes(1);

      page.scrollTo(300);
      expect(measured).toHaveBeenCalledTimes(2);
    });

    it("measures again when the window is resized", () => {
      layOutSections();
      render(<DocsNav />);
      expect(current()).toEqual(["Overview"]);

      // A narrower window makes everything above taller: Features is pushed away, Overview stays.
      const features = document.getElementById("features") as HTMLElement;
      const overview = document.getElementById("overview") as HTMLElement;
      overview.getBoundingClientRect = () => ({ top: -500, bottom: 90 }) as DOMRect;
      features.getBoundingClientRect = () => ({ top: 90, bottom: 990 }) as DOMRect;
      act(() => void window.dispatchEvent(new Event("resize")));
      nextFrame();
      expect(current()).toEqual(["Features"]);
    });

    it("stops listening when it is removed", () => {
      layOutSections();
      render(<DocsNav />);
      const measured = jest.spyOn(document.getElementById("overview") as HTMLElement, "getBoundingClientRect");
      act(() => root.unmount());

      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
      frames.splice(0).forEach((frame) => frame(0));
      expect(measured).not.toHaveBeenCalled();
      root = createRoot(container);
    });
  });

  describe("keeping the section being read in view where the list scrolls on its own", () => {
    /** Give a box the size layout would have given it: how much shows, and how tall its content is. */
    const layOutScroller = (element: HTMLElement, box: { top: number; height: number; contentHeight: number }) => {
      Object.defineProperties(element, {
        clientHeight: { configurable: true, value: box.height },
        scrollHeight: { configurable: true, value: box.contentHeight },
      });
      element.getBoundingClientRect = () => ({ top: box.top, bottom: box.top + box.height }) as DOMRect;
    };
    /** Put the links in rows of 44px, 2px apart, under a 30px title. They move as `scroller` scrolls. */
    const layOutLinks = (scroller: HTMLElement, scrollerTop: number) =>
      links().forEach((item, index) => {
        item.getBoundingClientRect = () => {
          const top = scrollerTop + 30 + index * 46 - scroller.scrollTop;
          return { top, bottom: top + 44 } as DOMRect;
        };
      });

    it("scrolls a rail too tall for the screen to the section, and back again", () => {
      const page = layOutSections();
      render(<DocsNav />);
      layOutScroller(nav(), { top: 96, height: 360, contentHeight: 580 });
      layOutLinks(nav(), 96);

      // React Hooks is the eighth link: it ends 396px down a rail that shows 360px.
      page.scrollTo(112 + 7000 - SCROLL_PADDING);
      expect(current()).toEqual(["React Hooks"]);
      expect(nav().scrollTop).toBe(396 + 44 - 360);

      // Back a section: Subtitle Search still shows, so the rail stays where it is.
      page.scrollTo(112 + 6000 - SCROLL_PADDING);
      expect(current()).toEqual(["Subtitle Search"]);
      expect(nav().scrollTop).toBe(80);

      page.scrollTo(0);
      expect(current()).toEqual(["Overview"]);
      expect(nav().scrollTop).toBe(0);
    });

    it("leaves a rail that shows every link alone", () => {
      const page = layOutSections();
      render(<DocsNav />);
      layOutScroller(nav(), { top: 96, height: 580, contentHeight: 580 });
      layOutLinks(nav(), 96);
      const scrolled = jest.fn();
      Object.defineProperty(nav(), "scrollTop", { configurable: true, get: () => 0, set: scrolled });

      page.scrollTo(112 + 11000 - SCROLL_PADDING);
      expect(current()).toEqual(["Browser Support"]);
      expect(scrolled).not.toHaveBeenCalled();
    });

    it("opens the narrow-screen list at the section being read", () => {
      // Opened at #bundle-size, the eleventh link.
      layOutSections(112 + 10000 - SCROLL_PADDING);
      render(<DocsNav />);
      layOutScroller(list(), { top: 300, height: 200, contentHeight: 580 });
      layOutLinks(list(), 300);
      expect(list().scrollTop).toBe(0);

      click(toggle());
      expect(current()).toEqual(["Bundle Size"]);
      expect(list().scrollTop).toBe(30 + 10 * 46 + 44 + 44 - 200);
    });
  });

  describe("the link to npm", () => {
    it("follows the list, outside the narrow-screen list of sections", () => {
      render(<DocsNav />);
      const link = nav().querySelector('a[href^="https://www.npmjs.com/"]') as HTMLAnchorElement;
      expect(link.textContent).toBe("@lightbird/core on npm↗ (opens in a new tab)");
      expect(link.target).toBe("_blank");
      expect(link.parentElement?.classList.contains("max-lg:hidden")).toBe(true);
    });
  });

  describe("the narrow-screen list", () => {
    it("starts closed and opens and closes from its button", () => {
      render(<DocsNav />);
      expect(toggle().textContent).toBe("On this page");
      expect(isOpen()).toBe(false);
      expect(list().classList.contains("max-lg:hidden")).toBe(true);

      click(toggle());
      expect(isOpen()).toBe(true);

      click(toggle());
      expect(isOpen()).toBe(false);
    });

    it("closes when a section is chosen", () => {
      render(<DocsNav />);
      click(toggle());
      click(link("React Hooks"));
      expect(isOpen()).toBe(false);
    });

    it("closes on Escape and hands focus back to the button", () => {
      render(<DocsNav />);
      click(toggle());
      act(() => link("Features").focus());

      press("Escape");
      expect(isOpen()).toBe(false);
      expect(document.activeElement).toBe(toggle());
    });

    it("leaves other keys alone, and Escape alone while it is closed", () => {
      render(<DocsNav />);
      const outside = document.body.appendChild(document.createElement("button"));
      outside.focus();
      press("Escape");
      expect(document.activeElement).toBe(outside);

      click(toggle());
      press("ArrowDown");
      expect(isOpen()).toBe(true);
    });

    it("closes on a press anywhere outside it, and stays open for a press inside", () => {
      render(<DocsNav />);
      const outside = document.body.appendChild(document.createElement("p"));
      const pressOn = (target: Element) => act(() => void target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
      click(toggle());

      pressOn(list());
      expect(isOpen()).toBe(true);

      pressOn(outside);
      expect(isOpen()).toBe(false);
    });

    it("closes when focus moves on to the page, and stays open while focus moves within it", () => {
      render(<DocsNav />);
      const outside = document.body.appendChild(document.createElement("button"));
      const moveFocus = (from: HTMLElement, to: HTMLElement) =>
        act(() => void from.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: to })));
      click(toggle());

      moveFocus(toggle(), link("Overview"));
      moveFocus(link("Overview"), link("Features"));
      expect(isOpen()).toBe(true);

      moveFocus(link("Browser Support"), outside);
      expect(isOpen()).toBe(false);
    });

    it("stays open when focus is merely dropped, as a press on the list's padding does", () => {
      render(<DocsNav />);
      click(toggle());
      act(() => void toggle().dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null })));
      expect(isOpen()).toBe(true);
    });

    it("steps aside, closing the list, once the documentation ends above the bottom of the screen", () => {
      const page = layOutSections();
      render(<DocsNav />);
      click(toggle());
      expect(isParked()).toBe(false);

      // The last section starts at 112 + 11000 and is 900 tall.
      page.scrollTo(112 + 11000 + 900 - VIEWPORT_HEIGHT + 1);
      expect(isParked()).toBe(true);
      expect(isOpen()).toBe(false);

      page.scrollTo(112 + 11000 + 900 - VIEWPORT_HEIGHT - 1);
      expect(isParked()).toBe(false);
      expect(isOpen()).toBe(false);
    });
  });
});

describe("InstallTabs", () => {
  const tabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const tab = (label: string) => tabs().find(({ textContent }) => textContent === label) as HTMLButtonElement;
  const selected = () => tabs().filter((item) => item.getAttribute("aria-selected") === "true").map((item) => item.textContent);
  const shownPanels = () =>
    [...container.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter((panel) => !panel.hidden).map((panel) => panel.id);
  const pill = () => container.querySelector('[role="tablist"] > span') as HTMLElement;
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    act(() => void document.activeElement?.dispatchEvent(event));
    return event;
  };
  /** Give a tab the box that layout would have given it. */
  const layOut = (element: HTMLElement, box: { left: number; top: number; width: number; height: number }) =>
    Object.defineProperties(element, {
      offsetLeft: { configurable: true, value: box.left },
      offsetTop: { configurable: true, value: box.top },
      offsetWidth: { configurable: true, value: box.width },
      offsetHeight: { configurable: true, value: box.height },
    });

  it("shows the first target and keeps only its tab in the Tab order", () => {
    render(<InstallTabs />);
    expect(selected()).toEqual(["React UI"]);
    expect(shownPanels()).toEqual(["install-panel-react-ui"]);
    expect(tabs().map((item) => item.tabIndex)).toEqual([0, -1, -1]);
  });

  it("shows a target when its tab is clicked", () => {
    render(<InstallTabs />);
    act(() => tab("Vanilla JS").click());
    expect(selected()).toEqual(["Vanilla JS"]);
    expect(shownPanels()).toEqual(["install-panel-vanilla-js"]);
    expect(tabs().map((item) => item.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("moves selection and focus together with the arrow keys, wrapping at the ends", () => {
    render(<InstallTabs />);
    act(() => tab("React UI").focus());

    press("ArrowRight");
    expect(selected()).toEqual(["Headless React"]);
    expect(document.activeElement).toBe(tab("Headless React"));
    expect(shownPanels()).toEqual(["install-panel-headless-react"]);

    press("ArrowRight");
    press("ArrowRight");
    expect(selected()).toEqual(["React UI"]);
    expect(document.activeElement).toBe(tab("React UI"));

    press("ArrowLeft");
    expect(selected()).toEqual(["Vanilla JS"]);
    expect(document.activeElement).toBe(tab("Vanilla JS"));
  });

  it("jumps to the ends with Home and End", () => {
    render(<InstallTabs />);
    act(() => tab("React UI").focus());

    press("End");
    expect(selected()).toEqual(["Vanilla JS"]);

    press("Home");
    expect(selected()).toEqual(["React UI"]);
    expect(document.activeElement).toBe(tab("React UI"));
  });

  it("keeps the keys it handles from scrolling the page, and leaves the rest to the browser", () => {
    render(<InstallTabs />);
    act(() => tab("React UI").focus());

    expect(press("End").defaultPrevented).toBe(true);
    expect(press("ArrowLeft").defaultPrevented).toBe(true);
    expect(press("ArrowDown").defaultPrevented).toBe(false);
    expect(press("Tab").defaultPrevented).toBe(false);
    expect(selected()).toEqual(["Headless React"]);
  });

  it("lays the highlight over the selected tab and follows the selection", () => {
    render(<InstallTabs />);
    layOut(tab("React UI"), { left: 3, top: 3, width: 80, height: 44 });
    layOut(tab("Headless React"), { left: 83, top: 3, width: 122, height: 44 });
    act(() => resizeCallbacks.forEach((notify) => notify()));
    expect(pill().dataset.placed).toBe("");
    expect(pill().style).toMatchObject({ width: "80px", height: "44px", transform: "translate(3px, 3px)" });
    // A highlight that has just appeared, or that follows a resize, does not slide.
    expect(pill().style.transitionDuration).toBe("0s");

    act(() => tab("Headless React").click());
    expect(pill().style).toMatchObject({ width: "122px", height: "44px", transform: "translate(83px, 3px)" });
    expect(pill().style.transitionDuration).toBe("");
  });

  it("follows a tab that has wrapped onto a second row, as with enlarged text", () => {
    render(<InstallTabs />);
    expect(container.querySelector('[role="tablist"]')?.classList.contains("flex-wrap")).toBe(true);
    layOut(tab("React UI"), { left: 3, top: 3, width: 150, height: 88 });
    layOut(tab("Vanilla JS"), { left: 3, top: 91, width: 300, height: 88 });

    act(() => tab("Vanilla JS").click());
    expect(pill().style).toMatchObject({ width: "300px", height: "88px", transform: "translate(3px, 91px)" });
  });

  it("stops following the tab row's size when it is removed", () => {
    render(<InstallTabs />);
    expect(resizeCallbacks).toHaveLength(1);
    act(() => root.unmount());
    expect(resizeCallbacks).toHaveLength(0);
    root = createRoot(container);
  });
});
