import { colourBox, type Colours } from './colour-box';
import { box, type Bytes } from './mp4-writer';
import { aacHeader, h264Header, withLengths, withoutHeader } from './packet-form';
import type { PixelShape } from './pixel-shape';

/** How the packets of a stream are described in an MP4 file. */
export interface Mp4Codec {
  /** As in `codecs="…"`. */
  name: string;
  /** The sample entry. */
  entry: Uint8Array;
  /** Samples that one packet of audio can have. */
  frames?: number[];
  /** Set when the packets have another form than in an MP4 file. See `toMp4`. */
  form?: 'start codes' | 'headers';
}

/** A packet of a stream as an MP4 file has it. Copies it out of the memory of the engine. */
export function toMp4({ form }: Mp4Codec, packet: Uint8Array): Uint8Array {
  if (form === 'start codes') return withLengths(packet);
  return (form ? withoutHeader(packet) : packet).slice();
}

export interface CodecSource extends Colours {
  codec: string;
  profileName?: string;
  width?: number;
  height?: number;
  pixelShape?: PixelShape;
  channels?: number;
  sampleRate?: number;
}

const u16 = (value: number): number[] => [value >> 8 & 255, value & 255];
const u32 = (value: number): number[] => [...u16(value >>> 16), ...u16(value & 0xffff)];
const hex = (value: number) => value.toString(16).padStart(2, '0');
const two = (value: number) => String(value).padStart(2, '0');

/**
 * `setup` is the codec's own header. `undefined` for a stream that does not fit in an MP4 file
 * as it is, or that no browser plays there.
 */
export function mp4Codec(stream: CodecSource, setup: Uint8Array): Mp4Codec | undefined {
  const video = (type: string, name: string, config: Uint8Array): Mp4Codec => ({
    name,
    entry: box(type, [0, 0, 0, 0, 0, 0, 0, 1], new Uint8Array(16), u16(stream.width ?? 0), u16(stream.height ?? 0),
      u32(0x480000), u32(0x480000), u32(0), u16(1), new Uint8Array(32), u16(24), u16(0xffff), config,
      colourBox(stream.codec, stream.height ?? 0, stream), stream.pixelShape ? box('pasp', ...stream.pixelShape.map(u32)) : []),
  });
  const audio = (type: string, name: string, config: Uint8Array, frames: number[]): Mp4Codec | undefined => {
    const { channels, sampleRate } = stream;
    if (!channels || !sampleRate) return undefined;
    return {
      name,
      entry: box(type, [0, 0, 0, 0, 0, 0, 0, 1], new Uint8Array(8), u16(channels), u16(16), u32(0),
        u16(sampleRate > 0xffff ? 0 : sampleRate), u16(0), config),
      frames,
    };
  };

  switch (stream.codec) {
    case 'h264': {
      // Anything else than this header means packets with start codes.
      const ready = setup.length >= 7 && setup[0] === 1;
      const header = ready ? setup : h264Header(setup);
      return header && {
        ...video('avc1', `avc1.${hex(header[1])}${hex(header[2])}${hex(header[3])}`, box('avcC', header)),
        ...(!ready && { form: 'start codes' as const }),
      };
    }
    case 'hevc':
      if (setup.length < 23 || setup[0] !== 1) return undefined;
      return video('hvc1', hevcName(setup), box('hvcC', setup));
    case 'av1': {
      if (setup.length < 4 || setup[0] !== 0x81) return undefined;
      const [, level, flags] = setup;
      const depth = flags & 0x40 ? (flags & 0x20 ? 12 : 10) : 8;
      return video('av01', `av01.${level >> 5}.${two(level & 31)}${flags & 0x80 ? 'H' : 'M'}.${two(depth)}`, box('av1C', setup));
    }
    case 'vp9': {
      const profile = Number(/\d$/.exec(stream.profileName ?? '')?.[0]);
      // The others have more colour detail than any browser decodes.
      if (profile !== 0 && profile !== 2) return undefined;
      const depth = profile ? 10 : 8;
      // Level 5.1, which decoders do not hold it to. The colours are in a box of their own or follow from the packets.
      return video('vp09', `vp09.${two(profile)}.51.${two(depth)}`,
        box('vpcC', [1, 0, 0, 0, profile, 51, depth << 4 | 1 << 1, 2, 2, 2, 0, 0]));
    }
    case 'aac': {
      if (!setup.length && stream.profileName === 'LC') {
        const header = aacHeader(stream.sampleRate, stream.channels);
        const codec = header && mp4Codec(stream, header);
        return codec && { ...codec, form: 'headers' };
      }
      if (setup.length < 2) return undefined;
      let type = setup[0] >> 3;
      if (type === 31) type = 32 + ((setup[0] & 7) << 3 | setup[1] >> 5);
      return audio('mp4a', `mp4a.40.${type}`, esds(0x40, setup), [960, 1024, 1920, 2048]);
    }
    case 'mp3':
      return (stream.sampleRate ?? 0) >= 32000
        ? audio('mp4a', 'mp4a.6B', esds(0x6b), [1152])
        : audio('mp4a', 'mp4a.69', esds(0x69), [576]);
    case 'flac':
      if (setup.length < 34) return undefined;
      return audio('fLaC', 'flac', box('dfLa', u32(0), [0x80, 0, 0, 34], setup.subarray(0, 34)), [setup[2] << 8 | setup[3]]);
    case 'opus': {
      if (setup.length < 19) return undefined;
      const view = new DataView(setup.buffer, setup.byteOffset, setup.byteLength);
      return audio('Opus', 'opus', box('dOps', [0, setup[9]], u16(view.getUint16(10, true)), u32(view.getUint32(12, true)),
        u16(view.getUint16(16, true)), setup.subarray(18)), [120, 240, 480, 960, 1920, 2880]);
    }
    default:
      return undefined;
  }
}

function hevcName(setup: Uint8Array): string {
  const view = new DataView(setup.buffer, setup.byteOffset, setup.byteLength);
  let flags = view.getUint32(2);
  let reversed = 0;
  for (let i = 0; i < 32; i++, flags >>>= 1) reversed = (reversed << 1 | flags & 1) >>> 0;
  const constraints = Array.from(setup.subarray(6, 12));
  while (constraints.length && !constraints[constraints.length - 1]) constraints.pop();
  return [
    'hvc1',
    ['', 'A', 'B', 'C'][setup[1] >> 6] + (setup[1] & 31),
    reversed.toString(16).toUpperCase(),
    (setup[1] & 32 ? 'H' : 'L') + setup[12],
    ...constraints.map((value) => value.toString(16).toUpperCase()),
  ].join('.');
}

function esds(objectType: number, setup?: Uint8Array): Uint8Array {
  const descriptor = (tag: number, ...parts: Bytes[]): number[] => {
    const body = parts.flatMap((part) => Array.from(part));
    return [tag, 0x80, 0x80, 0x80 | body.length >> 7, body.length & 127, ...body];
  };
  return box('esds', u32(0), descriptor(3, [0, 0, 0],
    descriptor(4, [objectType, 0x15, 0, 0, 0], u32(0), u32(0), setup ? descriptor(5, setup) : []),
    descriptor(6, [2])));
}
