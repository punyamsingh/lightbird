/**
 * The video element as Shaka Player gets to see it. Shaka takes a while to close, and then empties
 * the element, which may play another source by that time. After `detach` it can no longer reach it.
 */
export function detachableVideo(video: HTMLVideoElement): { element: HTMLVideoElement; detach(): void } {
  const { disableRemotePlayback } = video;
  let attached = true;
  let src: unknown;
  const element = new Proxy(video, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      // It still has to give back its listeners.
      return attached || key === 'removeEventListener' ? value.bind(target) : () => undefined;
    },
    set(target, key, value: unknown) {
      if (!attached) return true;
      if (key === 'src') src = value;
      return Reflect.set(target, key, value, target);
    },
  });
  return {
    element,
    detach() {
      if (!attached) return;
      attached = false;
      // With ManagedMediaSource, Shaka adds elements instead.
      const added = video.querySelectorAll('source[src^="blob:"]');
      added.forEach(source => source.remove());
      if (src && video.getAttribute('src') === src) video.removeAttribute('src');
      else if (!added.length) return;
      video.disableRemotePlayback = disableRemotePlayback;
      video.load();
    },
  };
}
