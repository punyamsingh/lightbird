import { box } from './mp4-writer';

/** How the numbers of a picture become colours, in the words of FFmpeg. `unknown` when the file does not say. */
export interface Colours {
  primaries?: string;
  transfer?: string;
  matrix?: string;
  range?: string;
}

/** The codes of ITU-T H.273. */
const PRIMARIES: Record<string, number> = {
  bt709: 1, bt470m: 4, bt470bg: 5, smpte170m: 6, smpte240m: 7, film: 8, bt2020: 9, smpte428: 10, smpte431: 11,
  smpte432: 12, ebu3213: 22,
};
const TRANSFER: Record<string, number> = {
  bt709: 1, bt470m: 4, bt470bg: 5, smpte170m: 6, smpte240m: 7, linear: 8, log100: 9, log316: 10, 'iec61966-2-4': 11,
  bt1361e: 12, 'iec61966-2-1': 13, 'bt2020-10': 14, 'bt2020-12': 15, smpte2084: 16, smpte428: 17, 'arib-std-b67': 18,
};
const MATRIX: Record<string, number> = {
  gbr: 0, bt709: 1, fcc: 4, bt470bg: 5, smpte170m: 6, smpte240m: 7, ycgco: 8, bt2020nc: 9, bt2020c: 10,
  smpte2085: 11, 'chroma-derived-nc': 12, 'chroma-derived-c': 13, ictcp: 14,
};
const UNKNOWN = 2;
const BT709 = 1;
const BT601 = 6;

/**
 * The box that names the colours of a picture. A browser goes by it where the packets do not name them.
 *
 * When the file does not say either, Chromium takes H.264 and HEVC below 720 lines for BT.601 and the rest
 * for BT.709. It does so for files only, and takes all pieces for BT.709. So this says what it would
 * take the file for, or the same video would have other colours in pieces.
 */
export function colourBox(codec: string, height: number, { primaries = '', transfer = '', matrix = '', range }: Colours): Uint8Array | [] {
  let codes = [PRIMARIES[primaries] ?? UNKNOWN, TRANSFER[transfer] ?? UNKNOWN, MATRIX[matrix] ?? UNKNOWN];
  if (codes.every((code) => code === UNKNOWN)) {
    if (codec !== 'h264' && codec !== 'hevc') return [];
    codes = Array(3).fill(height < 720 ? BT601 : BT709);
  }
  return box('colr', [0x6e, 0x63, 0x6c, 0x78], codes.flatMap((code) => [0, code]), [range === 'pc' ? 0x80 : 0]);
}
