import type { createVideoPlayer, VideoPlayer } from '@lightbird/core';

/**
 * For a mock of `createVideoPlayer`: the real player of an address that the video element opens by
 * itself, and `undefined` for everything else, which the test has a stand-in for.
 */
export function plainUrlPlayer(...args: Parameters<typeof createVideoPlayer>): VideoPlayer | undefined {
  const [source, , , options] = args;
  if (typeof source !== 'string' || options?.type !== 'native' || options.requests || options.renewSource) return undefined;
  const core: { createVideoPlayer: typeof createVideoPlayer } = jest.requireActual('@lightbird/core');
  return core.createVideoPlayer(...args);
}
