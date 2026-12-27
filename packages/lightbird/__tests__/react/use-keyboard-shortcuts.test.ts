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

  it("leaves a key pressed with Command or the Windows key to the browser", () => {
    const handlers = makeHandlers();
    renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
    const event = fireKey("f", { metaKey: true });
    expect(handlers.fullscreen).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("works when the options argument is null", () => {
    const handlers = makeHandlers();
    renderHook(() =>
      // A JavaScript caller can pass null where TypeScript expects an object.
      useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers, null as unknown as undefined)
    );
    fireKey(" ");
    expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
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

    it("leaves the key to the browser when the binding has no handler", () => {
      const handlers: ShortcutHandlers = { "play-pause": jest.fn() };
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      expect(fireKey("ArrowDown").defaultPrevented).toBe(false);
      expect(fireKey("s", { ctrlKey: true }).defaultPrevented).toBe(false);
      expect(fireKey("?", { shiftKey: true }).defaultPrevented).toBe(false);
      // The one action that has a handler still takes its key.
      expect(fireKey(" ").defaultPrevented).toBe(true);
    });
  });

  describe("handlers that return something else", () => {
    it("takes the key for async handlers and handlers that return a value", () => {
      const calls: string[] = [];
      // Only `false` has a meaning. A handler written as an expression returns
      // whatever the expression evaluates to. shortcut-handlers-types.test.ts
      // checks that these handlers are accepted by the type.
      const handlers: ShortcutHandlers = {
        "play-pause": async () => {
          calls.push("play-pause");
        },
        "seek-forward-5": () => calls.push("seek-forward-5"),
        mute: () => Promise.resolve("muted"),
        fullscreen: () => "fullscreen",
        "loop-toggle": () => false,
      };
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));

      expect(fireKey(" ").defaultPrevented).toBe(true);
      expect(fireKey("ArrowRight").defaultPrevented).toBe(true);
      expect(fireKey("m").defaultPrevented).toBe(true);
      expect(fireKey("f").defaultPrevented).toBe(true);
      expect(fireKey("l").defaultPrevented).toBe(false);
      expect(calls).toEqual(["play-pause", "seek-forward-5"]);
    });

    it("takes the key when the handler throws", () => {
      const handlers = makeHandlers();
      handlers["play-pause"] = jest.fn(() => {
        throw new Error("playback failed");
      });
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));

      // The error leaves the listener as an uncaught exception. Cancelling its
      // error event keeps it out of the test output.
      const errors: unknown[] = [];
      const onError = (event: ErrorEvent) => {
        errors.push(event.error);
        event.preventDefault();
      };
      window.addEventListener("error", onError);
      try {
        const event = fireKey(" ");
        expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
        expect(event.defaultPrevented).toBe(true);
        expect(errors).toHaveLength(1);
      } finally {
        window.removeEventListener("error", onError);
      }
    });
  });

  describe("focus inside a shadow root", () => {
    let host: HTMLDivElement;
    let field: HTMLInputElement;
    let control: HTMLButtonElement;

    beforeEach(() => {
      host = document.createElement("div");
      const root = host.attachShadow({ mode: "open" });
      field = document.createElement("input");
      control = document.createElement("button");
      root.append(field, control);
      document.body.appendChild(host);
    });

    afterEach(() => {
      host.remove();
    });

    it("ignores keys typed into a text field there", () => {
      const handlers = makeHandlers();
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      field.focus();
      // The document itself only reports the host.
      expect(document.activeElement).toBe(host);
      const event = fireKey("m");
      expect(handlers.mute).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it("leaves Space to a button there that was focused with Tab", () => {
      const handlers = makeHandlers();
      renderHook(() => useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers));
      fireKey("Tab");
      control.focus();
      const event = fireKey(" ");
      expect(handlers["play-pause"]).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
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

    it("runs letter and symbol shortcuts while an outside control has focus", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      outside.focus();
      expect(fireKey("m").defaultPrevented).toBe(true);
      expect(handlers.mute).toHaveBeenCalledTimes(1);
      fireKey("f");
      expect(handlers.fullscreen).toHaveBeenCalledTimes(1);
      fireKey("?", { shiftKey: true });
      expect(handlers["show-shortcuts"]).toHaveBeenCalledTimes(1);
      fireKey("s", { ctrlKey: true });
      expect(handlers.screenshot).toHaveBeenCalledTimes(1);
    });

    it("runs letter shortcuts while a link that was clicked keeps focus", () => {
      const handlers = makeHandlers();
      renderScoped(handlers);
      const link = document.createElement("a");
      link.href = "/docs";
      document.body.appendChild(link);
      link.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      link.focus();
      expect(document.activeElement).toBe(link);
      fireKey("f");
      fireKey("?", { shiftKey: true });
      expect(handlers.fullscreen).toHaveBeenCalledTimes(1);
      expect(handlers["show-shortcuts"]).toHaveBeenCalledTimes(1);
      link.remove();
    });

    it("leaves every key a control uses itself to an outside control", () => {
      // Rebound so that each of these keys has a shortcut to lose.
      const keys = ["Enter", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "];
      const shortcuts = keys.map((key, index) => ({
        ...DEFAULT_SHORTCUTS[index],
        key,
        modifiers: undefined,
      }));
      const handlers: ShortcutHandlers = {};
      for (const binding of shortcuts) handlers[binding.action] = jest.fn();
      renderHook(() => useKeyboardShortcuts(shortcuts, handlers, { scope: { current: player } }));

      // Focus by mouse, so Space and Enter are not held back by keyboard focus.
      outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      outside.focus();
      for (const key of keys) expect(fireKey(key).defaultPrevented).toBe(false);
      for (const binding of shortcuts) expect(handlers[binding.action]).not.toHaveBeenCalled();

      // The same keys are shortcuts again once focus is back in the player.
      inside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      inside.focus();
      for (const key of keys) expect(fireKey(key).defaultPrevented).toBe(true);
      for (const binding of shortcuts) expect(handlers[binding.action]).toHaveBeenCalledTimes(1);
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

    it("runs shortcuts while nothing has focus and the scope element is detached", () => {
      const handlers = makeHandlers();
      renderHook(() =>
        useKeyboardShortcuts(DEFAULT_SHORTCUTS, handlers, {
          scope: { current: document.createElement("div") },
        })
      );
      expect(document.activeElement).toBe(document.body);
      fireKey("ArrowRight");
      expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);
    });

    describe("what counts as a control outside the player", () => {
      const added: Element[] = [];

      /** Adds an element to the page and removes it after the test. */
      function add<T extends Element>(element: T, parent: Element = document.body): T {
        parent.appendChild(element);
        added.push(element);
        return element;
      }

      /** A mouse click on an element that the browser can focus. */
      function click(element: HTMLElement) {
        element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        element.focus();
        expect(document.activeElement).toBe(element);
      }

      /** jsdom has no fullscreen, so the test says which element is in it. */
      function enterFullscreen(element: Element) {
        Object.defineProperty(document, "fullscreenElement", { value: element, configurable: true });
      }

      afterEach(() => {
        for (const element of added.splice(0)) element.remove();
        jest.restoreAllMocks();
        Reflect.deleteProperty(document, "fullscreenElement");
      });

      it("a scroll container that has focus without a tabindex attribute", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        // Chromium focuses a scroll container that has no focusable child.
        // jsdom does not, so the test reports it as the focused element.
        const scroller = add(document.createElement("div"));
        jest.spyOn(document, "activeElement", "get").mockReturnValue(scroller);

        const event = fireKey("ArrowDown");
        expect(handlers["volume-down"]).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      });

      it("a widget item that is focused from script", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const option = add(document.createElement("div"));
        option.setAttribute("role", "option");
        option.tabIndex = -1;
        option.focus();
        expect(document.activeElement).toBe(option);

        const event = fireKey("ArrowDown");
        expect(handlers["volume-down"]).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      });

      it("a button that was taken out of the Tab order", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const button = add(document.createElement("button"));
        button.tabIndex = -1;
        click(button);

        const event = fireKey(" ");
        expect(handlers["play-pause"]).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      });

      it("a link inside an SVG image", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const svg = add(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
        const link = document.createElementNS("http://www.w3.org/2000/svg", "a");
        link.setAttribute("href", "/docs");
        svg.appendChild(link);
        jest.spyOn(document, "activeElement", "get").mockReturnValue(link);

        const event = fireKey("ArrowRight");
        expect(handlers["seek-forward-5"]).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      });

      it("a button in a shadow root", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const host = add(document.createElement("div"));
        const button = document.createElement("button");
        host.attachShadow({ mode: "open" }).appendChild(button);
        button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }));
        button.focus();
        expect(document.activeElement).toBe(host);

        const event = fireKey(" ");
        expect(handlers["play-pause"]).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      });

      it("not a text field in a shadow root, which takes every key", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const host = add(document.createElement("div"));
        const field = document.createElement("input");
        host.attachShadow({ mode: "open" }).appendChild(field);
        field.focus();

        fireKey("m");
        fireKey("f");
        expect(handlers.mute).not.toHaveBeenCalled();
        expect(handlers.fullscreen).not.toHaveBeenCalled();
      });

      it("not a focusable wrapper around the player", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        // A tab panel, as the ARIA tabs pattern renders it. A click on the
        // video focuses it, because the video itself is not focusable.
        const panel = add(document.createElement("div"));
        panel.setAttribute("role", "tabpanel");
        panel.tabIndex = 0;
        panel.appendChild(player);
        click(panel);

        expect(fireKey("ArrowRight").defaultPrevented).toBe(true);
        expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);
        fireKey(" ");
        expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);

        document.body.appendChild(player);
      });

      it("not a focusable host whose shadow root holds the player", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const host = add(document.createElement("div"));
        host.tabIndex = 0;
        host.attachShadow({ mode: "open" }).appendChild(player);
        click(host);

        fireKey("ArrowRight");
        expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);

        document.body.appendChild(player);
      });

      it("not a control in a shadow root inside the player", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const host = add(document.createElement("div"), player);
        const button = document.createElement("button");
        host.attachShadow({ mode: "open" }).appendChild(button);
        button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }));
        button.focus();
        expect(host.shadowRoot!.activeElement).toBe(button);

        fireKey(" ");
        expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
      });

      it("not a part of the player that renders outside its root and carries the marker", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        // A notification, mounted by the application next to the player.
        const toast = add(document.createElement("li"));
        toast.tabIndex = 0;
        toast.setAttribute("data-lightbird-shortcut-scope", "");
        const close = document.createElement("button");
        toast.appendChild(close);

        click(toast);
        fireKey(" ");
        fireKey("ArrowRight");
        expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
        expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);

        click(close);
        fireKey(" ");
        expect(handlers["play-pause"]).toHaveBeenCalledTimes(2);
      });

      it("the same notification without the marker", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const toast = add(document.createElement("li"));
        toast.tabIndex = 0;
        click(toast);

        expect(fireKey(" ").defaultPrevented).toBe(false);
        expect(handlers["play-pause"]).not.toHaveBeenCalled();
      });

      it("not a focus target with any negative tabindex", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        const heading = add(document.createElement("h2"));
        heading.setAttribute("tabindex", "-2");
        heading.focus();
        expect(document.activeElement).toBe(heading);

        fireKey("ArrowRight");
        expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);
      });

      it("not a control that a fullscreen player covers", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        click(outside);
        enterFullscreen(player);

        expect(fireKey(" ").defaultPrevented).toBe(true);
        expect(handlers["play-pause"]).toHaveBeenCalledTimes(1);
        fireKey("ArrowRight");
        expect(handlers["seek-forward-5"]).toHaveBeenCalledTimes(1);
      });

      it("a control that is in fullscreen together with the player", () => {
        const handlers = makeHandlers();
        renderScoped(handlers);
        click(outside);
        enterFullscreen(document.body);

        expect(fireKey(" ").defaultPrevented).toBe(false);
        expect(handlers["play-pause"]).not.toHaveBeenCalled();
      });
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
