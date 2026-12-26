import { useEffect, useRef } from "react";
import { isInteractiveElement, matchesShortcut } from "../utils/keyboard-shortcuts";
import type { ShortcutBinding, ShortcutAction } from "../utils/keyboard-shortcuts";

export type ShortcutHandlers = Partial<Record<ShortcutAction, () => void>>;

/** Controls that the browser activates with Space or Enter. */
const ACTIVATABLE_CONTROLS =
  'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], ' +
  '[role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]';

export function useKeyboardShortcuts(
  shortcuts: ShortcutBinding[],
  handlers: ShortcutHandlers
) {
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
          e.preventDefault();
          handlers[binding.action]?.();
          break;
        }
      }
    };

    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [shortcuts, handlers]);
}
