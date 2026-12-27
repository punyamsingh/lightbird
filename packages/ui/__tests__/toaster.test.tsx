import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { Toaster } from '../src/primitives/toaster';
import { toast } from '../src/hooks/use-toast';

describe('Toaster', () => {
  it('marks each toast as part of the player for the shortcut scope', () => {
    render(<Toaster />);
    act(() => { toast({ title: 'Screenshot Saved', description: 'In your downloads folder.' }); });

    const root = screen.getByText('Screenshot Saved').closest('li')!;
    expect(root).toHaveTextContent('In your downloads folder.');
    // A toast can hold focus, and the app mounts it outside the player.
    expect(root).toHaveAttribute('tabindex', '0');
    expect(root).toHaveAttribute('data-lightbird-shortcut-scope');
  });
});
