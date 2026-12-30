import { trackLabel } from '../src/utils/track-name';

describe('trackLabel', () => {
  it.each([
    ['Track 1', { label: 'Track 1', detail: undefined }],
    ['Track 3 - [English]', { label: 'English', detail: 'Track 3' }],
    ['Track 5 - [Spanish] [Forced]', { label: 'Spanish', detail: 'Track 5 · Forced' }],
    ['SDH - [English]', { label: 'SDH', detail: 'English' }],
    ['Track 2 [Forced]', { label: 'Track 2', detail: 'Forced' }],
    ['Film - part 1 [x].srt', { label: 'Film - part 1 [x].srt', detail: undefined }],
    ['', { label: '', detail: undefined }],
  ])('splits %p', (name, expected) => {
    expect(trackLabel(name)).toEqual(expected);
  });

  it('marks a forced track once', () => {
    expect(trackLabel('English', true)).toEqual({ label: 'English', detail: 'Forced' });
    expect(trackLabel('Track 1 - [English] [Forced]', true).detail).toBe('Track 1 · Forced');
  });
});
