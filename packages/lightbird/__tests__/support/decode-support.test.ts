import { readFileSync } from 'fs';
import { join } from 'path';
import { assessDecodeSupport, describeStreams } from '../../src/support/decode-support';

const VIDEO = '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 23.98 fps, 23.98 tbr, 1k tbn (default)';
const AC3 = '  Stream #0:1(eng): Audio: ac3, 48000 Hz, 5.1(side), fltp, 448 kb/s (default)';
const EAC3 = '  Stream #0:2: Audio: eac3 (Dolby Digital Plus + Dolby Atmos), 48000 Hz, 5.1(side), fltp, 640 kb/s';
const AAC = '  Stream #0:2(jpn): Audio: aac (LC), 48000 Hz, stereo, fltp';
const log = (...lines: string[]) => ['Input #0, matroska,webm, from \'a.mkv\':', '  Duration: 00:10:00.00, start: 0.000000, bitrate: 5000 kb/s', ...lines].join('\n');

/** A browser that accepts these codec strings, and every container by itself. */
function acceptCodecs(...codecs: string[]) {
  return jest.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(type =>
    !type.includes('codecs') || codecs.some(codec => type.includes(codec)) ? 'probably' : '');
}

function defineGlobal(target: object, name: string, value: unknown) {
  Object.defineProperty(target, name, { configurable: true, writable: true, value });
}

const webCodecs = (supported: boolean) => ({ isConfigSupported: jest.fn().mockResolvedValue({ supported }) });

afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaCapabilities');
  Reflect.deleteProperty(globalThis, 'AudioDecoder');
  Reflect.deleteProperty(globalThis, 'VideoDecoder');
});

describe('describeStreams', () => {
  it('reads what FFmpeg prints about each stream', () => {
    expect(describeStreams(log(VIDEO, AC3, AAC))).toEqual([
      { type: 'video', codec: 'h264', profile: 'High', bitrate: 5_000_000, width: 1920, height: 1080, frameRate: 23.98, bitDepth: 8 },
      { type: 'audio', codec: 'ac3', profile: undefined, bitrate: 448_000, sampleRate: 48000, channels: 6 },
      { type: 'audio', codec: 'aac', profile: 'LC', bitrate: undefined, sampleRate: 48000, channels: 2 },
    ]);
  });

  it('reads the bit depth, and does not take a container tag for a profile', () => {
    const [hevc, h264] = describeStreams(log(
      '  Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv, bt2020nc/bt2020/smpte2084), 3840x2160, 24 fps',
      '  Stream #0:1: Video: h264 (avc1 / 0x31637661), yuv420p, 640x360, 25 fps',
    ));
    expect(hevc).toMatchObject({ profile: 'Main 10', bitDepth: 10, width: 3840 });
    expect(h264.profile).toBeUndefined();
  });

  it('leaves out subtitles, cover art and the output of a remux', () => {
    const remux = readFileSync(join(__dirname, '../fixtures/mkv-remux-log.txt'), 'utf8').replace(/\r\n/g, '\n');
    expect(describeStreams(remux).map(({ type }) => type)).toEqual(['video', 'audio', 'audio']);
    expect(describeStreams(log(AAC, '  Stream #0:3: Video: mjpeg (Baseline), yuvj420p, 600x600, 90k tbr (attached pic)')))
      .toHaveLength(1);
  });
});

describe('assessDecodeSupport', () => {
  it('recommends native playback when the browser accepts both tracks', async () => {
    acceptCodecs('avc1', 'mp4a');
    const { video, audio } = await assessDecodeSupport(log(VIDEO, AAC));
    expect(video).toMatchObject({ status: 'supported', path: 'native', smooth: null, powerEfficient: null });
    expect(video!.evidence).toEqual([
      { source: 'canPlayType', query: 'video/mp4; codecs="avc1.640028"', supported: true },
    ]);
    expect(audio).toEqual([expect.objectContaining({ status: 'supported', path: 'native' })]);
  });

  it.each([
    ['ac3', AC3, 'ac-3'],
    ['eac3', EAC3, 'ec-3'],
    ['dts', '  Stream #0:1: Audio: dts (DTS-HD MA), 48000 Hz, 7.1, s32p (24 bit)', 'dtsc'],
    ['truehd', '  Stream #0:1: Audio: truehd, 48000 Hz, 5.1, s32 (24 bit)', 'mlpa'],
  ])('judges %s audio apart from the video, and recommends converting it', async (codec, line, query) => {
    acceptCodecs('avc1');
    const { video, audio: [audio] } = await assessDecodeSupport(log(VIDEO, line));
    expect(video!.status).toBe('supported');
    expect(audio).toMatchObject({ stream: { codec }, status: 'unsupported', path: 'convert-audio' });
    expect(audio.evidence).toEqual([{ source: 'canPlayType', query: `audio/mp4; codecs="${query}"`, supported: false }]);
  });

  it('recommends another source for video that the browser rejects', async () => {
    acceptCodecs('mp4a');
    const { video } = await assessDecodeSupport(log('  Stream #0:0: Video: hevc (Main 10), yuv420p10le, 3840x2160, 24 fps', AAC));
    expect(video).toMatchObject({ status: 'unsupported', path: 'other-source' });
    expect(video!.evidence[0].query).toBe('video/mp4; codecs="hvc1.2.4.L150.B0"');
  });

  it('believes a presented frame over the codec answer', async () => {
    acceptCodecs();
    const { video } = await assessDecodeSupport(log(VIDEO), { videoPresented: true });
    expect(video).toMatchObject({ status: 'supported', path: 'native' });
  });

  it('records what MediaCapabilities predicts, and passes the real stream values', async () => {
    acceptCodecs('avc1', 'mp4a');
    const decodingInfo = jest.fn().mockResolvedValue({ supported: true, smooth: false, powerEfficient: true });
    defineGlobal(navigator, 'mediaCapabilities', { decodingInfo });
    const { video } = await assessDecodeSupport(log(VIDEO, AAC));
    expect(video).toMatchObject({ status: 'supported', smooth: false, powerEfficient: true });
    expect(decodingInfo).toHaveBeenCalledWith({
      type: 'file',
      video: { contentType: 'video/mp4; codecs="avc1.640028"', width: 1920, height: 1080, bitrate: 5_000_000, framerate: 23.98 },
    });
  });

  it('answers unknown when the browser contradicts itself', async () => {
    acceptCodecs('avc1');
    defineGlobal(navigator, 'mediaCapabilities', { decodingInfo: jest.fn().mockResolvedValue({ supported: false }) });
    defineGlobal(globalThis, 'AudioDecoder', webCodecs(true));
    const { video, audio } = await assessDecodeSupport(log(VIDEO, AC3));
    expect(video).toMatchObject({ status: 'unknown', path: 'verify' });
    expect(audio[0]).toMatchObject({ status: 'unknown', path: 'verify' });
  });

  it('does not take a missing WebCodecs decoder for a missing media element decoder', async () => {
    acceptCodecs('avc1');
    defineGlobal(globalThis, 'VideoDecoder', webCodecs(false));
    expect((await assessDecodeSupport(log(VIDEO))).video!.status).toBe('supported');
  });

  it.each<[string, () => void]>([
    ['the container itself is not accepted', () => {
      jest.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
    }],
    ['every API throws', () => {
      const fail = () => { throw new Error('blocked'); };
      jest.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(fail);
      defineGlobal(navigator, 'mediaCapabilities', { decodingInfo: fail });
      defineGlobal(globalThis, 'AudioDecoder', { isConfigSupported: fail });
      defineGlobal(globalThis, 'VideoDecoder', { isConfigSupported: () => Promise.reject(new Error('blocked')) });
    }],
  ])('answers unknown when %s', async (_, arrange) => {
    arrange();
    const { video, audio } = await assessDecodeSupport(log(VIDEO, AC3));
    expect(video).toMatchObject({ status: 'unknown', path: 'verify', evidence: [] });
    expect(audio[0]).toMatchObject({ status: 'unknown', path: 'verify', evidence: [] });
  });

  it('answers unknown for codecs and profiles it has no codec string for', async () => {
    const canPlayType = acceptCodecs();
    const { video, audio } = await assessDecodeSupport(log(
      '  Stream #0:0: Video: mpeg2video (Main), yuv420p, 720x576, 25 fps', '  Stream #0:1: Audio: mp2, 48000 Hz, stereo'));
    expect(video!.status).toBe('unknown');
    expect(audio[0].status).toBe('unknown');
    expect(canPlayType).not.toHaveBeenCalled();
  });

  it('does not wait for an API that never answers', async () => {
    jest.useFakeTimers();
    try {
      acceptCodecs('avc1');
      defineGlobal(navigator, 'mediaCapabilities', { decodingInfo: () => new Promise(() => {}) });
      const assessed = assessDecodeSupport(log(VIDEO));
      await jest.advanceTimersByTimeAsync(2000);
      expect((await assessed).video!.status).toBe('supported');
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns no video and no audio for tracks the file does not have', async () => {
    acceptCodecs('avc1', 'mp4a');
    expect((await assessDecodeSupport(log(VIDEO))).audio).toEqual([]);
    expect((await assessDecodeSupport(log(AAC))).video).toBeNull();
  });
});
