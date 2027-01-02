import { act, screen } from '@testing-library/react';

/** What the loading screen says. The same words in the live region of the player do not count. */
export const loadingText = (text = 'Loading video...') => screen.queryByText(text, { ignore: '[role="status"]' });

type VideoState = { readyState?: number; networkState?: number; paused?: boolean; seeking?: boolean };

/** Puts the video element in a state that jsdom never reaches, and fires the events that report it. */
export function setVideo(state: VideoState, ...events: string[]) {
  const video = document.querySelector('video')!;
  act(() => {
    for (const [key, value] of Object.entries(state)) Object.defineProperty(video, key, { configurable: true, get: () => value });
    for (const type of events) video.dispatchEvent(new Event(type));
  });
}

/** The first picture of the open video is there. */
export const showPicture = () => setVideo({ readyState: 4 }, 'loadeddata', 'canplay');
