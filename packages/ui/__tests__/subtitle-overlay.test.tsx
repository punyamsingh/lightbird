import React, { createRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { CaptionSettings } from '@lightbird/core/captions';
import { SubtitleOverlay } from '../src/subtitle-overlay';

const tracks = new WeakMap<object, EventTarget>();
/** Each track has one cue, with its own ID as the text. */
beforeEach(() => {
  localStorage.clear();
  jest.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockImplementation(function (this: HTMLTrackElement) {
    const cues = [{ startTime: 0, endTime: 9, text: `cue of ${this.dataset.id}` }];
    if (!tracks.has(this)) tracks.set(this, Object.assign(new EventTarget(), { mode: 'hidden', cues, activeCues: cues }));
    return tracks.get(this) as TextTrack;
  });
});
afterEach(() => jest.restoreAllMocks());

function setup(activeSubtitle: string, settings?: CaptionSettings) {
  const videoRef = createRef<HTMLVideoElement>();
  const ui = (active: string) => (
    <div>
      <video ref={videoRef}><track data-id="1" /></video>
      <SubtitleOverlay videoRef={videoRef} activeSubtitle={active} settings={settings} />
    </div>
  );
  const { container, rerender } = render(ui(activeSubtitle));
  return { video: videoRef.current!, text: () => container.querySelector('.lb-captions')!.textContent, show: (id: string) => rerender(ui(id)) };
}

it('shows the text of the chosen subtitle, without settings too', () => {
  const { text, show } = setup('1');
  expect(text()).toBe('cue of 1');
  show('-1');
  expect(text()).toBe('');
});

it('waits for a track that is added after it was chosen', async () => {
  const { video, text } = setup('2');
  expect(text()).toBe('');
  const track = document.createElement('track');
  track.dataset.id = '2';
  act(() => { video.append(track); });
  await waitFor(() => expect(text()).toBe('cue of 2'));
});

it('follows the settings of the viewer', () => {
  const settings = new CaptionSettings();
  settings.setTrack({ name: 'English' });
  const { text } = setup('1', settings);
  settings.setOffset(5);
  expect(text()).toBe('');
});
