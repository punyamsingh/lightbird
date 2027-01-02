import { render, screen } from '@testing-library/react';
import type { PlaybackDiagnostics } from '@lightbird/core';
import { PlaybackStats } from '../src/playback-stats';

const shown = (path: object | null) => {
  const session = {
    metrics: { startupMs: null, stallCount: 0, stallMs: 0, seekP50Ms: null, droppedFrames: null, totalFrames: null },
    unavailable: {}, quality: null, path,
  };
  render(<PlaybackStats diagnostics={{ getSession: () => session } as unknown as PlaybackDiagnostics} />);
  return screen.getByText('Video Decoder').parentElement;
};

describe('PlaybackStats', () => {
  it.each([
    ['the browser', { engine: 'mse' }, 'Browser'],
    ['LightBird, with the codec', { engine: 'mse', softwareVideo: { codec: 'mpeg4', reason: 'unsupported_codec' } }, 'LightBird (mpeg4)'],
    ['nothing yet', null, 'Not measured yet'],
  ])('says that the picture is decoded by %s', (_what, path, text) => {
    expect(shown(path)).toHaveTextContent(text);
  });
});
