import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { isInteractiveElement, matchesShortcut } from "../utils/keyboard-shortcuts";
import type { ShortcutBinding, ShortcutAction } from "../utils/keyboard-shortcuts";

/**
 * A handler may return `false` to say it had nothing to do. The key press is
 * then left to the browser, so Space and the arrow keys still scroll the page.
 * Any other return value, such as a number or a Promise, means the key was
 * used.
 */
export type ShortcutHandlers = Partial<Record<ShortcutAction, (() => void) | (() => boolean)>>;

/** Controls that the browser activates with Space or Enter. */
const ACTIVATABLE_CONTROLS =
  'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], ' +
  '[role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]';

/**
 * The keys a focused control uses itself: Space and Enter activate it, and the
 * others move inside it or scroll it. With a scope, these are left to a
 * control outside the player. Every other key reaches the shortcuts, so a link
 * that kept focus after a click does not switch off `F` or `?`.
 */
const KEYS_OF_A_FOCUSED_CONTROL = new Set([
  " ", "Enter", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "Home", "End", "PageUp", "PageDown",
]);

/**
 * Marks a part of a player that renders outside its root element, such as a
 * toast or a portal. Focus inside a marked element counts as focus in the
 * player.
 */
const SCOPE_MARKER = "data-lightbird-shortcut-scope";

/** Elements that are interactive without a role or a tabindex. */
const NATIVE_CONTROLS =
  "a[href], button, input, select, textarea, summary, iframe, audio[controls], " +
  "video[controls], [contenteditable]";

/** The element that has focus, followed through open shadow roots. */
function focusedElement(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

/** The parent of a node. From a shadow root, that is its host. */
function parentOf(node: Node): Node | null {
  return node.parentNode ?? (node as Partial<ShadowRoot>).host ?? null;
}

/** True when `node` is `ancestor` or sits inside it, across shadow roots. */
function isWithin(node: Node | null, ancestor: Node): boolean {
  for (; node; node = parentOf(node)) {
    if (node === ancestor) return true;
  }
  return false;
}

/**
 * True when focus is on a control that belongs to the rest of the page. The
 * answer depends on where the focused element is, not on what kind of element
 * it is: a scroll container that the browser made focusable has no attribute
 * to recognise it by.
 */
function isControlOutside(scope: HTMLElement | null | undefined, active: Element | null): boolean {
  if (!scope || !active || active === document.body || active === document.documentElement) {
    return false;
  }

  // In the player, or in a part of it that renders elsewhere.
  for (let node: Node | null = active; node; node = parentOf(node)) {
    if (node === scope || (node instanceof Element && node.hasAttribute(SCOPE_MARKER))) return false;
  }

  // A focusable wrapper around the player, such as a tab panel or a scroll
  // region, takes focus when the video is clicked.
  if (isWithin(scope, active)) return false;

  // A fullscreen element covers the rest of the page, so a control outside it
  // cannot be seen or used.
  const fullscreen = document.fullscreenElement;
  if (fullscreen && !isWithin(active, fullscreen)) return false;

  // A bare focus target, such as the destination of a skip link, is out of
  // the Tab order, has no role and does nothing with a key.
  const tabindex = parseInt(active.getAttribute("tabindex") ?? "", 10);
  return !(tabindex < 0 && !active.hasAttribute("role") && !active.matches(NATIVE_CONTROLS));
}

export function useKeyboardShortcuts(
  shortcuts: ShortcutBinding[],
  handlers: ShortcutHandlers,
  options: {
    /**
     * A ref to the player's root element. While a control elsewhere on the
     * page has focus, the keys that control uses itself are left to it: Space,
     * Enter, the four arrow keys, Home, End, PageUp and PageDown. Every other
     * key still runs its shortcut.
     *
     * A part of the player that renders outside the root element, such as a
     * toast or a portal, counts as part of the player when it carries the
     * `data-lightbird-shortcut-scope` attribute or sits inside an element
     * that does.
     */
    scope?: RefObject<HTMLElement | null>;
  } = {}
) {
  // Optional chaining, because a JavaScript caller may pass null.
  const scope = options?.scope;
  // How the current focus got where it is. After a mouse click on a toolbar
  // button, Space still means play/pause, as in other media players. Once the
  // user moves focus with Tab, Space and Enter belong to the focused control.
  // A ref, so the answer survives the handler effect re-running.
  const focusMovedByPointer = useRef(false);

  useEffect(() => {
    const onPointerDown = () => { focusMovedByPointer.current = true; };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab") focusMovedByPointer.current = false;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // A focused widget already consumed this key: a slider thumb stepping on
      // an arrow key, for example. Running the shortcut too would act twice.
      if (e.defaultPrevented) return;

      const active = focusedElement();
      if (isInteractiveElement(active)) return;
      if (KEYS_OF_A_FOCUSED_CONTROL.has(e.key) && isControlOutside(scope?.current, active)) return;
      if (
        (e.key === " " || e.key === "Enter") &&
        !focusMovedByPointer.current &&
        active instanceof HTMLElement &&
        active.matches(ACTIVATABLE_CONTROLS)
      ) {
        return;
      }

      for (const binding of shortcuts) {
        if (matchesShortcut(e, binding)) {
          // A binding without a handler has nothing to run, so the key stays
          // with the browser.
          const run = handlers[binding.action];
          if (run) {
            // A handler that throws has still taken the key.
            let handled = true;
            try {
              handled = run() !== false;
            } finally {
              if (handled) e.preventDefault();
            }
          }
          break;
        }
      }
    };

    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [shortcuts, handlers, scope]);
}
