import { useEffect, useRef } from "react";

/**
 * A ref that holds the value from the latest render. An effect can call a
 * callback prop through it without running again each time the parent passes
 * a new function. Declare it before the effect that reads it.
 */
export function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}
