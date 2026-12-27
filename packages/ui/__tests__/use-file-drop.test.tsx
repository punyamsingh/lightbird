import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useFileDrop } from '../src/hooks/use-file-drop';

const onDrop = jest.fn();
const video = new File(['video'], 'clip.webm', { type: 'video/webm' });
const withFiles = { dataTransfer: { types: ['Files'], files: [video] } };
const withText = { dataTransfer: { types: ['text/plain'], files: [] } };

// What a browser sends for an image dragged from a page, such as a logo.
const withImage = {
  dataTransfer: { types: ['text/uri-list', 'text/html', 'Files'], files: [new File(['png'], 'logo.png', { type: 'image/png' })] },
};

function DropZone() {
  const { isDraggingFiles, dropZoneProps } = useFileDrop<HTMLDivElement>(onDrop);
  return (
    <div data-testid="zone" data-dragging={isDraggingFiles} {...dropZoneProps}>
      <span data-testid="child">child</span>
    </div>
  );
}

function setup() {
  render(<DropZone />);
  const zone = screen.getByTestId('zone');
  return { zone, child: screen.getByTestId('child'), dragging: () => zone.getAttribute('data-dragging') === 'true' };
}

beforeEach(() => jest.clearAllMocks());

describe('useFileDrop', () => {
  it('reports a drag only while files are over the zone', () => {
    const { zone, dragging } = setup();
    expect(dragging()).toBe(false);
    fireEvent.dragEnter(zone, withFiles);
    expect(dragging()).toBe(true);
    fireEvent.dragLeave(zone, withFiles);
    expect(dragging()).toBe(false);
  });

  it('stays active while the drag moves between the zone and its children', () => {
    const { zone, child, dragging } = setup();
    fireEvent.dragEnter(zone, withFiles);
    // A browser enters the next element before it leaves the previous one.
    fireEvent.dragEnter(child, withFiles);
    fireEvent.dragLeave(zone, withFiles);
    expect(dragging()).toBe(true);
    fireEvent.dragEnter(zone, withFiles);
    fireEvent.dragLeave(child, withFiles);
    expect(dragging()).toBe(true);
    fireEvent.dragLeave(zone, withFiles);
    expect(dragging()).toBe(false);
  });

  it('accepts the drop: cancels the events, hands over the files, and ends the drag', () => {
    const { zone, dragging } = setup();
    fireEvent.dragEnter(zone, withFiles);
    // fireEvent returns false when the handler called preventDefault().
    expect(fireEvent.dragOver(zone, withFiles)).toBe(false);
    expect(fireEvent.drop(zone, withFiles)).toBe(false);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith([video]);
    expect(dragging()).toBe(false);
  });

  it('leaves a drag that carries no files alone', () => {
    const { zone, dragging } = setup();
    expect(fireEvent.dragEnter(zone, withText)).toBe(true);
    expect(fireEvent.dragOver(zone, withText)).toBe(true);
    expect(dragging()).toBe(false);
    expect(fireEvent.drop(zone, withText)).toBe(true);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('refuses an image dragged from a page, which also counts as a file', () => {
    const { zone, dragging } = setup();
    fireEvent.dragEnter(zone, withImage);
    expect(dragging()).toBe(false);
    // Cancelled, so the browser does not open the image in place of the page.
    expect(fireEvent.dragOver(zone, withImage)).toBe(false);
    expect(fireEvent.drop(zone, withImage)).toBe(false);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('ends the drag when the files are dropped somewhere else on the page', () => {
    const { zone, dragging } = setup();
    fireEvent.dragEnter(zone, withFiles);
    fireEvent.drop(document.body, withFiles);
    expect(dragging()).toBe(false);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('ends the drag on dragend', () => {
    const { zone, dragging } = setup();
    fireEvent.dragEnter(zone, withFiles);
    fireEvent.dragEnd(document.body);
    expect(dragging()).toBe(false);
  });

  it('forgets an entered element that was removed during the drag', () => {
    const { zone, child, dragging } = setup();
    fireEvent.dragEnter(zone, withFiles);
    fireEvent.dragEnter(child, withFiles);
    child.remove();
    fireEvent.dragLeave(zone, withFiles);
    expect(dragging()).toBe(false);
  });
});
