import type { ElementCore, ElementWarnings } from '../src/load-core';

// Only known while the script runs for the first time. A path alone would not do: in a script from
// another origin, `import()` does not know where the script came from.
const script = document.currentScript;
const folder = script instanceof HTMLScriptElement && script.src || document.baseURI;

/** The engines are modules, also for the classic script. */
export const loadCore = (): Promise<ElementCore> => import(new URL('.', folder).href + 'core.js');
export const loadWarnings = (): Promise<ElementWarnings> => import(new URL('.', folder).href + 'warnings.js');
export const loadCaptions: typeof import('../src/load-core').loadCaptions = () => import(new URL('.', folder).href + 'captions.js');
