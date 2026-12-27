import {
  DEFAULT_SHORTCUTS,
  loadShortcuts,
  saveShortcuts,
  matchesShortcut,
  isInteractiveElement,
  formatShortcutKey,
} from "../src/utils/keyboard-shortcuts";
import type { ShortcutBinding } from "../src/utils/keyboard-shortcuts";

const STORAGE_KEY = "lightbird-shortcuts";

function makeKeyEvent(
  key: string,
  opts: Partial<KeyboardEventInit> = {}
): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, ...opts });
}

describe("DEFAULT_SHORTCUTS", () => {
  it("contains 19 bindings", () => {
    expect(DEFAULT_SHORTCUTS).toHaveLength(19);
  });

  it("every binding has an action, label, defaultKey and key", () => {
    for (const b of DEFAULT_SHORTCUTS) {
      expect(b.action).toBeTruthy();
      expect(b.label).toBeTruthy();
      expect(b.defaultKey).toBeDefined();
      expect(b.key).toBeDefined();
    }
  });

  it("defaultKey and key are identical out of the box", () => {
    for (const b of DEFAULT_SHORTCUTS) {
      expect(b.key).toBe(b.defaultKey);
    }
  });
});

describe("matchesShortcut", () => {
  it("matches a plain key", () => {
    const binding = DEFAULT_SHORTCUTS.find((b) => b.action === "play-pause")!;
    const e = makeKeyEvent(" ");
    expect(matchesShortcut(e, binding)).toBe(true);
  });

  it("does not match wrong key", () => {
    const binding = DEFAULT_SHORTCUTS.find((b) => b.action === "play-pause")!;
    const e = makeKeyEvent("x");
    expect(matchesShortcut(e, binding)).toBe(false);
  });

  it("matches shift+ArrowRight for seek-forward-30", () => {
    const binding = DEFAULT_SHORTCUTS.find(
      (b) => b.action === "seek-forward-30"
    )!;
    const e = makeKeyEvent("ArrowRight", { shiftKey: true });
    expect(matchesShortcut(e, binding)).toBe(true);
  });

  it("does NOT match shift+ArrowRight for seek-forward-5 (no modifier)", () => {
    const binding = DEFAULT_SHORTCUTS.find(
      (b) => b.action === "seek-forward-5"
    )!;
    const e = makeKeyEvent("ArrowRight", { shiftKey: true });
    expect(matchesShortcut(e, binding)).toBe(false);
  });

  it("does NOT match ArrowRight without shift for seek-forward-30", () => {
    const binding = DEFAULT_SHORTCUTS.find(
      (b) => b.action === "seek-forward-30"
    )!;
    const e = makeKeyEvent("ArrowRight");
    expect(matchesShortcut(e, binding)).toBe(false);
  });

  it("is case-insensitive for letter keys", () => {
    const binding = DEFAULT_SHORTCUTS.find((b) => b.action === "mute")!;
    const eUpper = makeKeyEvent("M");
    const eLower = makeKeyEvent("m");
    // Both uppercase and lowercase key events match the 'm' binding
    expect(matchesShortcut(eLower, binding)).toBe(true);
    expect(matchesShortcut(eUpper, binding)).toBe(true);
  });

  it("matches a symbol that the keyboard produces with Shift held", () => {
    const help = DEFAULT_SHORTCUTS.find((b) => b.action === "show-shortcuts")!;
    // What a US keyboard sends for "?": Shift+Slash.
    expect(matchesShortcut(makeKeyEvent("?", { shiftKey: true }), help)).toBe(true);
    expect(matchesShortcut(makeKeyEvent("?"), help)).toBe(true);
    // A French keyboard needs Shift for the full stop.
    const frame = DEFAULT_SHORTCUTS.find((b) => b.action === "frame-step-forward")!;
    expect(matchesShortcut(makeKeyEvent(".", { shiftKey: true }), frame)).toBe(true);
  });

  it("still compares Shift exactly for letters and Space", () => {
    const mute = DEFAULT_SHORTCUTS.find((b) => b.action === "mute")!;
    expect(matchesShortcut(makeKeyEvent("M", { shiftKey: true }), mute)).toBe(false);
    const play = DEFAULT_SHORTCUTS.find((b) => b.action === "play-pause")!;
    expect(matchesShortcut(makeKeyEvent(" ", { shiftKey: true }), play)).toBe(false);
  });

  it("requires Shift when the binding asks for it, even for a symbol", () => {
    const binding = { ...DEFAULT_SHORTCUTS[0], key: "?", modifiers: { shift: true } };
    expect(matchesShortcut(makeKeyEvent("?"), binding)).toBe(false);
    expect(matchesShortcut(makeKeyEvent("?", { shiftKey: true }), binding)).toBe(true);
  });

  it("does not let Ctrl or Alt through for a symbol", () => {
    const help = DEFAULT_SHORTCUTS.find((b) => b.action === "show-shortcuts")!;
    expect(matchesShortcut(makeKeyEvent("?", { shiftKey: true, ctrlKey: true }), help)).toBe(false);
    expect(matchesShortcut(makeKeyEvent("?", { shiftKey: true, altKey: true }), help)).toBe(false);
  });

  describe("a symbol that the keyboard layout needs AltGr or Option for", () => {
    const chapter = DEFAULT_SHORTCUTS.find((b) => b.action === "prev-chapter")!;
    const altGr = { ctrlKey: true, altKey: true, modifierAltGraph: true };
    const onPlatform = (platform: string) =>
      jest.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    afterEach(() => jest.restoreAllMocks());

    it("matches with AltGr, which Windows reports as Ctrl and Alt", () => {
      expect(matchesShortcut(makeKeyEvent("[", altGr), chapter)).toBe(true);
      // Some browsers leave Ctrl and Alt out.
      expect(matchesShortcut(makeKeyEvent("[", { modifierAltGraph: true }), chapter)).toBe(true);
    });

    it("does not take Ctrl and Alt for AltGr", () => {
      expect(matchesShortcut(makeKeyEvent("[", { ctrlKey: true, altKey: true }), chapter)).toBe(false);
    });

    it("matches with Option on a Mac, and not with Alt elsewhere", () => {
      onPlatform("MacIntel");
      expect(matchesShortcut(makeKeyEvent("[", { altKey: true }), chapter)).toBe(true);
      expect(matchesShortcut(makeKeyEvent("[", { altKey: true, ctrlKey: true }), chapter)).toBe(false);
      onPlatform("Win32");
      expect(matchesShortcut(makeKeyEvent("[", { altKey: true }), chapter)).toBe(false);
    });

    it("leaves letters and named keys alone", () => {
      const mute = DEFAULT_SHORTCUTS.find((b) => b.action === "mute")!;
      const seek = DEFAULT_SHORTCUTS.find((b) => b.action === "seek-forward-5")!;
      expect(matchesShortcut(makeKeyEvent("m", altGr), mute)).toBe(false);
      expect(matchesShortcut(makeKeyEvent("ArrowRight", altGr), seek)).toBe(false);
      onPlatform("MacIntel");
      expect(matchesShortcut(makeKeyEvent("ArrowRight", { altKey: true }), seek)).toBe(false);
    });

    it("still matches a binding that was recorded with AltGr held", () => {
      const recorded = { ...chapter, modifiers: { ctrl: true, alt: true } };
      expect(matchesShortcut(makeKeyEvent("[", altGr), recorded)).toBe(true);
      expect(matchesShortcut(makeKeyEvent("["), recorded)).toBe(false);
    });

    it("leaves it to the system with the Meta key held", () => {
      expect(matchesShortcut(makeKeyEvent("[", { ...altGr, metaKey: true }), chapter)).toBe(false);
    });
  });

  it("matches a digit that the keyboard produces with Shift held", () => {
    // A French keyboard needs Shift for the digits.
    const binding = { ...DEFAULT_SHORTCUTS[0], key: "1" };
    expect(matchesShortcut(makeKeyEvent("1", { shiftKey: true }), binding)).toBe(true);
    expect(matchesShortcut(makeKeyEvent("1"), binding)).toBe(true);
  });

  describe("with Command or the Windows key held", () => {
    const eventFor = (binding: ShortcutBinding, opts: Partial<KeyboardEventInit> = {}) =>
      makeKeyEvent(binding.key, {
        ctrlKey: !!binding.modifiers?.ctrl,
        shiftKey: !!binding.modifiers?.shift,
        altKey: !!binding.modifiers?.alt,
        ...opts,
      });

    it.each(DEFAULT_SHORTCUTS.map((b) => [b.action, b] as const))(
      "leaves %s to the browser",
      (_action, binding) => {
        // The same key press without the Meta key is the shortcut.
        expect(matchesShortcut(eventFor(binding), binding)).toBe(true);
        expect(matchesShortcut(eventFor(binding, { metaKey: true }), binding)).toBe(false);
      }
    );

    it("leaves Command+F and Command+R to the browser", () => {
      const fullscreen = DEFAULT_SHORTCUTS.find((b) => b.action === "fullscreen")!;
      const abLoop = DEFAULT_SHORTCUTS.find((b) => b.action === "ab-loop-cycle")!;
      expect(matchesShortcut(makeKeyEvent("f", { metaKey: true }), fullscreen)).toBe(false);
      expect(matchesShortcut(makeKeyEvent("r", { metaKey: true }), abLoop)).toBe(false);
    });

    it("leaves Command+Shift+/, the macOS Help shortcut, to the system", () => {
      const help = DEFAULT_SHORTCUTS.find((b) => b.action === "show-shortcuts")!;
      expect(matchesShortcut(makeKeyEvent("?", { shiftKey: true, metaKey: true }), help)).toBe(false);
    });
  });
});

describe("isInteractiveElement", () => {
  it("returns true for INPUT", () => {
    const el = document.createElement("input");
    expect(isInteractiveElement(el)).toBe(true);
  });

  it("returns true for TEXTAREA", () => {
    const el = document.createElement("textarea");
    expect(isInteractiveElement(el)).toBe(true);
  });

  it("returns true for SELECT", () => {
    const el = document.createElement("select");
    expect(isInteractiveElement(el)).toBe(true);
  });

  it("returns false for BUTTON (shortcuts must keep working after a toolbar click)", () => {
    const el = document.createElement("button");
    expect(isInteractiveElement(el)).toBe(false);
  });

  it("returns false for plain anchor", () => {
    const el = document.createElement("a");
    expect(isInteractiveElement(el)).toBe(false);
  });

  it("returns true for contentEditable element", () => {
    const el = document.createElement("div");
    el.contentEditable = "true";
    expect(isInteractiveElement(el)).toBe(true);
  });

  it("returns true for an element with the contenteditable attribute", () => {
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "");
    expect(isInteractiveElement(el)).toBe(true);
  });

  it("returns true when focus is inside an open dialog", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const btn = document.createElement("button");
    dialog.appendChild(btn);
    document.body.appendChild(dialog);
    expect(isInteractiveElement(btn)).toBe(true);
    document.body.removeChild(dialog);
  });

  it("returns true when focus is inside a Radix popover content wrapper", () => {
    const popper = document.createElement("div");
    popper.setAttribute("data-radix-popper-content-wrapper", "");
    const btn = document.createElement("button");
    popper.appendChild(btn);
    document.body.appendChild(popper);
    expect(isInteractiveElement(btn)).toBe(true);
    document.body.removeChild(popper);
  });

  it("returns false for plain DIV", () => {
    const el = document.createElement("div");
    expect(isInteractiveElement(el)).toBe(false);
  });

  it("returns false for null", () => {
    expect(isInteractiveElement(null)).toBe(false);
  });
});

describe("formatShortcutKey", () => {
  it("formats a plain key", () => {
    const b: ShortcutBinding = {
      action: "mute",
      label: "Mute",
      defaultKey: "m",
      key: "m",
    };
    expect(formatShortcutKey(b)).toBe("m");
  });

  it("formats Space as 'Space'", () => {
    const b: ShortcutBinding = {
      action: "play-pause",
      label: "Play",
      defaultKey: " ",
      key: " ",
    };
    expect(formatShortcutKey(b)).toBe("Space");
  });

  it("includes modifiers", () => {
    const b: ShortcutBinding = {
      action: "screenshot",
      label: "Screenshot",
      defaultKey: "s",
      key: "s",
      modifiers: { ctrl: true },
    };
    expect(formatShortcutKey(b)).toBe("Ctrl + s");
  });
});

describe("loadShortcuts / saveShortcuts", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns DEFAULT_SHORTCUTS when nothing saved", () => {
    const loaded = loadShortcuts();
    expect(loaded).toEqual(DEFAULT_SHORTCUTS);
  });

  it("applies saved overrides", () => {
    const overrides = { "play-pause": "k" };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
    const loaded = loadShortcuts();
    const playPause = loaded.find((b) => b.action === "play-pause")!;
    expect(playPause.key).toBe("k");
    // Other bindings unchanged
    const mute = loaded.find((b) => b.action === "mute")!;
    expect(mute.key).toBe("m");
  });

  it("saveShortcuts persists only non-default bindings", () => {
    const bindings = DEFAULT_SHORTCUTS.map((b) =>
      b.action === "mute" ? { ...b, key: "u" } : b
    );
    saveShortcuts(bindings);
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(saved).toEqual({ mute: "u" });
  });

  it("saveShortcuts stores nothing when all keys are defaults", () => {
    saveShortcuts(DEFAULT_SHORTCUTS);
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(saved).toEqual({});
  });

  it("returns DEFAULT_SHORTCUTS on malformed storage data", () => {
    localStorage.setItem(STORAGE_KEY, "not-valid-json");
    const loaded = loadShortcuts();
    expect(loaded).toEqual(DEFAULT_SHORTCUTS);
  });

  describe("modifiers", () => {
    /** A binding as the rebinding dialog builds it: all three modifiers as booleans. */
    function rebind(
      action: ShortcutBinding["action"],
      key: string,
      held: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}
    ): ShortcutBinding[] {
      return DEFAULT_SHORTCUTS.map((b) =>
        b.action === action
          ? { ...b, key, modifiers: { ctrl: !!held.ctrl, shift: !!held.shift, alt: !!held.alt } }
          : b
      );
    }

    const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    const loadedBinding = (action: ShortcutBinding["action"]) =>
      loadShortcuts().find((b) => b.action === action)!;

    it("keeps a rebind that drops the default modifier", () => {
      // Screenshot is Ctrl+S by default.
      saveShortcuts(rebind("screenshot", "x"));
      expect(stored()).toEqual({ screenshot: { key: "x", modifiers: {} } });

      const screenshot = loadedBinding("screenshot");
      expect(formatShortcutKey(screenshot)).toBe("x");
      expect(matchesShortcut(makeKeyEvent("x"), screenshot)).toBe(true);
      expect(matchesShortcut(makeKeyEvent("x", { ctrlKey: true }), screenshot)).toBe(false);
    });

    it("keeps a rebind that adds a modifier", () => {
      saveShortcuts(rebind("mute", "U", { shift: true }));
      expect(stored()).toEqual({ mute: { key: "U", modifiers: { shift: true } } });

      const mute = loadedBinding("mute");
      expect(formatShortcutKey(mute)).toBe("Shift + U");
      expect(matchesShortcut(makeKeyEvent("U", { shiftKey: true }), mute)).toBe(true);
      expect(matchesShortcut(makeKeyEvent("u"), mute)).toBe(false);
    });

    it("keeps a rebind with several modifiers", () => {
      saveShortcuts(rebind("fullscreen", "Enter", { ctrl: true, alt: true }));
      expect(stored()).toEqual({ fullscreen: { key: "Enter", modifiers: { ctrl: true, alt: true } } });
      expect(formatShortcutKey(loadedBinding("fullscreen"))).toBe("Ctrl + Alt + Enter");
    });

    it("keeps a change of modifiers on the default key", () => {
      saveShortcuts(rebind("screenshot", "s"));
      expect(stored()).toEqual({ screenshot: { key: "s", modifiers: {} } });
      expect(formatShortcutKey(loadedBinding("screenshot"))).toBe("s");
    });

    it("stores the key alone when the modifiers are those of the default binding", () => {
      saveShortcuts(rebind("mute", "u"));
      expect(stored()).toEqual({ mute: "u" });

      saveShortcuts(rebind("screenshot", "p", { ctrl: true }));
      expect(stored()).toEqual({ screenshot: "p" });
      expect(formatShortcutKey(loadedBinding("screenshot"))).toBe("Ctrl + p");
    });

    it("stores nothing for a default binding whose modifiers are spelled out as false", () => {
      const spelledOut = DEFAULT_SHORTCUTS.map((b) => ({
        ...b,
        modifiers: {
          ctrl: !!b.modifiers?.ctrl,
          shift: !!b.modifiers?.shift,
          alt: !!b.modifiers?.alt,
        },
      }));
      saveShortcuts(spelledOut);
      expect(stored()).toEqual({});
    });

    it("returns every other binding unchanged after a round trip", () => {
      saveShortcuts(rebind("screenshot", "x"));
      const loaded = loadShortcuts();
      for (const original of DEFAULT_SHORTCUTS) {
        if (original.action === "screenshot") continue;
        expect(loaded.find((b) => b.action === original.action)).toEqual(original);
      }
      expect(loadedBinding("screenshot")).toMatchObject({
        action: "screenshot",
        label: "Screenshot",
        defaultKey: "s",
      });
    });

    it("reads the key-only format with the modifiers of the default binding", () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ screenshot: "x", mute: "u" }));
      expect(formatShortcutKey(loadedBinding("screenshot"))).toBe("Ctrl + x");
      expect(formatShortcutKey(loadedBinding("mute"))).toBe("u");
    });

    it("reads a stored object without a modifier list as a bare key", () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ screenshot: { key: "x" } }));
      const screenshot = loadedBinding("screenshot");
      expect(matchesShortcut(makeKeyEvent("x"), screenshot)).toBe(true);
      expect(matchesShortcut(makeKeyEvent("x", { ctrlKey: true }), screenshot)).toBe(false);
    });

    it("ignores malformed entries and keeps the valid ones", () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          mute: 5,
          fullscreen: null,
          "play-pause": { key: 7 },
          "next-item": ["k"],
          "prev-item": { modifiers: { ctrl: true } },
          "loop-toggle": true,
          "not-an-action": "z",
          screenshot: "x",
          "volume-up": { key: "u", modifiers: "ctrl" },
        })
      );
      const loaded = loadShortcuts();
      for (const original of DEFAULT_SHORTCUTS) {
        if (original.action === "screenshot" || original.action === "volume-up") continue;
        expect(loaded.find((b) => b.action === original.action)).toEqual(original);
      }
      expect(loaded).toHaveLength(DEFAULT_SHORTCUTS.length);
      expect(formatShortcutKey(loadedBinding("screenshot"))).toBe("Ctrl + x");
      // A modifier list of the wrong type holds no modifiers.
      expect(loadedBinding("volume-up").modifiers).toEqual({});
      expect(formatShortcutKey(loadedBinding("volume-up"))).toBe("u");
    });

    it.each(["null", "5", "[]", '"abc"', "true"])(
      "returns the defaults when the stored value is %s",
      (value) => {
        localStorage.setItem(STORAGE_KEY, value);
        expect(loadShortcuts()).toEqual(DEFAULT_SHORTCUTS);
      }
    );

    it("does not hand out the default bindings themselves once something is stored", () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ mute: "u" }));
      const loaded = loadShortcuts();
      loaded.forEach((binding, index) => expect(binding).not.toBe(DEFAULT_SHORTCUTS[index]));
    });
  });
});
