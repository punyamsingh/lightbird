import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { isInteractiveElement, matchesShortcut } from "../utils/keyboard-shortcuts";
import type { ShortcutBinding, ShortcutAction } from "../utils/keyboard-shortcuts";

/**
 * A handler may return `false` to say it had nothing to do. The key press is
 * then left to the browser, so Space and the arrow keys still scroll the page.
 */
export type ShortcutHandlers = Partial<Record<ShortcutAction, () => void | boolean>>;

/** Controls that the browser activates with Space or Enter. */
const ACTIVATABLE_CONTROLS =
  'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], ' +
  '[role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]';

/**
 * Elements outside the player that take keys for themselves: links, buttons
 * and anything else in the Tab order, such as a scrollable code sample.
 * Elements with `tabindex="-1"` are left out, so a skip-link target that holds
 * focus does not switch the shortcuts off.
 */
const TAB_STOPS =
  'a[href], area[href], button, summary, iframe, audio[controls], video[controls], ' +
  '[tabindex]:not([tabindex="-1"])';

function isControlOutside(scope: HTMLElement | null | undefined, active: Element | null): boolean {
  if (!scope || !(active instanceof HTMLElement)) return false;
  return !scope.contains(active) && active.matches(TAB_STOPS);
}

export function useKeyboardShortcuts(
  shortcuts: ShortcutBinding[],
  handlers: ShortcutHandlers,
  options: {
    /**
     * The player's root element. When given, a key pressed while focus is on a
     * control elsewhere on the page is left to that control.
     */
    scope?: RefObject<HTMLElement | null>;
  } = {}
) {
  const { scope } = options;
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

      const active = document.activeElement;
      if (isInteractiveElement(active)) return;
      if (isControlOutside(scope?.current, active)) return;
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
          if (handlers[binding.action]?.() !== false) e.preventDefault();
          break;
        }
      }
    };

    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [shortcuts, handlers, scope]);
}
