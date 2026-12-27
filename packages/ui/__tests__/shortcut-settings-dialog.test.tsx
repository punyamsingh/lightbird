import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DEFAULT_SHORTCUTS, loadShortcuts, type ShortcutBinding } from '@lightbird/core';
import { ShortcutSettingsDialog } from '../src/shortcut-settings-dialog';

const mockToast = jest.fn();
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));

const onSave = jest.fn();
const onClose = jest.fn();

function open() {
  render(<ShortcutSettingsDialog shortcuts={DEFAULT_SHORTCUTS} onSave={onSave} onClose={onClose} />);
}

/** The button that shows the key of an action, and starts the capture of another one. */
const keyOf = (label: string) => within(screen.getByText(label).parentElement!).getByRole('button');

function press(key: string, init: KeyboardEventInit = {}) {
  return fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
}

const saved = (): ShortcutBinding[] => onSave.mock.calls[0][0];
const binding = (bindings: ShortcutBinding[], action: string) => bindings.find((b) => b.action === action)!;

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
});

describe('ShortcutSettingsDialog', () => {
  it('lists every action with its key', () => {
    open();
    expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeInTheDocument();
    expect(keyOf('Toggle Mute')).toHaveTextContent('m');
    expect(keyOf('Play / Pause')).toHaveTextContent('Space');
    expect(keyOf('Seek Forward 30s')).toHaveTextContent('Shift + ArrowRight');
  });

  it('binds a free key, and saves it', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    expect(keyOf('Toggle Mute')).toHaveTextContent('Press key...');

    press('x');

    expect(mockToast).not.toHaveBeenCalled();
    expect(keyOf('Toggle Mute')).toHaveTextContent('x');
    // The other actions keep their keys.
    expect(keyOf('Play / Pause')).toHaveTextContent('Space');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(binding(saved(), 'mute')).toMatchObject({ key: 'x', defaultKey: 'm' });
    expect(binding(saved(), 'play-pause').key).toBe(' ');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(binding(loadShortcuts(), 'mute').key).toBe('x');
  });

  it('takes the key away from the page while it is captured', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    // fireEvent returns false when the handler called preventDefault().
    expect(press('x')).toBe(false);
  });

  it('refuses a key that another action uses, and keeps waiting', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));

    press('ArrowRight');

    expect(mockToast).toHaveBeenCalledWith({ title: 'Conflicts with "Seek Forward 5s"', variant: 'destructive' });
    expect(keyOf('Toggle Mute')).toHaveTextContent('Press key...');

    press('x');
    expect(keyOf('Toggle Mute')).toHaveTextContent('x');
  });

  it('tells a key from the same key with Shift when it looks for a conflict', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    press('ArrowRight', { shiftKey: true });
    expect(mockToast).toHaveBeenCalledWith({ title: 'Conflicts with "Seek Forward 30s"', variant: 'destructive' });
  });

  it('lets an action keep the key it already has', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    press('m');
    expect(mockToast).not.toHaveBeenCalled();
    expect(keyOf('Toggle Mute')).toHaveTextContent('m');
  });

  it('waits for the key when Shift is pressed on its own, then binds Shift with a symbol', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));

    press('Shift', { shiftKey: true });

    expect(mockToast).not.toHaveBeenCalled();
    expect(keyOf('Toggle Mute')).toHaveTextContent('Press key...');

    press('!', { shiftKey: true });

    expect(mockToast).not.toHaveBeenCalled();
    expect(keyOf('Toggle Mute')).toHaveTextContent('Shift + !');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(binding(saved(), 'mute')).toMatchObject({ key: '!', modifiers: { ctrl: false, shift: true, alt: false } });
  });

  it.each(['Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'])('ignores %s pressed on its own', (key) => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    press(key);
    expect(mockToast).not.toHaveBeenCalled();
    expect(keyOf('Toggle Mute')).toHaveTextContent('Press key...');
  });

  it('binds a key together with Ctrl and Alt', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    press('Control', { ctrlKey: true });
    press('Alt', { ctrlKey: true, altKey: true });
    press('k', { ctrlKey: true, altKey: true });
    expect(keyOf('Toggle Mute')).toHaveTextContent('Ctrl + Alt + k');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(binding(saved(), 'mute')).toMatchObject({ key: 'k', modifiers: { ctrl: true, shift: false, alt: true } });
  });

  it('leaves a key pressed with Meta to the browser', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    // fireEvent returns true when nothing called preventDefault().
    expect(press('r', { metaKey: true })).toBe(true);
    expect(mockToast).not.toHaveBeenCalled();
    expect(keyOf('Toggle Mute')).toHaveTextContent('Press key...');
  });

  it('ends the capture on Escape and keeps the dialog open', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));

    press('Escape');

    expect(keyOf('Toggle Mute')).toHaveTextContent('m');
    expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();

    // With no capture going on, Escape closes the dialog.
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('restores the default keys', () => {
    open();
    fireEvent.click(keyOf('Toggle Mute'));
    press('x');
    fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));
    expect(keyOf('Toggle Mute')).toHaveTextContent('m');
  });
});
