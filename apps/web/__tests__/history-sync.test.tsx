/**
 * @jest-environment jsdom
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HistorySync } from "../src/components/history-sync";
import { mountPoint } from "../test-utils/browser";

// The router is a stand-in that notes what it is asked. The tests play the browser's part: they
// say where the address bar is and report each move through the history, with or without the
// state the router leaves on the entries it makes.
const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));

const { render, unmount } = mountPoint();
const root = document.documentElement;

/** The browser arrives at an entry of the history that carries `state`. */
const arriveAt = (url: string, state: unknown) => {
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new PopStateEvent("popstate", { state }));
};
/** What the router writes on an entry it makes. */
const routerState = { __NA: true };
const scrollBehavior = () => root.style.getPropertyValue("scroll-behavior");

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  mockReplace.mockClear();
  window.history.replaceState(null, "", "/");
});

describe("an entry made by a plain link to a place on the page", () => {
  it("is handed to the router as it stands, so that Back to it shows the page it belongs to", () => {
    render(<HistorySync />);
    arriveAt("/docs?target=react#install", null);

    expect(mockReplace.mock.calls).toEqual([["/docs?target=react#install", { scroll: false }]]);
  });

  it("keeps its smooth scroll: the link is still on its way to the place it names", () => {
    render(<HistorySync />);
    arriveAt("/#about-lightbird", null);

    expect(scrollBehavior()).toBe("");
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("Back or Forward to an entry the router made", () => {
  it("is left to the router", () => {
    render(<HistorySync />);
    arriveAt("/docs", routerState);

    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("puts the page where it was at once: the smooth scroll is off for the moment the browser needs", () => {
    render(<HistorySync />);
    arriveAt("/docs", routerState);
    expect(scrollBehavior()).toBe("auto");

    jest.advanceTimersByTime(799);
    expect(scrollBehavior()).toBe("auto");

    jest.advanceTimersByTime(1);
    expect(scrollBehavior()).toBe("");
  });

  it("gives a second Back that follows quickly a full moment of its own", () => {
    render(<HistorySync />);
    arriveAt("/playground", routerState);
    jest.advanceTimersByTime(400);
    arriveAt("/docs", routerState);

    jest.advanceTimersByTime(799);
    expect(scrollBehavior()).toBe("auto");
    expect(jest.getTimerCount()).toBe(1);

    jest.advanceTimersByTime(1);
    expect(scrollBehavior()).toBe("");
  });
});

describe("HistorySync", () => {
  it("leaves nothing behind when it is removed: no listener, no countdown, and the smooth scroll back on", () => {
    render(<HistorySync />);
    arriveAt("/docs", routerState);
    unmount();

    expect(scrollBehavior()).toBe("");
    expect(jest.getTimerCount()).toBe(0);

    arriveAt("/#about-lightbird", null);
    arriveAt("/docs", routerState);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(scrollBehavior()).toBe("");
  });

  it("is part of the root layout, so it serves every page", () => {
    const layout = readFileSync(join(__dirname, "../src/app/layout.tsx"), "utf8");
    expect(layout.includes("<HistorySync />")).toBe(true);
  });
});
