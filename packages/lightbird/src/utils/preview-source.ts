/** On a video element whose address only works for itself: gives another element the same picture. */
export const PREVIEW = Symbol.for('@lightbird/core/preview');

export type PreviewableVideo = HTMLVideoElement & { [PREVIEW]?: (target: HTMLVideoElement) => void };
