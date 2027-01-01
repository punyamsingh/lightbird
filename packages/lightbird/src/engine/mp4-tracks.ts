import type { EmbeddedMedia } from './embedded-media';

/**
 * Audio that not every browser decodes, and that the engine does: by the name of its sample
 * entry, or by its object type in an `mp4a` entry, where the lengths before it take one to
 * four bytes.
 */
const MISSING_AUDIO =
  /ac-3|ec-3|dts[cehl]|mlpa|alac|sowt|twos|lpcm|in24|esds.{4}\x03[^\0-\x7f]*.{4}\x04[^\0-\x7f]*.[\xa5\xa6\xa9-\xac]/s;
const TEXT_SUBTITLES = 'tx3g';
/** The boxes around the sample entries of each track. */
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

/**
 * Opens the tracks of an MP4 or MOV file that the browser leaves out: subtitles, and with
 * `silent` also the sound when the browser can decode none of it, which then plays in step
 * with the picture. The engine is only loaded for a file that may have such a track.
 */
export async function openMissingTracks(
  video: HTMLVideoElement, file: File, signal: AbortSignal, silent: boolean,
): Promise<EmbeddedMedia | undefined> {
  const entries = await readSampleEntries(file);
  const mayLackSound = silent && MISSING_AUDIO.test(entries);
  if (signal.aborted || !(mayLackSound || entries.includes(TEXT_SUBTITLES))) return;
  const { EmbeddedMedia } = await import('../engine/embedded-media');
  const media = await EmbeddedMedia.open(video, file, { signal, onAudioError: () => media.stop() });
  signal.addEventListener('abort', () => media.close(), { once: true });
  const track = mayLackSound ? media.preferredTrack : -1;
  const plays = track >= 0 && (await media.browserSupport()).every((status) => status === 'unsupported');
  if (signal.aborted) return;
  if (plays) media.play(track);
  if (plays || media.subtitles.some(({ text }) => text)) return media;
  media.close();
}

/** The `stsd` boxes, which name the format of each track, one character for each byte. */
async function readSampleEntries(file: File): Promise<string> {
  const latin1 = new TextDecoder('latin1');
  let entries = '';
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
      if (type === 'stsd') entries += latin1.decode(await file.slice(at, boxEnd).arrayBuffer());
      else if (CONTAINERS.has(type)) await walk(at + header, boxEnd);
      // What follows the description is not needed.
      if (type === 'moov') return;
      at += size;
    }
  }
  await walk(0, file.size);
  return entries;
}
