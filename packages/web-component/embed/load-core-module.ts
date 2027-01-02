import type { ElementCore } from '../src/load-core';

type Embedded = typeof import('./core');
/** Does not compile when the element uses something that core.ts leaves out. */
export const complete: [Exclude<keyof ElementCore, keyof Embedded>] extends [never] ? true : never = true;

/** Not a path that the build can follow: it would then split the element in files that load one after another. */
export const loadCore = (): Promise<ElementCore> => import(new URL('.', import.meta.url).href + 'core.js');
export const loadCaptions: typeof import('../src/load-core').loadCaptions = () => import(new URL('.', import.meta.url).href + 'captions.js');
