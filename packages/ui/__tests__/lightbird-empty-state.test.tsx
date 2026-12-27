import React from 'react';
import { render, screen } from '@testing-library/react';
import LightBirdPlayer from '../src/lightbird-player';

jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('../src/playlist-panel', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/player-controls', () => ({ __esModule: true, default: () => null }));

beforeEach(() => localStorage.clear());

describe('LightBirdPlayer empty state', () => {
  it('shows the default title, description, actions, and hint', () => {
    render(<LightBirdPlayer />);
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    expect(screen.getByText('Open a video from your device or paste a stream URL.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open video' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open URL' })).toBeInTheDocument();
    expect(screen.getByText('You can also drop video and subtitle files here.')).toBeInTheDocument();
  });

  it('replaces the title and description, and keeps the names of the actions', () => {
    render(
      <LightBirdPlayer
        emptyStateTitle={<h2>Drop a film to begin</h2>}
        emptyStateDescription={<>Nothing is uploaded. <a href="/docs">Read the docs</a></>}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Drop a film to begin' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read the docs' })).toBeInTheDocument();
    expect(screen.queryByText('No video loaded')).not.toBeInTheDocument();
    expect(screen.queryByText('Open a video from your device or paste a stream URL.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open video' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open URL' })).toBeInTheDocument();
  });

  it('accepts block markup in the title and description without invalid nesting', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    render(<LightBirdPlayer emptyStateTitle={<h2>Title</h2>} emptyStateDescription={<p>Description</p>} />);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('renders a custom icon in place of the default one', () => {
    const { container } = render(<LightBirdPlayer emptyStateIcon={<svg data-testid="logo" />} />);
    expect(screen.getByTestId('logo')).toBeInTheDocument();
    expect(container.querySelector('[data-icon="Film"]')).not.toBeInTheDocument();
    expect(container.querySelector('.lb-empty-state-icon')).toHaveAttribute('aria-hidden', 'true');
  });

  it('exposes a stable class for every part', () => {
    const { container } = render(<LightBirdPlayer />);
    const content = container.querySelector('.lb-empty-state > .lb-empty-state-content');
    expect(content).toBeInTheDocument();
    expect(content!.querySelector('.lb-empty-state-icon [data-icon="Film"]')).toBeInTheDocument();
    expect(content!.querySelector('.lb-empty-state-title')).toHaveTextContent('No video loaded');
    expect(content!.querySelector('.lb-empty-state-description')).toHaveTextContent('Open a video from your device');
    const actions = content!.querySelector('.lb-empty-state-actions');
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Open video' }));
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Open URL' }));
    expect(content!.querySelector('.lb-empty-state-hint')).toHaveTextContent('drop video and subtitle files');
  });

  it('replaces the hint under the actions', () => {
    const { container } = render(<LightBirdPlayer emptyStateHint={<>Press <kbd>?</kbd> for shortcuts</>} />);
    const hint = container.querySelector('.lb-empty-state-hint');
    expect(hint).toHaveTextContent('Press ? for shortcuts');
    expect(hint).toHaveClass('hidden', 'sm:block');
    expect(screen.queryByText('You can also drop video and subtitle files here.')).not.toBeInTheDocument();
  });

  it('keeps the drop hint off small screens', () => {
    const { container } = render(<LightBirdPlayer />);
    expect(container.querySelector('.lb-empty-state-hint')).toHaveClass('hidden', 'sm:block');
  });

  it('animates only the filters and the zoom of the video element', () => {
    // A transition on every property also runs on first paint, from the
    // browser's default border and colour, and shows as a bright frame.
    const { container } = render(<LightBirdPlayer />);
    const video = container.querySelector('video')!;
    expect(video).not.toHaveClass('transition-all');
    expect(video).toHaveClass('transition-[filter,transform]');
  });

  it('marks every icon as decorative', () => {
    const { container } = render(<LightBirdPlayer />);
    const icons = container.querySelectorAll('.lb-video-surface [data-icon]');
    expect(icons.length).toBeGreaterThan(0);
    // The default illustration sits inside a wrapper that is hidden as a whole.
    icons.forEach((icon) => expect(icon.closest('[aria-hidden="true"]')).not.toBeNull());
  });
});
