import type { StreamDescription } from '../support/decode-support';
import type { EmbeddedMedia } from './embedded-media';

/**
 * Audio that not every browser decodes, and that the engine does: by the name of its sample
 * entry, or by its object type in an `mp4a` entry, where the lengths before it take one to
 * four bytes.
 */
const MISSING_AUDIO =
  /ac-3|ec-3|dts[cehl]|mlpa|alac|sowt|twos|lpcm|in24|esds.{4}\x03[^\0-\x7f]*.{4}\x04[^\0-\x7f]*.[\xa5\xa6\xa9-\xac]/s;
const TEXT_SUBTITLES = 'tx3g';
/** FFmpeg's names of audio formats, by the name of the sample entry. Others have the same name in both. */
const CODECS: Record<string, string> = {
  'ac-3': 'ac3', 'ec-3': 'eac3', 'ac-4': 'ac4', mlpa: 'truehd', '.mp3': 'mp3',
  dtsc: 'dts', dtse: 'dts', dtsh: 'dts', dtsl: 'dts', sowt: 'pcm', twos: 'pcm', lpcm: 'pcm', in24: 'pcm',
};
/** The same for the object type of an `mp4a` entry, which is AAC without one of these. */
const MP4A_CODECS: Record<number, string> = {
  0x69: 'mp3', 0x6b: 'mp3', 0xa5: 'ac3', 0xa6: 'eac3', 0xa9: 'dts', 0xaa: 'dts', 0xab: 'dts', 0xac: 'dts',
};
/** The boxes around the sample entries of each track. */
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

/**
 * Opens the tracks of an MP4 or MOV file that the browser leaves out: subtitles, and with
 * `silent` also the sound when the browser can decode none of it, which then plays in step
 * with the picture. The engine is only loaded for a file that may have such a track.
 *
 * `onSilent` gets the audio tracks when the sound is left to the browser, which may not play it.
 */
export async function openMissingTracks(
  video: HTMLVideoElement, file: File, signal: AbortSignal, silent: boolean,
  onSilent: (audio: StreamDescription[]) => void,
): Promise<EmbeddedMedia | undefined> {
  const { entries, audio } = await readSampleEntries(file);
  const leaveSound = () => {
    if (silent && audio.length && !signal.aborted) onSilent(audio);
  };
  const mayLackSound = silent && MISSING_AUDIO.test(entries);
  let plays = false;
  try {
    if (signal.aborted || !(mayLackSound || entries.includes(TEXT_SUBTITLES))) return;
    const { EmbeddedMedia } = await import('../engine/embedded-media');
    const media = await EmbeddedMedia.open(video, file, {
      signal,
      onAudioError: () => {
        media.stop();
        leaveSound();
      },
    });
    signal.addEventListener('abort', () => media.close(), { once: true });
    const track = mayLackSound ? media.preferredTrack : -1;
    plays = track >= 0 && (await media.browserSupport()).every((status) => status === 'unsupported');
    if (signal.aborted) return;
    if (plays) media.play(track);
    if (plays || media.subtitles.some(({ text }) => text)) return media;
    media.close();
  } finally {
    if (!plays) leaveSound();
  }
}

/** Reads the `stsd` box of an audio track, which is also given with one character for each byte. */
function describeAudio(box: DataView, text: string): StreamDescription {
  const name = text.slice(20, 24);
  const objectType = /esds.{4}\x03[^\0-\x7f]*.{4}\x04[^\0-\x7f]*.(.)/s.exec(text)?.[1].charCodeAt(0) ?? 0;
  return {
    type: 'audio',
    codec: name === 'mp4a' ? MP4A_CODECS[objectType] ?? 'aac' : CODECS[name] ?? name.trim().toLowerCase(),
    channels: box.byteLength >= 50 && box.getUint16(40) || undefined,
    sampleRate: box.byteLength >= 50 && box.getUint16(48) || undefined,
  };
}

/** The `stsd` boxes, which name the format of each track, one character for each byte. */
async function readSampleEntries(file: File): Promise<{ entries: string; audio: StreamDescription[] }> {
  const latin1 = new TextDecoder('latin1');
  let entries = '';
  const audio: StreamDescription[] = [];
  /** Whether the track has the header of sound, which comes before the description. */
  let sound = false;
  async function walk(at: number, end: number): Promise<void> {
    while (at + 8 <= end) {
      const view = new DataView(await file.slice(at, at + 16).arrayBuffer());
      const type = latin1.decode(new Uint8Array(view.buffer, 4, 4));
      let size = view.getUint32(0);
      let header = 8;
      if (size === 1 && view.byteLength === 16) {
        size = Number(view.getBigUint64(8));
        header = 16;
      } else if (size === 0) {
        size = end - at;
      }
      if (size < header) return;
      const boxEnd = Math.min(at + size, end);
      if (type === 'trak') sound = false;
      else if (type === 'smhd') sound = true;
      if (type === 'stsd') {
        const box = await file.slice(at, boxEnd).arrayBuffer();
        const text = latin1.decode(box);
        entries += text;
        if (sound) audio.push(describeAudio(new DataView(box), text));
      } else if (CONTAINERS.has(type)) await walk(at + header, boxEnd);
      // What follows the description is not needed.
      if (type === 'moov') return;
      at += size;
    }
  }
  await walk(0, file.size);
  return { entries, audio };
}
