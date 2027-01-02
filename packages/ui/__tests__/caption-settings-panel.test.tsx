import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CaptionSettings } from '@lightbird/core/captions';
import { CaptionSettingsPanel } from '../src/caption-settings-panel';
import PlayerControls from '../src/player-controls';

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));

let settings: CaptionSettings;
beforeEach(() => {
  localStorage.clear();
  settings = new CaptionSettings();
  settings.setMedia({ id: 'film' });
  settings.setTrack({ name: 'English' });
});
const open = (onBack = jest.fn()) => { render(<CaptionSettingsPanel settings={settings} onBack={onBack} />); return onBack; };
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const field = () => screen.getByRole('spinbutton', { name: 'Timing in seconds' });

it('shifts the timing with buttons and by typing, and says so', () => {
  open();
  click('Show 0.5 seconds later');
  click('Show 0.5 seconds later');
  click('Show 0.5 seconds later');
  expect(field()).toHaveValue(1.5);
  expect(screen.getByRole('status')).toHaveTextContent('1.5 seconds later');
  fireEvent.change(field(), { target: { value: '-2.26' } });
  expect(settings.getState().offset).toBe(-2.3);
  // An empty field is on the way to a number.
  fireEvent.change(field(), { target: { value: '' } });
  expect(settings.getState().offset).toBe(-2.3);
  fireEvent.blur(field());
  expect(field()).toHaveValue(-2.3);
  click('Reset timing');
  expect(settings.getState().offset).toBe(0);
  expect(screen.getByRole('button', { name: 'Reset timing' })).toBeDisabled();
});

it('changes the look and the position from the keyboard, and resets them apart from the timing', () => {
  open();
  settings.setOffset(1);
  fireEvent.click(screen.getByRole('radio', { name: 'Yellow on black' }));
  const height = screen.getByRole('slider', { name: 'Height on the screen' });
  expect(height).toHaveAttribute('aria-valuetext', 'Automatic');
  fireEvent.keyDown(height, { key: 'ArrowUp' });
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Left to right' }), { key: 'Home' });
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Text size' }), { key: 'End' });
  expect(settings.getState().preferences).toMatchObject({ look: 'yellow-on-black', size: 200, position: { x: 0, y: 95 } });
  expect(height).toHaveAttribute('aria-valuetext', '5%');
  click('Reset position');
  expect(settings.getState().preferences).toMatchObject({ look: 'yellow-on-black', position: null });
  click('Reset style and position');
  expect(settings.getState()).toMatchObject({ preferences: { look: 'default', size: 100 }, offset: 1 });
});

it('leaves a subtitle with its own style alone until the viewer replaces it', () => {
  settings.setTrack({ name: 'Signs', styled: true });
  open();
  expect(screen.getByRole('radio', { name: 'Yellow on black' })).toBeDisabled();
  expect(field()).toBeEnabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Replace the style/ }));
  expect(screen.getByRole('radio', { name: 'Yellow on black' })).toBeEnabled();
});

it('lets only the timing of pictures change', () => {
  settings.update({ restyle: true });
  settings.setTrack({ name: 'Blu-ray', picture: true });
  open();
  expect(screen.getByText(/stored as pictures/)).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Yellow on black' })).toBeDisabled();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(field()).toBeEnabled();
});

it('explains what cannot be set', () => {
  settings.setTrack(null);
  open();
  expect(screen.getByText('Turn on a subtitle to change its timing.')).toBeInTheDocument();
  expect(screen.queryByRole('spinbutton')).toBeNull();
  act(() => settings.setTrack({ name: 'English', browserOnly: true }));
  expect(screen.getByText(/This browser draws the subtitles/)).toBeInTheDocument();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('opens from the Subtitles menu and hands the focus back', async () => {
  const props = {
    filters: { brightness: 100, contrast: 100, saturate: 100, hue: 0 }, subtitles: [], audioTracks: [], activeSubtitle: '-1',
  } as unknown as React.ComponentProps<typeof PlayerControls>;
  const { rerender } = render(<PlayerControls {...props} />);
  click('Subtitles');
  expect(screen.queryByRole('button', { name: 'Subtitle settings' })).toBeNull();
  rerender(<PlayerControls {...props} captionSettings={settings} />);
  click('Subtitle settings');
  expect(screen.getByRole('button', { name: 'Back to subtitles' })).toHaveFocus();
  click('Back to subtitles');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Subtitle settings' })).toHaveFocus());
});
