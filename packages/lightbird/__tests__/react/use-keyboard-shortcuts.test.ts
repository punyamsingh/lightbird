import { renderHook } from "@testing-library/react";
import { useKeyboardShortcuts } from "../../src/react/use-keyboard-shortcuts";
import { DEFAULT_SHORTCUTS } from "../../src/utils/keyboard-shortcuts";
import type { ShortcutHandlers } from "../../src/react/use-keyboard-shortcuts";

function makeHandlers(): ShortcutHandlers {
  return {
    "play-pause": jest.fn(),
    "seek-forward-5": jest.fn(),
    "seek-backward-5": jest.fn(),
    "seek-forward-30": jest.fn(),
    "seek-backward-30": jest.fn(),
    "volume-up": jest.fn(),
    "volume-down": jest.fn(),
    mute: jest.fn(),
    fullscreen: jest.fn(),
    "next-item": jest.fn(),
    "prev-item": jest.fn(),
    screenshot: jest.fn(),
    "show-shortcuts": jest.fn(),
  };
}

function fireKey(key: string, opts: Partial<KeyboardEventInit> = {}) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...opts,
  });
  document.dispatchEvent(event);
  return event;
}

describe("useKeyboardShortcuts", () => {
  it("Space triggers play-pause", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey(" ");
    expect(handlers["play-pause"]).toHaveBeenCalled();
  });

  it("ArrowRight triggers seek-forward-5", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("ArrowRight");
    expect(handlers["seek-forward-5"]).toHaveBeenCalled();
  });

  it("ArrowLeft triggers seek-backward-5", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("ArrowLeft");
    expect(handlers["seek-backward-5"]).toHaveBeenCalled();
  });

  it("Shift+ArrowRight triggers seek-forward-30", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("ArrowRight", { shiftKey: true });
    expect(handlers["seek-forward-30"]).toHaveBeenCalled();
    expect(handlers["seek-forward-5"]).not.toHaveBeenCalled();
  });

  it("Shift+ArrowLeft triggers seek-backward-30", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("ArrowLeft", { shiftKey: true });
    expect(handlers["seek-backward-30"]).toHaveBeenCalled();
    expect(handlers["seek-backward-5"]).not.toHaveBeenCalled();
  });

  it("ArrowUp triggers volume-up", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("ArrowUp");
    expect(handlers["volume-up"]).toHaveBeenCalled();
  });

  it("ArrowDown triggers volume-down", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("ArrowDown");
    expect(handlers["volume-down"]).toHaveBeenCalled();
  });

  it("m triggers mute", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("m");
    expect(handlers.mute).toHaveBeenCalled();
  });

  it("f triggers fullscreen", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("f");
    expect(handlers.fullscreen).toHaveBeenCalled();
  });

  it("? triggers show-shortcuts", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("?");
    expect(handlers["show-shortcuts"]).toHaveBeenCalled();
  });

  it("? triggers show-shortcuts when typed with Shift, as on a US keyboard", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    fireKey("?", { shiftKey: true });
    expect(handlers["show-shortcuts"]).toHaveBeenCalledTimes(1);
  });

  it("ignores keydown when activeElement is an INPUT", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireKey(" ");
    expect(handlers["play-pause"]).not.toHaveBeenCalled();
    document.body.removeChild(input);
  });

  it("ignores keydown when activeElement is a TEXTAREA", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    ta.focus();
    fireKey(" ");
    expect(handlers["play-pause"]).not.toHaveBeenCalled();
    document.body.removeChild(ta);
  });

  describe("focused controls", () => {
    let button: HTMLButtonElement;

    beforeEach(() => {
      button = document.createElement("button");
      document.body.appendChild(button);
    });

    afterEach(() => {
      document.body.removeChild(button);
    });

    it("leaves Space to a button that was focused with Tab", () => {
      const handlers = makeHandlers();
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      fireKey("Tab");
      button.focus();
      const event = fireKey(" ");
      expect(handlers["play-pause"]).not.toHaveBeenCalled();
      // The browser must still be free to click the button.
      expect(event.defaultPrevented).toBe(false);
    });

    it("keeps Space as play-pause after a button is clicked with the mouse", () => {
      const handlers = makeHandlers();
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      button.focus();
      fireKey(" ");
      expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
    });

    it("remembers mouse focus when the handlers change", () => {
      const first = makeHandlers();
      const second = makeHandlers();
      const { rerender } = renderHook(
        ({ handlers }) => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers),
        { initialProps: { handlers: first } }
      );
      button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      button.focus();
      rerender({ handlers: second });
      fireKey(" ");
      expect(second["play-pause"]).toHaveBeenCalledTimes(1);
    });

    it("still runs letter shortcuts while a button has keyboard focus", () => {
      const handlers = makeHandlers();
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      fireKey("Tab");
      button.focus();
      fireKey("m");
      expect(handlers.mute).toHaveBeenCalledTimes(1);
    });
  });

  it("skips a key that a focused widget already handled", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    const slider = document.createElement("span");
    slider.setAttribute("role", "slider");
    slider.tabIndex = 0;
    slider.addEventListener("keydown", (e) => e.preventDefault());
    document.body.appendChild(slider);
    slider.focus();
    slider.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })
    );
    expect(handlers["seek-forward-5"]).not.toHaveBeenCalled();
    document.body.removeChild(slider);
  });

  describe("handlers that have nothing to do", () => {
    it("leaves the key to the browser when the handler returns false", () => {
      const handlers = makeHandlers();
      handlers["play-pause"] = jest.fn(() => false);
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      const event = fireKey(" ");
      expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(false);
    });

    it("takes the key when the handler returns nothing", () => {
      const handlers = makeHandlers();
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      expect(fireKey(" ").defaultPrevented).toBe(true);
    });
  });

  describe("with a scope", () => {
    let player: HTMLDivElement;
    let inside: HTMLButtonElement;
    let outside: HTMLButtonElement;
    let sample: HTMLPreElement;
    let target: HTMLElement;

    const renderScoped = (handlers: ShortcutHandlers) =>
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers, { scope: { current: player } }));

    beforeEach(() => {
      player = document.createElement("div");
      inside = document.createElement("button");
      player.appendChild(inside);
      outside = document.createElement("button");
      sample = document.createElement("pre");
      sample.tabIndex = 0;
      target = document.createElement("main");
      target.tabIndex = -1;
      document.body.append(player, outside, sample, target);
    });

    afterEach(() => {
      for (const element of [player, outside, sample, target]) element.remove();
    });

    it("leaves arrow keys to a focusable region outside the player", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      sample.focus();
      const event = fireKey("ArrowRight");
      expect(handlers["seek-forward-5"]).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it("leaves Space to an outside button that was clicked with the mouse", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      outside.focus();
      const event = fireKey(" ");
      expect(handlers["play-pause"]).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it("leaves letter keys to an outside control as well", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      outside.focus();
      fireKey("m");
      expect(handlers.mute).not.toHaveBeenCalled();
    });

    it("keeps Space as play-pause after a click on a button inside the player", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      inside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      inside.focus();
      fireKey(" ");
      expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
    });

    it("runs shortcuts while nothing on the page has focus", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      fireKey("ArrowRight");
      expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);
    });

    it("runs shortcuts while a skip-link target outside the player holds focus", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      target.focus();
      expect(document.activeElement).toBe(target);
      fireKey("ArrowRight");
      expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);
    });

    it("does not restrict anything while the scope element is not mounted", () => {
      const handlers = makeHandlers();
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers, { scope: { current: null } }));
      sample.focus();
      fireKey("ArrowRight");
      expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);
    });
  });

  it("removes event listener on unmount", () => {
    const handlers = makeHandlers();
    const { unmount } = renderHook(() =>
      useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers)
    );
    unmount();
    fireKey(" ");
    expect(handlers["play-pause"]).not.toHaveBeenCalled();
  });

  it("uses custom shortcuts when provided", () => {
    const handlers = makeHandlers();
    const customShortcuts = DEFAULT_SHORTCUTS.map((s) =>
      s.action === "play-pause" ? { ...s, key: "k" } : s
    );
    renderHook(() => useKeyboardShortcuts(customShortcuts, handlers));
    fireKey("k");
    expect(handlers["play-pause"]).toHaveBeenCalled();
    // Space should no longer trigger play-pause
    fireKey(" ");
    expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
  });
});
