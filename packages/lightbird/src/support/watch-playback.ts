import type { PlaybackWarning, PlaybackWarningCode, WatchOptions } from '../utils/playback-warnings';
import { assessDecodeSupport, type DecodeStatus, type TrackSupport } from './decode-support';
import { watchHealth } from './playback-health';

const AUDIO_NAMES: Record<string, string> = {
  aac: 'AAC',
  ac3: 'Dolby Digital (AC-3)',
  eac3: 'Dolby Digital Plus (E-AC-3)',
  ac4: 'Dolby AC-4',
  dts: 'DTS',
  truehd: 'Dolby TrueHD',
  mlp: 'Meridian Lossless (MLP)',
  wmav1: 'Windows Media',
  wmav2: 'Windows Media',
  wmapro: 'Windows Media Pro',
};

/** One answer for the whole file: the browser is free to play any track it can decode. */
function overallStatus(audio: TrackSupport[]): DecodeStatus | undefined {
  if (audio.length === 0) return undefined;
  const statuses = new Set(audio.map(({ status }) => status));
  return statuses.size === 1 ? audio[0].status : 'unknown';
}

function describe(code: PlaybackWarningCode, audio: TrackSupport[], playbackRate: number): PlaybackWarning {
  if (code === 'network_slow') {
    return { code, message: 'The connection is too slow for this video. Pause to let it load, or try a lower quality if there is one.' };
  }
  if (code === 'decoder_slow') {
    const advice = playbackRate > 1 ? 'Try normal (1x) speed.' : 'Try a lower quality or a smaller version.';
    return { code, message: `This device cannot decode the video fast enough. ${advice}` };
  }
  const codecs = new Set(audio.map(({ stream }) => stream.codec));
  const [codec] = codecs;
  const known = codecs.size === 1 && codec !== 'none' && codec !== 'unknown';
  const name = known ? `${AUDIO_NAMES[codec] ?? codec.toUpperCase()} audio` : 'audio';
  const advice = `Try ${audio.length > 1 ? 'a different audio track, ' : ''}another browser or a copy with AAC audio.`;
  return {
    code,
    message: `This browser cannot play the ${name} in this video, so there is no sound. ${advice}`,
    ...(known && { codec }),
  };
}

export async function watchPlayback(
  video: HTMLVideoElement,
  { logs, streams, network, software, started }: WatchOptions,
  signal: AbortSignal,
  onChange: (warning: PlaybackWarning | null) => void,
): Promise<void> {
  const source = streams ?? logs;
  const audio = source ? (await assessDecodeSupport(source, { videoPresented: true })).audio : [];
  watchHealth(video, { audio: overallStatus(audio), network, software, started }, signal, code =>
    onChange(code && describe(code, audio, video.playbackRate)));
}
