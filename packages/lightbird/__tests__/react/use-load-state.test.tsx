import { createElement as h, Fragment, StrictMode, useRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import { useLoadState, type UseLoadStateReturn } from '../../src/react';

let load: UseLoadStateReturn;
const Player = ({ delay }: { delay?: number }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  load = useLoadState(videoRef, { delay });
  return h(Fragment, null, h('video', { ref: videoRef, 'data-testid': 'video' }), h('p', null, load.state.visible ? load.state.stage : 'quiet'));
};
const setReadyState = (value: number, type: string) => act(() => {
  const video = screen.getByTestId('video');
  Object.defineProperty(video, 'readyState', { configurable: true, value });
  video.dispatchEvent(new Event(type));
});

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

it('renders a slow load after the delay, and its end', () => {
  render(h(StrictMode, null, h(Player)));
  act(() => load.tracker.start());
  act(() => { jest.advanceTimersByTime(499); });
  expect(screen.getByText('quiet')).toBeInTheDocument();
  act(() => { jest.advanceTimersByTime(1); });
  expect(screen.getByText('opening')).toBeInTheDocument();
  act(() => load.tracker.attached());
  setReadyState(2, 'loadeddata');
  expect(screen.getByText('quiet')).toBeInTheDocument();
  expect(load.state.stage).toBe('ready');
});

it('takes another delay for the next wait, and keeps its tracker', () => {
  const { rerender } = render(h(Player, { delay: 60_000 }));
  const { tracker } = load;
  rerender(h(Player, { delay: 0 }));
  act(() => load.tracker.start());
  expect(screen.getByText('opening')).toBeInTheDocument();
  expect(load.tracker).toBe(tracker);
});

it('stops its timer when the player goes away', () => {
  const { unmount } = render(h(Player));
  act(() => load.tracker.start());
  unmount();
  expect(jest.getTimerCount()).toBe(0);
});
