/**
 * @jest-environment jsdom
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HomeStage } from "../src/components/home/home-stage";
import { IntegrationTabs } from "../src/components/home/integration-tabs";
import { integrations } from "../src/components/home/integrations";
import { QualityLadder } from "../src/components/home/quality-ladder";
import { ShortcutKeycaps } from "../src/components/home/shortcut-keycaps";
import { TOUCH_ONLY } from "../src/components/home/stage-focus";
import { SubtitleSyncDemo } from "../src/components/home/subtitle-sync-demo";

// These tests run the interactive parts of the home page in a document. jsdom lays nothing
// out and has no observers or media queries, so the tests play the browser's part. The
// player is stood in for by a stub that holds a video element and reports its current item
// like the real one does.

type PlayerProps = {
  emptyStateIcon: ReactElement;
  emptyStateTitle: ReactElement;
  emptyStateDescription: string;
  emptyStateHint: ReactElement;
  hideEmptyPlaylist: boolean;
  onCurrentItemChange: (item: { name: string } | null) => void;
};
let mockPlayer: PlayerProps | undefined;
jest.mock(
  "@lightbird/player-react",
  () => {
    const { createElement } = jest.requireActual<typeof import("react")>("react");
    return {
      LightBirdPlayer: (props: PlayerProps) => {
        mockPlayer = props;
        return createElement(
          "div",
          { "data-testid": "player" },
          createElement("video"),
          props.emptyStateIcon,
          props.emptyStateTitle,
          props.emptyStateHint,
        );
      },
      PlayerErrorBoundary: ({ children }: { children: unknown }) => children,
    };
  },
  { virtual: true },
);
jest.mock("next/image", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  return { __esModule: true, default: ({ alt }: { alt: string }) => createElement("img", { alt }) };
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
const device = { reducedMotion: false, touchOnly: false };
const pointerWatchers = new Set<() => void>();

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  IntersectionObserver: intersection.Observer,
  ResizeObserver: resizing.Observer,
  matchMedia: (query: string) => {
    if (query === "(prefers-reduced-motion: reduce)") return { matches: device.reducedMotion };
    if (query !== TOUCH_ONLY) throw new Error(`Unexpected media query: ${query}`);
    return {
      matches: device.touchOnly,
      addEventListener: (_: "change", listener: () => void) => pointerWatchers.add(listener),
      removeEventListener: (_: "change", listener: () => void) => pointerWatchers.delete(listener),
    };
  },
});

/** Swap the device's pointer for a finger or back, and tell whoever follows the media query. */
function setTouchOnly(touchOnly: boolean) {
  act(() => {
    device.touchOnly = touchOnly;
    for (const notify of pointerWatchers) notify();
  });
}

/** Tell whoever watches `target` how much of it is on screen. */
function setVisible(target: Element, intersectionRatio: number) {
  act(() => {
    for (const observer of intersection.watching(target)) {
      observer.notify(
        [{ target, intersectionRatio, isIntersecting: intersectionRatio > 0 } as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    }
  });
}

let container: HTMLElement;
let root: Root;
const render = (element: ReactElement) => act(() => root.render(element));
const one = <T extends Element = HTMLElement>(selector: string) => {
  const found = container.querySelector<T>(selector);
  if (!found) throw new Error(`Nothing matches ${selector}`);
  return found;
};
const click = (element: Element) => act(() => (element as HTMLElement).click());
const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });

beforeEach(() => {
  jest.useFakeTimers();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  delete document.documentElement.dataset.focusMode;
  device.reducedMotion = false;
  device.touchOnly = false;
  mockPlayer = undefined;
  jest.useRealTimers();
});

describe("HomeStage", () => {
  const stage = () => one('section[aria-label="Online video player"]');
  const focusMode = () => document.documentElement.dataset.focusMode;
  const open = () => act(() => mockPlayer?.onCurrentItemChange({ name: "movie.mkv" }));
  const close = () => act(() => mockPlayer?.onCurrentItemChange(null));
  /** Have the player's video report a change of playback, as a real one does: without bubbling. */
  const report = (event: "play" | "pause" | "ended", state: { paused: boolean; ended?: boolean }) =>
    act(() => {
      const video = one<HTMLVideoElement>("video");
      Object.defineProperty(video, "paused", { configurable: true, value: state.paused });
      Object.defineProperty(video, "ended", { configurable: true, value: state.ended ?? false });
      video.dispatchEvent(new Event(event));
    });

  it("hands the hero to the player's empty state, and hides the empty playlist", () => {
    render(<HomeStage />);
    expect(mockPlayer?.hideEmptyPlaylist).toBe(true);
    expect(mockPlayer?.emptyStateDescription).toContain("Local files stay on your device.");
    expect(stage().querySelector("[data-scene-keeper]")).not.toBeNull();
    expect(stage().textContent).toContain("Drop in a video.");
    expect(stage().querySelector('a[href="#about-lightbird"]')?.textContent).toBe("What is LightBird");
  });

  it("leaves the page alone while no video is open", () => {
    render(<HomeStage />);
    setVisible(stage(), 1);
    expect(focusMode()).toBeUndefined();
  });

  it("turns focus mode on when a video opens, and off when it is closed", () => {
    render(<HomeStage />);
    open();
    expect(focusMode()).toBe("true");
    close();
    expect(focusMode()).toBeUndefined();
  });

  it("gives the page back once less than half of the stage is on screen, and takes it again on the way up", () => {
    render(<HomeStage />);
    open();
    setVisible(stage(), 0.4);
    expect(focusMode()).toBeUndefined();
    setVisible(stage(), 0);
    expect(focusMode()).toBeUndefined();
    setVisible(stage(), 0.6);
    expect(focusMode()).toBe("true");
  });

  it("does not turn focus mode on for a video that opens while the stage is out of view", () => {
    render(<HomeStage />);
    setVisible(stage(), 0);
    open();
    expect(focusMode()).toBeUndefined();
  });

  it("keeps the page for a paused video where a mouse can scroll past it", () => {
    render(<HomeStage />);
    open();
    report("play", { paused: false });
    report("pause", { paused: true });
    expect(focusMode()).toBe("true");
  });

  it("on a touch screen, takes the page only while the video plays", () => {
    device.touchOnly = true;
    render(<HomeStage />);
    open();
    expect(focusMode()).toBeUndefined();
    report("play", { paused: false });
    expect(focusMode()).toBe("true");
    report("pause", { paused: true });
    expect(focusMode()).toBeUndefined();
    report("play", { paused: false });
    expect(focusMode()).toBe("true");
    // A video that has run to its end is no longer paused, and not playing either.
    report("ended", { paused: false, ended: true });
    expect(focusMode()).toBeUndefined();
  });

  it("follows the device when its pointer changes", () => {
    render(<HomeStage />);
    open();
    expect(focusMode()).toBe("true");
    setTouchOnly(true);
    expect(focusMode()).toBeUndefined();
    setTouchOnly(false);
    expect(focusMode()).toBe("true");
  });

  it("turns focus mode off when the page is left with a video open", () => {
    render(<HomeStage />);
    open();
    expect(focusMode()).toBe("true");
    act(() => root.unmount());
    expect(focusMode()).toBeUndefined();
    root = createRoot(container);
  });

  it("plays the hero's entrance until the first video, and not again after it is closed", () => {
    render(<HomeStage />);
    expect(stage().hasAttribute("data-entrance")).toBe(true);
    open();
    close();
    expect(stage().hasAttribute("data-entrance")).toBe(false);
  });

  it("marks the stage while it is off screen, which holds its animations", () => {
    render(<HomeStage />);
    expect(stage().hasAttribute("data-offscreen")).toBe(false);
    setVisible(stage(), 0);
    expect(stage().hasAttribute("data-offscreen")).toBe(true);
    setVisible(stage(), 0.2);
    expect(stage().hasAttribute("data-offscreen")).toBe(false);
  });
});

describe("IntegrationTabs", () => {
  const tabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const panels = () => [...container.querySelectorAll<HTMLElement>('[role="tabpanel"]')];
  const selected = () => tabs().map((tab) => tab.getAttribute("aria-selected"));
  const showing = () => panels().map((panel) => !panel.hidden);

  it("is a named tab list with one tab per integration, the first one selected", () => {
    render(<IntegrationTabs />);
    expect(one('[role="tablist"]').getAttribute("aria-label")).toBe("Integration");
    expect(tabs().map(({ textContent }) => textContent)).toEqual(integrations.map(({ label }) => label));
    expect(selected()).toEqual(["true", "false", "false"]);
    expect(showing()).toEqual([true, false, false]);
  });

  it("ties every tab to its panel, both ways", () => {
    render(<IntegrationTabs />);
    tabs().forEach((tab, index) => {
      expect(tab.getAttribute("aria-controls")).toBe(panels()[index].id);
      expect(panels()[index].getAttribute("aria-labelledby")).toBe(tab.id);
    });
  });

  it("keeps only the selected tab in the tab order", () => {
    render(<IntegrationTabs />);
    expect(tabs().map(({ tabIndex }) => tabIndex)).toEqual([0, -1, -1]);
    click(tabs()[2]);
    expect(tabs().map(({ tabIndex }) => tabIndex)).toEqual([-1, -1, 0]);
  });

  it("shows the clicked tab's install command and sample", () => {
    render(<IntegrationTabs />);
    click(tabs()[1]);
    expect(selected()).toEqual(["false", "true", "false"]);
    expect(showing()).toEqual([false, true, false]);
    expect(panels()[1].textContent).toContain("npm install @lightbird/player");
    expect(panels()[1].textContent).toContain("<lightbird-player");
  });

  it("moves with the arrow keys, selecting and focusing as it goes, and wraps around", () => {
    render(<IntegrationTabs />);
    tabs()[0].focus();
    press(tabs()[0], "ArrowRight");
    expect(selected()).toEqual(["false", "true", "false"]);
    expect(document.activeElement).toBe(tabs()[1]);
    press(tabs()[1], "ArrowRight");
    press(tabs()[2], "ArrowRight");
    expect(selected()).toEqual(["true", "false", "false"]);
    expect(document.activeElement).toBe(tabs()[0]);
    press(tabs()[0], "ArrowLeft");
    expect(selected()).toEqual(["false", "false", "true"]);
    expect(document.activeElement).toBe(tabs()[2]);
  });

  it("jumps to the ends with Home and End", () => {
    render(<IntegrationTabs />);
    press(tabs()[0], "End");
    expect(selected()).toEqual(["false", "false", "true"]);
    press(tabs()[2], "Home");
    expect(selected()).toEqual(["true", "false", "false"]);
  });

  it("leaves other keys to the browser", () => {
    render(<IntegrationTabs />);
    const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    act(() => void tabs()[0].dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
    expect(selected()).toEqual(["true", "false", "false"]);
  });

  it("shows each command after a prompt that is neither read out nor copied", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<IntegrationTabs />);
    const command = one<HTMLElement>('[role="tabpanel"]:not([hidden]) code');
    expect(command.textContent).toBe(`$ ${integrations[0].install}`);
    expect(command.querySelector('[aria-hidden="true"]')?.textContent).toBe("$ ");
    await act(async () => one<HTMLButtonElement>('button[aria-label="Copy React install command"]').click());
    expect(writeText).toHaveBeenCalledWith(integrations[0].install);
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("names both copy buttons of a panel after its integration", () => {
    render(<IntegrationTabs />);
    const names = [...panels()[0].querySelectorAll("button")].map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names.join(" | ")).toContain("Copy React install command");
    expect(names.join(" | ")).toContain("Copy React example");
  });
});

describe("SubtitleSyncDemo", () => {
  const button = (name: string) => one<HTMLButtonElement>(`button[aria-label="${name}"]`);
  const value = () => one("output").textContent;

  it("starts half a second late, in a named group", () => {
    render(<SubtitleSyncDemo />);
    expect(one('[role="group"]').getAttribute("aria-label")).toBe("Subtitle sync demo");
    expect(value()).toBe("+0.5s0.5 seconds later");
  });

  it("moves the offset half a second per press, either way", () => {
    render(<SubtitleSyncDemo />);
    click(button("Later"));
    expect(value()).toContain("+1.0s");
    click(button("Earlier"));
    click(button("Earlier"));
    expect(value()).toBe("0.0sIn sync");
    click(button("Earlier"));
    expect(value()).toContain("−0.5s");
    expect(value()).toContain("0.5 seconds earlier");
  });

  it("slides the caption with the offset", () => {
    render(<SubtitleSyncDemo />);
    const caption = [...container.querySelectorAll("p")].find(({ textContent }) => textContent === "Right on cue.") as HTMLElement;
    expect(caption.style.transform).toBe("translateX(0px)");
    click(button("Later"));
    expect(caption.style.transform).toBe("translateX(5px)");
    click(button("Earlier"));
    click(button("Earlier"));
    expect(caption.style.transform).toBe("translateX(-5px)");
  });

  it("stops at five seconds and says so, without taking the button out of the tab order", () => {
    render(<SubtitleSyncDemo />);
    for (let presses = 0; presses < 12; presses += 1) click(button("Later"));
    expect(value()).toContain("+5.0s");
    expect(button("Later").getAttribute("aria-disabled")).toBe("true");
    expect(button("Later").disabled).toBe(false);
    expect(button("Earlier").getAttribute("aria-disabled")).toBe("false");
  });
});

describe("ShortcutKeycaps", () => {
  const board = () => container.firstElementChild as HTMLElement;
  const lit = () => [...container.querySelectorAll("kbd")].filter(({ className }) => className.includes("border-link")).map(({ textContent }) => textContent);

  it("is decoration: the player's own help lists the shortcuts", () => {
    render(<ShortcutKeycaps />);
    expect(board().getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll("kbd")).toHaveLength(6);
  });

  it("lights a keycap when its key goes down, and lets go a moment later", () => {
    render(<ShortcutKeycaps />);
    press(document.body, "f");
    expect(lit()).toEqual(["F"]);
    act(() => void jest.advanceTimersByTime(250));
    expect(lit()).toEqual([]);
  });

  it("only watches: the key press is not cancelled", () => {
    render(<ShortcutKeycaps />);
    const event = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    act(() => void document.body.dispatchEvent(event));
    expect(lit()).toEqual(["Space"]);
    expect(event.defaultPrevented).toBe(false);
  });

  it("ignores keys typed into a field, and browser shortcuts", () => {
    render(<ShortcutKeycaps />);
    const field = document.body.appendChild(document.createElement("input"));
    press(field, "m");
    expect(lit()).toEqual([]);
    press(document.body, "f", { ctrlKey: true });
    expect(lit()).toEqual([]);
  });

  it("stops listening while the card is off screen", () => {
    render(<ShortcutKeycaps />);
    act(() => {
      for (const observer of intersection.watching(board())) {
        observer.notify([{ target: board(), isIntersecting: false } as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
      }
    });
    press(document.body, "m");
    expect(lit()).toEqual([]);
  });
});

describe("QualityLadder", () => {
  const playing = () => one(".text-link").textContent;
  const leave = () =>
    act(() => {
      const ladder = container.firstElementChild as HTMLElement;
      for (const observer of intersection.watching(ladder)) {
        observer.notify([{ target: ladder, isIntersecting: false } as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
      }
    });

  it("is decoration that steps through the renditions Auto picks", () => {
    render(<QualityLadder />);
    expect((container.firstElementChild as HTMLElement).getAttribute("aria-hidden")).toBe("true");
    expect(playing()).toBe("1080p");
    act(() => void jest.advanceTimersByTime(2400));
    expect(playing()).toBe("720p");
    act(() => void jest.advanceTimersByTime(2400));
    expect(playing()).toBe("1080p");
    act(() => void jest.advanceTimersByTime(2400));
    expect(playing()).toBe("480p");
  });

  it("holds still while it is off screen", () => {
    render(<QualityLadder />);
    leave();
    act(() => void jest.advanceTimersByTime(10000));
    expect(playing()).toBe("1080p");
  });

  it("holds still when motion is reduced", () => {
    device.reducedMotion = true;
    render(<QualityLadder />);
    act(() => void jest.advanceTimersByTime(10000));
    expect(playing()).toBe("1080p");
  });
});
