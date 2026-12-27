import React from 'react';
import { render, screen } from '@testing-library/react';
import { NowPlaying } from '../src/now-playing';

describe('NowPlaying', () => {
  it('shows the name with its extension set apart as a tag', () => {
    const { container } = render(<NowPlaying name="VN20261104_211240.mp4" />);
    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(screen.getByText('VN20261104_211240')).toBeInTheDocument();
    const tag = container.querySelector('.lb-now-playing-extension');
    expect(tag).toHaveTextContent('mp4');
    expect(tag).toHaveClass('uppercase');
    expect(screen.queryByText('VN20261104_211240.mp4')).not.toBeInTheDocument();
  });

  it('shows a name without an extension whole, with no tag', () => {
    const { container } = render(<NowPlaying name="Live Stream" />);
    expect(screen.getByText('Live Stream')).toBeInTheDocument();
    expect(container.querySelector('.lb-now-playing-extension')).not.toBeInTheDocument();
  });

  it('shows a name in free text whole when told not to split it', () => {
    const { container } = render(<NowPlaying name="ESPN.com" splitExtension={false} />);
    expect(screen.getByText('ESPN.com')).toBeInTheDocument();
    expect(container.querySelector('.lb-now-playing-extension')).not.toBeInTheDocument();
  });

  it('truncates a long name instead of pushing the controls beside it away', () => {
    const { container } = render(<NowPlaying name={`${'A very long title '.repeat(20)}.mkv`} />);
    expect(container.querySelector('.lb-now-playing')).toHaveClass('min-w-0', 'flex-1');
    expect(container.querySelector('.lb-now-playing-title')).toHaveClass('min-w-0');
    expect(container.querySelector('.lb-now-playing-title > span')).toHaveClass('truncate');
    expect(container.querySelector('.lb-now-playing-extension')).toHaveClass('shrink-0');
  });

  it('hides the decorative backdrop from assistive technology', () => {
    const { container } = render(<NowPlaying name="Holiday.mp4" />);
    expect(container.querySelector('.lb-topbar-scrim')).toHaveAttribute('aria-hidden', 'true');
  });
});
