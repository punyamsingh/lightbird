import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LightBirdPlayer, { type ErrorContent, type LightBirdPlayerProps, type LoadingContent } from '../src/lightbird-player';
import { loadingText, setVideo, showPicture } from '../test-utils/load-state';

let mockPanel: any;
jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('../src/playlist-panel', () => ({ __esModule: true, default: (props: any) => { mockPanel = props; return null; } }));

const CLIP = 'https://example.com/clip.webm';
const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
const announcer = () => screen.getByTestId('lb-announcer');
const button = (name: string) => screen.queryByRole('button', { name });
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
async function open(props: LightBirdPlayerProps = {}) {
  const view = render(<LightBirdPlayer {...props} />);
  await act(async () => { mockPanel.onAddStream(CLIP, 'Clip'); });
  return view;
}
function failVideo() {
  const video = document.querySelector('video')!;
  Object.defineProperty(video, 'error', { configurable: true, get: () => ({ code: 2, message: '' }) });
  act(() => { video.dispatchEvent(new Event('error')); });
}
const Loading = ({ state, text, cancel }: LoadingContent) => (
  <div data-testid="own-loading">{state.stage}: {text}{cancel && <button onClick={cancel}>Stop</button>}</div>
);
const Failure = ({ error, retry, skip, dismiss }: ErrorContent) => (
  <div data-testid="own-error">{error.code}{retry && <button onClick={retry}>Again</button>}{skip && <button>Skip</button>}<button onClick={dismiss}>Close it</button></div>
);

beforeEach(() => {
  localStorage.clear();
  jest.useFakeTimers();
  for (const method of ['load', 'pause'] as const) jest.spyOn(HTMLMediaElement.prototype, method).mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(() => {
  Reflect.deleteProperty(document, 'fullscreenElement');
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('loading content of the page', () => {
  it('replaces the loading screen after the delay, and is announced once', async () => {
    await open({ renderLoading: Loading });
    await wait(499);
    expect(screen.queryByTestId('own-loading')).toBeNull();
    await wait(1);
    expect(screen.getByTestId('own-loading')).toHaveTextContent('opening: Loading video...');
    expect(loadingText()).toBeNull();
    expect(announcer()).toHaveTextContent('Loading video...');
    showPicture();
    expect(screen.queryByTestId('own-loading')).toBeNull();
  });

  it('can close the video, which keeps the focus in the player', async () => {
    await open({ renderLoading: Loading });
    await wait(500);
    await user.click(button('Stop')!);
    expect(screen.queryByTestId('own-loading')).toBeNull();
    expect(button('Open video')).toHaveFocus();
  });

  it('replaces the notice during playback, with nothing to cancel, and lets the pointer through', async () => {
    await open({ renderLoading: Loading });
    await act(async () => {});
    showPicture();
    setVideo({ paused: false }, 'play', 'playing');
    setVideo({ readyState: 2, networkState: 2 }, 'waiting');
    await wait(500);
    expect(screen.getByTestId('own-loading')).toHaveTextContent(/^buffering/);
    expect(screen.getByTestId('own-loading').parentElement).toHaveClass('pointer-events-none');
    expect(document.querySelector('.lb-buffering')).toBeNull();
    expect(button('Stop')).toBeNull();
  });
});

describe('error content of the page', () => {
  it('replaces the error screen, is announced once, and retries', async () => {
    await open({ renderError: Failure });
    failVideo();
    expect(screen.getByTestId('own-error')).toHaveTextContent('unavailable');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveClass('sr-only');
    expect(button('Skip')).toBeNull();
    await user.click(button('Again')!);
    expect(screen.queryByTestId('own-error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes the focus of a loading screen on a button that can have it, or else gives it to Play', async () => {
    const openAndFail = async (props: LightBirdPlayerProps) => {
      const view = await open({ renderLoading: Loading, ...props });
      await wait(500);
      button('Stop')!.focus();
      failVideo();
      return view;
    };
    const view = await openAndFail({ renderError: ({ dismiss }) => <><button disabled>Again</button><button onClick={dismiss}>Close it</button></> });
    expect(button('Close it')).toHaveFocus();
    view.unmount();
    await openAndFail({ renderError: () => <button disabled>Again</button> });
    expect(button('Play')).toHaveFocus();
  });

  it('can be dismissed', async () => {
    await open({ renderError: Failure });
    failVideo();
    await user.click(button('Close it')!);
    expect(screen.queryByTestId('own-error')).toBeNull();
  });
});

describe('icons and class names', () => {
  it('shows an icon of the page, and keeps the name and the others', async () => {
    await open({ icons: { play: <b>P</b> } });
    const play = button('Play')!;
    expect(play).toHaveClass('lb-button', 'lb-play-button');
    expect(play).toHaveTextContent('P');
    expect(play.querySelector('b')!.closest('[aria-hidden="true"]')).not.toBeNull();
    setVideo({ paused: false }, 'play');
    expect(button('Pause')!).not.toHaveTextContent('P');
    for (const name of ['lb-timeline', 'lb-volume-button', 'lb-fullscreen-button', 'lb-settings-button'])
      expect(document.querySelector(`.${name}`)).toBeInTheDocument();
  });
});

describe('fullscreen of the page', () => {
  it('asks the page, follows its prop, and asks again on Escape', async () => {
    const onFullscreenRequest = jest.fn((request: { preventDefault(): void }) => request.preventDefault());
    const view = await open({ onFullscreenRequest });
    await user.click(button('Fullscreen')!);
    expect(onFullscreenRequest).toHaveBeenLastCalledWith(expect.objectContaining({ fullscreen: true }));
    expect(button('Fullscreen')).toBeInTheDocument();
    view.rerender(<LightBirdPlayer onFullscreenRequest={onFullscreenRequest} fullscreen />);
    expect(button('Exit fullscreen')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onFullscreenRequest).toHaveBeenLastCalledWith(expect.objectContaining({ fullscreen: false }));
    view.rerender(<LightBirdPlayer onFullscreenRequest={onFullscreenRequest} fullscreen={false} />);
    expect(button('Fullscreen')).toHaveFocus();

    onFullscreenRequest.mockClear();
    view.rerender(<LightBirdPlayer onFullscreenRequest={onFullscreenRequest} fullscreen />);
    view.unmount();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(onFullscreenRequest).not.toHaveBeenCalled();
  });
});
