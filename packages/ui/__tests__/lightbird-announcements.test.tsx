import React from 'react';
import { act, render, screen } from '@testing-library/react';
import LightBirdPlayer from '../src/lightbird-player';

let mockControls: any;
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('../src/playlist-panel', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/player-controls', () => ({
  __esModule: true,
  default: (props: any) => { mockControls = props; return null; },
}));

function setPaused(paused: boolean) {
  const video = document.querySelector('video')!;
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
}

describe('LightBirdPlayer announcements', () => {
  beforeEach(() => {
    jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('announces Playing and Paused when the Play button is used', async () => {
    render(<LightBirdPlayer />);
    const status = screen.getByTestId('lb-announcer');
    expect(status).toHaveTextContent('');

    setPaused(true);
    await act(async () => { mockControls.onPlayPause(); });
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
    expect(status).toHaveTextContent('Playing');

    setPaused(false);
    await act(async () => { mockControls.onPlayPause(); });
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(1);
    expect(status).toHaveTextContent('Paused');
  });

  it('does not announce Playing when playback is refused', async () => {
    jest.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(new Error('not supported'));
    render(<LightBirdPlayer />);
    setPaused(true);
    await act(async () => { mockControls.onPlayPause(); });
    expect(screen.getByTestId('lb-announcer')).toHaveTextContent('');
  });
});
