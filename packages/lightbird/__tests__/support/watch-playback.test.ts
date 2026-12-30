import { watchPlayback } from '../../src/support/watch-playback';
import { watchHealth } from '../../src/support/playback-health';
import type { WatchOptions } from '../../src/utils/playback-warnings';

jest.mock('../../src/support/playback-health', () => ({ watchHealth: jest.fn() }));

const VIDEO = '  Stream #0:0: Video: h264 (High), yuv420p, 1920x1080, 24 fps';
const audio = (...codecs: string[]) =>
  codecs.map((codec, i) => `  Stream #0:${i + 1}: Audio: ${codec}, 48000 Hz, stereo`);

async function watch(options: WatchOptions, playbackRate = 1) {
  const video = document.createElement('video');
  video.playbackRate = playbackRate;
  const onChange = jest.fn();
  await watchPlayback(video, options, new AbortController().signal, onChange);
  const [, health, , report] = jest.mocked(watchHealth).mock.lastCall!;
  return { health, report, onChange };
}

beforeEach(() => {
  jest.spyOn(HTMLMediaElement.prototype, 'canPlayType')
    .mockImplementation(type => (/ac-3|ec-3/.test(type) ? '' : 'probably'));
});
afterEach(() => { jest.restoreAllMocks(); });

it('names the codec and keeps the advice to what can help', async () => {
  const { health, report, onChange } = await watch({ logs: [VIDEO, ...audio('eac3')].join('\n') });
  expect(health).toEqual({ audio: 'unsupported', network: undefined });
  report('audio_unsupported');
  expect(onChange).toHaveBeenCalledWith({
    code: 'audio_unsupported',
    codec: 'eac3',
    message: 'This browser cannot play the Dolby Digital Plus (E-AC-3) audio in this video, so there is no sound. ' +
      'Try another browser or a copy with AAC audio.',
  });
  report(null);
  expect(onChange).toHaveBeenLastCalledWith(null);
});

it('suggests another track when there is one, and names no codec when it could be either', async () => {
  const { health, report, onChange } = await watch({ logs: [VIDEO, ...audio('ac3', 'aac')].join('\n') });
  // The browser may play the AAC track, so only the samples can tell.
  expect(health.audio).toBe('unknown');
  report('audio_unsupported');
  const [warning] = onChange.mock.lastCall!;
  expect(warning.message).toContain('cannot play the audio in this video');
  expect(warning.message).toContain('a different audio track');
  expect(warning).not.toHaveProperty('codec');
});

it('does not judge audio of a file without any, or of one it has no description of', async () => {
  expect((await watch({ logs: VIDEO })).health.audio).toBeUndefined();
  expect((await watch({ network: true })).health).toEqual({ audio: undefined, network: true });
});

it('takes structured streams in place of a log', async () => {
  const { health, report, onChange } = await watch({
    streams: [{ type: 'video', codec: 'h264' }, { type: 'audio', codec: 'ac3', sampleRate: 48000, channels: 6 }],
  });
  expect(health.audio).toBe('unsupported');
  report('audio_unsupported');
  expect(onChange.mock.lastCall![0]).toMatchObject({ codec: 'ac3' });
});

it('suggests normal speed only to a viewer who plays faster', async () => {
  const fast = await watch({}, 2);
  fast.report('decoder_slow');
  expect(fast.onChange.mock.lastCall![0].message).toContain('normal (1x) speed');
  const normal = await watch({});
  normal.report('decoder_slow');
  expect(normal.onChange.mock.lastCall![0].message).toContain('lower quality');
  normal.report('network_slow');
  expect(normal.onChange.mock.lastCall![0]).toMatchObject({ code: 'network_slow' });
});
