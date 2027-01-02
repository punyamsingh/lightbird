import { firstInputDescription, streamHeader } from '../parsers/ffmpeg-log';

/** "unknown" means the browser gave no usable answer. It never stands for a "no". */
export type DecodeStatus = 'supported' | 'unsupported' | 'unknown';

export interface StreamDescription {
  type: 'video' | 'audio';
  /** FFmpeg's short codec name, such as `h264` or `eac3`. */
  codec: string;
  profile?: string;
  /** Bits per second. */
  bitrate?: number;
  width?: number;
  height?: number;
  frameRate?: number;
  bitDepth?: number;
  sampleRate?: number;
  channels?: number;
}

export interface DecodeEvidence {
  source: 'canPlayType' | 'mediaCapabilities' | 'webCodecs' | 'playback';
  /** The type or codec string that was asked about. */
  query: string;
  supported: boolean;
}

export interface TrackSupport {
  stream: StreamDescription;
  status: DecodeStatus;
  evidence: DecodeEvidence[];
  /**
   * What MediaCapabilities predicts, or `null` when the browser does not say. Chromium goes by what
   * was played before, and says `smooth` about anything until then. Do not warn or advise on it.
   */
  smooth: boolean | null;
  powerEfficient: boolean | null;
  /**
   * `verify` plays natively and lets the playback samples decide. `convert-audio`
   * is the AAC remux of `switchAudioTrack`. `other-source` needs another encode.
   */
  path: 'native' | 'verify' | 'convert-audio' | 'other-source';
}

export interface DecodeSupport {
  /** `null` when the file has no video. */
  video: TrackSupport | null;
  /** One entry for each audio track, in file order. */
  audio: TrackSupport[];
}

const PROBE_TIMEOUT_MS = 2000;

function channelCount(layout: string): number | undefined {
  const named: Record<string, number> = { mono: 1, stereo: 2, downmix: 2, quad: 4, hexagonal: 6, octagonal: 8 };
  const name = layout.replace(/\(.*/, '').trim();
  if (name in named) return named[name];
  const count = /^(\d+) channels/.exec(name);
  if (count) return Number(count[1]);
  return /^\d+(\.\d+)+$/.test(name)
    ? name.split('.').reduce((sum, part) => sum + Number(part), 0)
    : undefined;
}

/** Reads the audio and video streams FFmpeg lists for an input. Cover art is left out. */
export function describeStreams(logs: string): StreamDescription[] {
  const input = firstInputDescription(logs);
  const number = (text: string, pattern: RegExp) => {
    const value = Number(pattern.exec(text)?.[1]);
    return value > 0 ? value : undefined;
  };
  const totalBitrate = number(input, /^\s*Duration:.*bitrate: (\d+) kb\/s/m);

  return input.split('\n').flatMap((line): StreamDescription[] => {
    const match = streamHeader.exec(line);
    const type = match?.[2].toLowerCase();
    if (!match || (type !== 'video' && type !== 'audio') || /\(attached pic\)/.test(line)) return [];
    const details = match[3];
    const [, codec, profile] = /^([^\s,]+)(?: \(([^)]*)\))?/.exec(details) ?? [];
    if (!codec) return [];
    const kilobits = number(details, /, (\d+) kb\/s/);
    const stream: StreamDescription = {
      type,
      codec: codec.toLowerCase(),
      // Without a profile the first bracket can hold the container's tag: `h264 (avc1 / 0x31637661)`.
      profile: profile && !profile.includes('/ 0x') ? profile : undefined,
      bitrate: kilobits && kilobits * 1000,
    };
    if (type === 'audio') {
      const layout = /\d+ Hz, ([^,]+)/.exec(details)?.[1];
      return [{ ...stream, sampleRate: number(details, /(\d+) Hz/), channels: layout ? channelCount(layout) : undefined }];
    }
    const pixels = /, ((?:yuv|gbr)\w+)/.exec(details)?.[1];
    return [{
      ...stream,
      bitrate: stream.bitrate ?? (totalBitrate && totalBitrate * 1000),
      width: number(details, /, (\d{2,})x\d{2,}/),
      height: number(details, /, \d{2,}x(\d{2,})/),
      frameRate: number(details, /, ([\d.]+) fps/),
      bitDepth: pixels ? number(pixels, /p(\d{2})(?:le|be)?$/) ?? 8 : undefined,
    }];
  });
}

interface CodecQuery {
  /** The container that carries the codec string. Browsers rarely answer for Matroska itself. */
  mime: string;
  codec: string;
  /** WebCodecs name. Left out when a "no" could only mean that codec setup data is missing. */
  webCodec?: string;
}

const AAC_OBJECT_TYPES: Record<string, string> = { Main: '1', LC: '2', LTP: '4', 'HE-AAC': '5', 'HE-AACv2': '29' };

function audioQuery({ codec, profile }: StreamDescription): CodecQuery | undefined {
  const mp4 = (name: string): CodecQuery => ({ mime: 'audio/mp4', codec: name, webCodec: name });
  switch (codec) {
    case 'aac': {
      const objectType = AAC_OBJECT_TYPES[profile ?? 'LC'];
      return objectType ? mp4(`mp4a.40.${objectType}`) : undefined;
    }
    case 'ac3': return mp4('ac-3');
    case 'eac3': return mp4('ec-3');
    case 'ac4': return mp4('ac-4');
    case 'dts': return mp4('dtsc');
    case 'truehd':
    case 'mlp': return mp4('mlpa');
    case 'alac': return { mime: 'audio/mp4', codec: 'alac' };
    case 'flac': return { mime: 'audio/mp4', codec: 'flac' };
    case 'mp3': return { mime: 'audio/mpeg', codec: 'mp3', webCodec: 'mp3' };
    case 'opus': return { mime: 'audio/webm', codec: 'opus' };
    case 'vorbis': return { mime: 'audio/webm', codec: 'vorbis' };
    default: return undefined;
  }
}

const H264_PROFILES: Record<string, string> = {
  'Constrained Baseline': '42E0', Baseline: '4200', Main: '4D00', High: '6400',
  'High 10': '6E00', 'High 4:2:2': '7A00', 'High 4:4:4 Predictive': 'F400',
};

/**
 * FFmpeg does not print the level, so the lowest one that fits the picture size
 * and frame rate stands in for it. The columns are 720p30, 1080p30, 1080p60,
 * 2160p30, 2160p60 and above.
 */
const LEVELS = {
  h264: ['1F', '28', '2A', '33', '34', '3E'],
  hevc: ['93', '120', '123', '150', '153', '183'],
  av1: ['05', '08', '09', '12', '13', '16'],
  vp9: ['31', '40', '41', '50', '51', '61'],
};

function videoQuery(stream: StreamDescription): CodecQuery | undefined {
  const { codec, profile = '', width, height, frameRate = 30, bitDepth } = stream;
  if (codec === 'vp8') return { mime: 'video/webm', codec: 'vp8', webCodec: 'vp8' };
  if (!width || !height) return undefined;
  const pixels = width * height;
  const fast = frameRate > 31;
  const column = pixels <= 1280 * 720 && !fast ? 0
    : pixels <= 1920 * 1088 ? (fast ? 2 : 1)
    : pixels <= 4096 * 2304 && frameRate <= 61 ? (fast ? 4 : 3) : 5;
  const query = (mime: string, name: string): CodecQuery => ({ mime, codec: name, webCodec: name });

  if (codec === 'h264' && H264_PROFILES[profile]) {
    return query('video/mp4', `avc1.${H264_PROFILES[profile]}${LEVELS.h264[column]}`);
  }
  if (codec === 'hevc' && (profile === 'Main' || profile === 'Main 10')) {
    return query('video/mp4', `hvc1.${profile === 'Main' ? '1.6' : '2.4'}.L${LEVELS.hevc[column]}.B0`);
  }
  if (codec === 'av1' && profile === 'Main' && bitDepth) {
    return query('video/mp4', `av01.0.${LEVELS.av1[column]}M.${bitDepth === 8 ? '08' : '10'}`);
  }
  if (codec === 'vp9' && (profile === 'Profile 0' || profile === 'Profile 2')) {
    return query('video/webm', `vp09.0${profile.slice(-1)}.${LEVELS.vp9[column]}.${profile === 'Profile 0' ? '08' : '10'}`);
  }
  return undefined;
}

/** Settles to `undefined` when a browser API is missing, throws, or does not answer in time. */
async function ask<T>(call: () => Promise<T> | T | undefined): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call(),
      new Promise<undefined>(resolve => { timer = setTimeout(resolve, PROBE_TIMEOUT_MS, undefined); }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Assesses one stream. `presented` means that the browser has already shown or played it. */
export async function assessStream(stream: StreamDescription, presented = false): Promise<TrackSupport> {
  const evidence: DecodeEvidence[] = [];
  let smooth: boolean | null = null;
  let powerEfficient: boolean | null = null;
  const isVideo = stream.type === 'video';
  const query = isVideo ? videoQuery(stream) : audioQuery(stream);

  if (presented) evidence.push({ source: 'playback', query: stream.codec, supported: true });
  if (query) {
    const { mime, codec, webCodec } = query;
    const contentType = `${mime}; codecs="${codec}"`;
    const { width, height, frameRate, bitrate = 0, sampleRate, channels } = stream;
    const answer = await ask(() => {
      const element = document.createElement('video');
      if (element.canPlayType(contentType)) return true;
      // An empty answer is about the codec only if the container alone is accepted.
      return element.canPlayType(mime) ? false : undefined;
    });
    const [capability, decoder] = await Promise.all([
      ask(() => {
        // Asked about a codec it does not know, Chromium only adds a console warning.
        if (answer === false) return undefined;
        const capabilities = navigator.mediaCapabilities;
        if (isVideo) {
          return width && height && frameRate ? capabilities?.decodingInfo({
            type: 'file', video: { contentType, width, height, bitrate, framerate: frameRate },
          }) : undefined;
        }
        return capabilities?.decodingInfo({
          type: 'file',
          audio: { contentType, bitrate, samplerate: sampleRate, channels: channels ? String(channels) : undefined },
        });
      }),
      ask<{ supported?: boolean }>(() => {
        if (!webCodec) return undefined;
        if (isVideo) {
          return typeof VideoDecoder === 'undefined' ? undefined
            : VideoDecoder.isConfigSupported({ codec: webCodec, codedWidth: width, codedHeight: height });
        }
        return typeof AudioDecoder === 'undefined' || !sampleRate || !channels ? undefined
          : AudioDecoder.isConfigSupported({ codec: webCodec, sampleRate, numberOfChannels: channels });
      }),
    ]);
    if (answer !== undefined) evidence.push({ source: 'canPlayType', query: contentType, supported: answer });
    if (capability) {
      evidence.push({ source: 'mediaCapabilities', query: contentType, supported: capability.supported });
      if (capability.supported) ({ smooth, powerEfficient } = capability);
    }
    if (typeof decoder?.supported === 'boolean') {
      evidence.push({ source: 'webCodecs', query: webCodec!, supported: decoder.supported });
    }
  }

  // The media element decides here. WebCodecs can lack a decoder that the
  // element has, so its "no" alone proves nothing, but its "yes" casts doubt on
  // an element that says no.
  const element = evidence.filter(({ source }) => source !== 'webCodecs');
  const status: DecodeStatus = presented || (element.length > 0 && element.every(({ supported }) => supported))
    ? 'supported'
    : element.length > 0 && evidence.every(({ supported }) => !supported) ? 'unsupported' : 'unknown';
  const path = status === 'supported' ? 'native'
    : status === 'unknown' ? 'verify'
    : isVideo ? 'other-source' : 'convert-audio';
  return { stream, status, evidence, smooth, powerEfficient, path };
}

/**
 * Decides what the browser can decode of a file, given FFmpeg's log about it or
 * its streams in file order, without cover art. Pass `videoPresented` once the browser has shown a frame of it, which outweighs
 * any answer about the codec.
 */
export async function assessDecodeSupport(
  source: string | StreamDescription[],
  { videoPresented = false }: { videoPresented?: boolean } = {},
): Promise<DecodeSupport> {
  const streams = typeof source === 'string' ? describeStreams(source) : source;
  const video = streams.find(({ type }) => type === 'video');
  const [videoSupport, ...audio] = await Promise.all([
    video ? assessStream(video, videoPresented) : null,
    ...streams.filter(({ type }) => type === 'audio').map(stream => assessStream(stream)),
  ]);
  return { video: videoSupport, audio: audio as TrackSupport[] };
}
