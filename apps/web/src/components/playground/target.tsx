"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { PlaygroundTarget } from "@/lib/playground-snippet";

type TargetState = readonly [target: PlaygroundTarget, setTarget: (target: PlaygroundTarget) => void];

const TargetContext = createContext<TargetState | null>(null);

/**
 * Holds which integration the playground shows. The switch sits in the page's introduction
 * and the preview, options and code sit below it, so the choice lives above them all while
 * the introduction itself stays on the server. The page opens on the Web Component, the
 * target whose options can be changed.
 */
export function TargetProvider({ children }: { children: ReactNode }) {
  const state = useState<PlaygroundTarget>("web-component");
  return <TargetContext.Provider value={state}>{children}</TargetContext.Provider>;
}

export function useTarget(): TargetState {
  const state = useContext(TargetContext);
  if (!state) throw new Error("useTarget needs a TargetProvider above it");
  return state;
}
