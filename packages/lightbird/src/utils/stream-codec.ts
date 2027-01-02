/**
 * Map an hls.js MIME codec string (e.g. `avc1.640028`) to a human-friendly
 * label by inspecting the leading four-character codec family. Unknown
 * families fall back to the raw string; empty input yields `null`.
 */
export function parseHlsCodec(codec: string | null | undefined): string | null {
  if (!codec) return null;
  switch (codec.slice(0, 4).toLowerCase()) {
    case 'avc1':
      return 'H.264 (AVC)';
    case 'hvc1':
    case 'hev1':
      return 'H.265 (HEVC)';
    case 'vp09':
      return 'VP9';
    case 'av01':
      return 'AV1';
    default:
      return codec;
  }
}
