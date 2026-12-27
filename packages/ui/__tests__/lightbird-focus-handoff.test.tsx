import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LightBirdPlayer from '../src/lightbird-player';

let mockCompact = false;
const mockPlayer = {
  initialize: jest.fn().mockResolvedValue({}),
  getSubtitles: () => [],
  getAudioTracks: () => [],
  switchSubtitle: jest.fn(),
  switchAudioTrack: jest.fn(),
  destroy: jest.fn(),
  cancel: jest.fn(),
};

// The real control bar and playlist are rendered: focus moves between them.
jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => mockCompact }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(() => mockPlayer),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));

const button = (name: string) => screen.getByRole('button', { name });
const player = () => document.querySelector('.lb-player')!;
const sheet = () => screen.queryByRole('dialog', { name: 'Playlist' });

async function chooseFile(name: string) {
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name, { type: 'video/mp4' })] } });
  });
}

beforeEach(() => {
  localStorage.clear();
  mockCompact = false;
});

describe('LightBirdPlayer focus when Open video gives way to the video', () => {
  it.each([['Enter', '{Enter}'], ['Space', ' ']])('moves to Play after Open video was activated with %s', async (_name, keys) => {
    const user = userEvent.setup();
    render(<LightBirdPlayer />);
    button('Open video').focus();
    await user.keyboard(keys);

    await chooseFile('Holiday.mp4');

    await waitFor(() => expect(button('Play')).toHaveFocus());
  });

  it('stays where it is after a mouse click on Open video', async () => {
    render(<LightBirdPlayer />);
    // A browser leaves focus on a clicked button, and counts the click.
    button('Open video').focus();
    fireEvent.click(button('Open video'), { detail: 1 });

    await chooseFile('Holiday.mp4');

    expect(await screen.findByRole('button', { name: 'Play' })).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  it('stays where it is when the pointer was used in the player after the key press', async () => {
    const user = userEvent.setup();
    render(<LightBirdPlayer />);
    button('Open video').focus();
    await user.keyboard('{Enter}');
    // The file picker was dismissed, and the user went on with the mouse.
    fireEvent.pointerDown(player());

    await chooseFile('Holiday.mp4');

    expect(await screen.findByRole('button', { name: 'Play' })).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  it('stays where it is when a file is dropped after the key press', async () => {
    const user = userEvent.setup();
    render(<LightBirdPlayer />);
    button('Open video').focus();
    await user.keyboard('{Enter}');

    const file = new File(['video'], 'Holiday.mp4', { type: 'video/mp4' });
    await act(async () => { fireEvent.drop(player(), { dataTransfer: { types: ['Files'], files: [file] } }); });

    expect(await screen.findByRole('button', { name: 'Play' })).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  it('does not take focus from a control the user has moved to', async () => {
    const user = userEvent.setup();
    render(
      <>
        <LightBirdPlayer />
        <button type="button">Share</button>
      </>,
    );
    button('Open video').focus();
    await user.keyboard('{Enter}');
    button('Share').focus();

    await chooseFile('Holiday.mp4');

    await screen.findByRole('button', { name: 'Play' });
    expect(button('Share')).toHaveFocus();
  });
});

describe('LightBirdPlayer focus when the narrow playlist sheet is closed', () => {
  beforeEach(() => { mockCompact = true; });

  /** With the sheet's own Close button. Escape would first close a tooltip that focus has opened. */
  async function dismissSheet() {
    fireEvent.click(within(sheet()!).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  }

  it('returns to the control bar button that opened it while the video is open', async () => {
    render(<LightBirdPlayer />);
    await chooseFile('Holiday.mp4');
    const opener = await screen.findByRole('button', { name: 'Playlist (1 items)' });
    opener.focus();
    fireEvent.click(opener);
    expect(await screen.findByRole('dialog', { name: 'Playlist' })).toBeInTheDocument();

    await dismissSheet();

    await waitFor(() => expect(button('Playlist (1 items)')).toHaveFocus());
  });

  it('moves to Open video when the last item was removed and the top bar button went with it', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await chooseFile('Holiday.mp4');
    const opener = await screen.findByRole('button', { name: 'Playlist (1)' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Playlist' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from playlist' }));
    expect(opener).not.toBeInTheDocument();
    // The sheet stays open after the removal.
    expect(sheet()).toBeInTheDocument();

    await dismissSheet();

    await waitFor(() => expect(button('Open video')).toHaveFocus());
  });

  it('moves to Open video when the control bar button that opened it has gone inert with the video', async () => {
    render(<LightBirdPlayer />);
    await chooseFile('First.mp4');
    await chooseFile('Second.mp4');
    const opener = await screen.findByRole('button', { name: 'Playlist (2 items)' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Playlist' });

    // Removing the open video closes it. The other item stays in the playlist.
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Remove from playlist' })[0]);
    expect(opener).toBeInTheDocument();
    expect(opener.closest('[inert]')).not.toBeNull();

    await dismissSheet();

    await waitFor(() => expect(button('Open video')).toHaveFocus());
    expect(button('Playlist (1)')).toBeInTheDocument();
  });

  it('moves to the playlist button of the top bar when the opener has left the page and a video is open', async () => {
    function Page({ share }: { share: boolean }) {
      return (
        <>
          {share && <button type="button">Share</button>}
          <LightBirdPlayer />
        </>
      );
    }
    const { rerender } = render(<Page share />);
    await chooseFile('Holiday.mp4');
    // A browser that does not focus a clicked button leaves focus on the page's own control.
    button('Share').focus();
    fireEvent.click(await screen.findByRole('button', { name: 'Playlist (1 items)' }));
    expect(await screen.findByRole('dialog', { name: 'Playlist' })).toBeInTheDocument();
    rerender(<Page share={false} />);

    await dismissSheet();

    await waitFor(() => expect(button('Playlist (1)')).toHaveFocus());
  });
});
