/** Writes fragmented MP4 (ISO/IEC 14496-12), the form in which a browser takes media piece by piece. */

export type Bytes = Uint8Array | number[];

export interface Mp4Track {
  id: number;
  type: 'video' | 'audio';
  /** Units of time per second. */
  timescale: number;
  /** The sample entry, see mp4Codec. */
  entry: Uint8Array;
  width?: number;
  height?: number;
}

export interface Mp4Sample {
  data: Uint8Array;
  duration: number;
  /** Presentation time minus decoding time. Can be negative. */
  offset: number;
  key: boolean;
}

/** Samples in decoding order. The first is decoded at `time`, each other one when the one before it ends. */
export interface Mp4Run {
  track: Mp4Track;
  time: number;
  samples: Mp4Sample[];
}

export function box(type: string, ...parts: Bytes[]): Uint8Array {
  const size = parts.reduce((sum, { length }) => sum + length, 8);
  const bytes = new Uint8Array(size);
  new DataView(bytes.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** 32-bit numbers, big-endian. */
function words(...values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((value, i) => view.setInt32(i * 4, value));
  return bytes;
}

const MATRIX = words(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/** What has to come before the first fragment. */
export function writeHeader(tracks: Mp4Track[]): Uint8Array {
  const moov = box('moov',
    box('mvhd', words(0, 0, 0, 1000, 0, 0x10000, 0x1000000, 0, 0), MATRIX, words(0, 0, 0, 0, 0, 0, tracks.length + 1)),
    ...tracks.map(writeTrack),
    box('mvex', ...tracks.map(({ id }) => box('trex', words(0, id, 1, 0, 0, 0)))));
  return concat([box('ftyp', text('iso5'), words(512), text('iso5iso6mp41')), moov]);
}

function writeTrack({ id, type, timescale, entry, width = 0, height = 0 }: Mp4Track): Uint8Array {
  const video = type === 'video';
  const empty = words(0, 0);
  return box('trak',
    box('tkhd', words(3, 0, 0, id, 0, 0, 0, 0, 0, video ? 0 : 0x1000000), MATRIX, words(width << 16, height << 16)),
    box('mdia',
      box('mdhd', words(0, 0, 0, timescale, 0, 0x55c40000)),
      box('hdlr', words(0, 0), text(video ? 'vide' : 'soun'), words(0, 0, 0), [0]),
      box('minf',
        video ? box('vmhd', words(1, 0, 0)) : box('smhd', words(0, 0)),
        box('dinf', box('dref', words(0, 1), box('url ', words(1)))),
        box('stbl', box('stsd', words(0, 1), entry), box('stts', empty), box('stsc', empty),
          box('stsz', words(0, 0, 0)), box('stco', empty)))));
}

const KEY = 0x2000000;
const DEPENDS = 0x1010000;

export function writeFragment(sequence: number, runs: Mp4Run[]): Uint8Array {
  const write = (start: number) => {
    let at = start;
    return box('moof', box('mfhd', words(0, sequence)), ...runs.map(({ track, time, samples }) => {
      const offset = at;
      for (const { data } of samples) at += data.length;
      return box('traf',
        box('tfhd', words(0x20000, track.id)),
        box('tfdt', words(0x1000000, Math.floor(time / 2 ** 32), time % 2 ** 32 | 0)),
        // Version 1, in which offsets can be negative.
        box('trun', words(0x1000f01, samples.length, offset, ...samples.flatMap(({ data, duration, offset, key }) =>
          [duration, data.length, key ? KEY : DEPENDS, offset]))));
    }));
  };
  // The offsets count from the start of this box, whose size does not depend on them.
  const moof = write(write(0).length + 8);
  const media = runs.flatMap(({ samples }) => samples.map(({ data }) => data));
  const size = media.reduce((sum, { length }) => sum + length, 8);
  return concat([moof, words(size), Uint8Array.from(text('mdat')), ...media]);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

function text(value: string): number[] {
  return Array.from(value, (char) => char.charCodeAt(0));
}
