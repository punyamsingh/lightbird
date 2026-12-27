import React from 'react';
import { render, screen } from '@testing-library/react';
import { inertProps } from '../src/utils/inert';

describe('inertProps', () => {
  it('makes an element inert in the React version under test', () => {
    render(<div data-testid="panel" {...inertProps(true)}><button>Inside</button></div>);
    expect(screen.getByTestId('panel')).toHaveAttribute('inert');
  });

  it('adds nothing when the element stays interactive', () => {
    expect(inertProps(false)).toEqual({});
    render(<div data-testid="panel" {...inertProps(false)} />);
    expect(screen.getByTestId('panel')).not.toHaveAttribute('inert');
  });
});
