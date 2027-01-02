import type { ElementCore, ElementWarnings } from '../src/load-core';

type Embedded = typeof import('./core') & typeof import('./warnings');
/** Does not compile when the element uses something that core.ts and warnings.ts leave out. */
export const complete: [Exclude<keyof ElementCore | keyof ElementWarnings, keyof Embedded>] extends [never] ? true : never = true;

/** Not a path that the build can follow: it would then split the element in files that load one after another. */
export const loadCore = (): Promise<ElementCore> => import(new URL('.', import.meta.url).href + 'core.js');
export const loadWarnings = (): Promise<ElementWarnings> => import(new URL('.', import.meta.url).href + 'warnings.js');
export const loadCaptions: typeof import('../src/load-core').loadCaptions = () => import(new URL('.', import.meta.url).href + 'captions.js');
