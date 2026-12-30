/**
 * Audio that not every browser decodes, and that the engine does: by the name of its sample
 * entry, or by its object type in an `mp4a` entry, where the lengths before it take one to
 * four bytes.
 */
const MISSING_AUDIO =
  /ac-3|ec-3|dts[cehl]|mlpa|alac|sowt|twos|lpcm|in24|esds.{4}\x03[^\0-\x7f]*.{4}\x04[^\0-\x7f]*.[\xa5\xa6\xa9-\xac]/s;

/**
 * Plays the sound of an MP4 or MOV file in step with the picture when the browser can
 * decode none of its audio tracks. The engine is only loaded for a file that may need it.
 */
export async function playMissingAudio(video: HTMLVideoElement, file: File, signal: AbortSignal): Promise<void> {
  if (!MISSING_AUDIO.test(await readHeader(file)) || signal.aborted) return;
  const { EmbeddedMedia } = await import('../engine/embedded-media');
  const media = await EmbeddedMedia.open(video, file, { signal, onAudioError: () => media.close() });
  signal.addEventListener('abort', () => media.close(), { once: true });
  const track = media.preferredTrack;
  const support = await media.browserSupport();
  if (signal.aborted) return;
  if (track >= 0 && support.every((status) => status === 'unsupported')) media.play(track);
  else media.close();
}

/** The `moov` box, which describes the tracks, one character for each byte. */
async function readHeader(file: File): Promise<string> {
  const latin1 = new TextDecoder('latin1');
  for (let at = 0; at + 16 <= file.size;) {
    const view = new DataView(await file.slice(at, at + 16).arrayBuffer());
    let size = view.getUint32(0);
    if (size === 1) size = Number(view.getBigUint64(8));
    else if (size === 0) size = file.size - at;
    if (size < 8) break;
    if (latin1.decode(new Uint8Array(view.buffer, 4, 4)) === 'moov') {
      return latin1.decode(await file.slice(at, at + size).arrayBuffer());
    }
    at += size;
  }
  return '';
}
