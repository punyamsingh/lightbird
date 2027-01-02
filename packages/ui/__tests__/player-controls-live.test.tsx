import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import PlayerControls from '../src/player-controls';
import type { LiveWindow } from '@lightbird/core';

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));

const LIVE: LiveWindow = { kind: 'live', start: 100, edge: 225, target: 223, canSeek: true };
/** An event keeps its beginning, so a viewer can really be at zero. */
const EVENT: LiveWindow = { kind: 'event', start: 0, edge: 125, target: 123, canSeek: true };

const noop = () => {};
const baseProps: Omit<React.ComponentProps<typeof PlayerControls>, 'progress' | 'liveWindow' | 'videoRef'> = {
  isPlaying: false, duration: Infinity, volume: 1, isMuted: false, playbackRate: 1, loop: false,
  isFullScreen: false, filters: { brightness: 100, contrast: 100, saturate: 100, hue: 0 }, zoom: 1,
  subtitles: [], activeSubtitle: '-1', audioTracks: [], activeAudioTrack: '0',
  onPlayPause: noop, onSeek: noop, onVolumeChange: noop, onMuteToggle: noop, onPlaybackRateChange: noop,
  onLoopToggle: noop, onFullScreenToggle: noop, onFrameStep: noop, onScreenshot: noop, onNext: noop,
  onPrevious: noop, onFiltersChange: noop, onZoomChange: noop, onSubtitleChange: noop, onAudioTrackChange: noop,
};

interface Place { currentTime?: number; readyState?: number }

/** Renders the controls of an element. `progress` is what the last "timeupdate" said, which can be older. */
function open(live: LiveWindow, place: Place, progress = 0) {
  const video = document.createElement('video');
  const videoRef = { current: video };
  const set = (next: Place) => Object.entries(next).forEach(([name, value]) =>
    Object.defineProperty(video, name, { value, configurable: true }));
  const controls = (window: LiveWindow) =>
    <PlayerControls {...baseProps} liveWindow={window} progress={progress} videoRef={videoRef} />;
  set({ currentTime: 0, readyState: 0, ...place });
  const { rerender } = render(controls(live));
  return {
    /** Puts the element somewhere, and says so with an event. */
    move: (next: Place, event: string) => { set(next); fireEvent(video, new Event(event)); },
    /** The manifest was read again. */
    update: (window: LiveWindow) => rerender(controls(window)),
  };
}

const slider = () => screen.getByRole('slider', { name: 'Live seek position' });

function expectLive(): void {
  expect(screen.queryByRole('button', { name: 'Go Live' })).not.toBeInTheDocument();
  expect(screen.getByText('LIVE')).toBeInTheDocument();
  expect(slider()).toHaveAttribute('aria-valuetext', 'LIVE');
}

function expectBehind(seconds: number): void {
  expect(screen.getByRole('button', { name: 'Go Live' })).toHaveTextContent(`${seconds}s behind`);
  expect(slider()).toHaveAttribute('aria-valuetext', `${seconds} seconds behind live`);
}

describe('PlayerControls while a live stream opens', () => {
  it.each([['a live stream', LIVE], ['an event', EVENT]])('offers nothing before %s has a position', (_, live) => {
    const { move } = open(live, { readyState: 1 });
    expectLive();
    expect(slider()).toHaveValue(String(live.target));
    expect(slider()).toHaveStyle({ '--_played': `${(live.target - live.start) / (live.edge - live.start) * 100}%` });
    move({ currentTime: live.target, readyState: 4 }, 'loadeddata');
    expectLive();
  });

  it('offers nothing at a position that the engine still corrects', () => {
    const { move, update } = open(LIVE, { currentTime: 215, readyState: 1 });
    expectLive();
    move({ currentTime: 216 }, 'timeupdate');
    update({ ...LIVE });
    expectLive();
  });

  it('offers nothing when the progress is older than the position', () => {
    open(LIVE, { currentTime: 223, readyState: 4 });
    expectLive();
  });

  it('forgets the position of the source before', () => {
    const { move, update } = open(LIVE, { currentTime: 50, readyState: 4 }, 50);
    move({ currentTime: 0, readyState: 0 }, 'emptied');
    update({ ...LIVE });
    expectLive();
  });

  it('offers nothing at zero without a video element to ask', () => {
    render(<PlayerControls {...baseProps} liveWindow={LIVE} progress={0} />);
    expectLive();
  });
});

describe('PlayerControls for a viewer who is behind', () => {
  it('offers to go live once a slow start turns out to be behind', () => {
    const { move } = open(LIVE, { currentTime: 205, readyState: 1 });
    expectLive();
    move({ readyState: 4 }, 'loadeddata');
    expectBehind(20);
  });

  it('offers to go live after a pause before the first frame', () => {
    const { move, update } = open(LIVE, { currentTime: 223, readyState: 1 });
    move({ readyState: 4 }, 'loadeddata');
    expectLive();
    update({ ...LIVE, start: 130, edge: 255, target: 253 });
    expectBehind(32);
  });

  it('offers to go live when the window has left the viewer behind', () => {
    open(LIVE, { currentTime: 60, readyState: 2 });
    expectBehind(165);
  });

  it('offers to go live at the beginning of an event', () => {
    const { move } = open(EVENT, { readyState: 1 });
    move({ readyState: 2 }, 'loadeddata');
    expectBehind(125);
  });

  it('keeps the offer while a seek waits for data', () => {
    const { move, update } = open(EVENT, { currentTime: 123, readyState: 4 });
    move({ currentTime: 0, readyState: 1 }, 'seeking');
    update({ ...EVENT });
    expectBehind(125);
  });

  it('relies on the progress without a video element', () => {
    render(<PlayerControls {...baseProps} liveWindow={LIVE} progress={205} />);
    expectBehind(20);
  });
});
