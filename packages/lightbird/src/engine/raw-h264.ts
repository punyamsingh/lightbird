/** A picture in YUV 4:2:0 with 8 bits. Each plane can have bytes after each of its lines. */
export interface RawPicture {
  width: number;
  height: number;
  planes: Uint8Array[];
  strides: number[];
}

/** Bytes of a macroblock: its type, and then the samples of 16 by 16 pixels as they are. */
const BLOCK = 2 + 384;
/** Type 25, I_PCM, with the zeros that fill up the byte. */
const TYPE = [0x0d, 0];

class Bits {
  private bits = '';

  /** `length` bits. */
  u(value: number, length: number): this {
    this.bits += value.toString(2).padStart(length, '0');
    return this;
  }

  /** The codes of variable length that the standard calls ue(v). */
  ue(...values: number[]): this {
    for (const value of values) {
      const code = (value + 1).toString(2);
      this.bits += code.padStart(code.length * 2 - 1, '0');
    }
    return this;
  }

  /** Filled up with zeros. */
  bytes(): number[] {
    return (this.bits.match(/.{1,8}/g) ?? []).map((byte) => parseInt(byte.padEnd(8, '0'), 2));
  }

  /** As the end of a unit: a one, then zeros. Three bytes that look like a marker are broken up. */
  unit(type: number): number[] {
    const bytes = [type, ...this.u(1, 1).bytes()];
    for (let i = 2; i < bytes.length; i++) {
      if (!bytes[i - 1] && !bytes[i - 2] && bytes[i] < 4) bytes.splice(i++, 0, 3);
    }
    return bytes;
  }
}

/** The smallest level whose pictures can be this large, of those a browser may ask a decoder for. */
function levelFor(blocks: number): number {
  return ([[1620, 30], [3600, 31], [8192, 40], [22080, 50]] as const).find(([most]) => blocks <= most)?.[1] ?? 51;
}

const u16 = (value: number): number[] => [value >> 8, value & 255];

/**
 * Writes pictures as H.264 without compressing them, so that every browser can show what was decoded
 * here. H.264 allows blocks that hold plain samples. They cost next to no time to write or read, but
 * a picture takes as much room as it does in memory.
 */
export class RawH264 {
  readonly name: string;
  /** The contents of an `avcC` box. */
  readonly setup: Uint8Array;
  /** Bytes of each picture. */
  readonly size: number;
  private readonly columns: number;
  private readonly rows: number;
  private odd = 0;

  constructor(readonly width: number, readonly height: number) {
    const columns = this.columns = (width + 15) >> 4;
    const rows = this.rows = (height + 15) >> 4;
    const level = levelFor(columns * rows);
    const profile = [0x42, 0xc0, level];
    const settings = new Bits().u(profile[0], 8).u(profile[1], 8).u(level, 8)
      // Pictures are shown in the order in which they come.
      .ue(0, 0, 2, 1).u(0, 1).ue(columns - 1, rows - 1).u(0b11, 2)
      .u(1, 1).ue(0, (columns * 16 - width) >> 1, 0, (rows * 16 - height) >> 1)
      // No picture has to wait for a later one.
      .u(1, 1).u(0, 8).u(1, 1).u(0, 1).ue(0, 0, 16, 16, 0, 1)
      .unit(0x67);
    const picture = new Bits().ue(0, 0).u(0, 2).ue(0, 0, 0).u(0, 3).ue(0, 0, 0).u(0b100, 3).unit(0x68);
    this.setup = Uint8Array.from([
      1, ...profile, 0xff, 0xe1, ...u16(settings.length), ...settings, 1, ...u16(picture.length), ...picture,
    ]);
    this.name = `avc1.${profile.map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    this.size = 4 + this.start().length + columns * rows * BLOCK - TYPE.length + 1;
  }

  /** The start of a unit up to the samples of its first block. */
  private start(): number[] {
    return [0x65, ...new Bits().ue(0, 7, 0).u(0, 4).ue(this.odd).u(0, 2).ue(0, 1).ue(25).bytes()];
  }

  /** One sample of an MP4 file. Each can be shown without any other. */
  write({ width, height, planes, strides }: RawPicture): Uint8Array {
    if (width !== this.width || height !== this.height) throw new RangeError('The picture has another size.');
    const { columns, rows } = this;
    // Two key frames in a row must have different numbers.
    this.odd ^= 1;
    const start = this.start();
    const bytes = new Uint8Array(this.size);
    new DataView(bytes.buffer).setUint32(0, bytes.length - 4);
    bytes.set(start, 4);
    const first = 4 + start.length - TYPE.length;
    for (let plane = 0; plane < 3; plane++) {
      const side = plane ? 8 : 16;
      const from = planes[plane];
      const stride = strides[plane];
      const right = ((plane ? width + 1 >> 1 : width)) - 1;
      const bottom = ((plane ? height + 1 >> 1 : height)) - 1;
      const inBlock = TYPE.length + (plane ? 256 + (plane - 1) * 64 : 0);
      for (let y = 0; y < rows * side; y++) {
        // Beyond the edge the last samples repeat. The browser cuts that off.
        const line = Math.min(y, bottom) * stride;
        let to = first + (y / side | 0) * columns * BLOCK + inBlock + (y % side) * side;
        for (let column = 0; column < columns; column++, to += BLOCK) {
          const x = column * side;
          for (let i = 0; i < side; i++) {
            const at = x + i;
            // Without zeros among the samples, nothing in them can look like a marker.
            bytes[to + i] = from[line + (at < right ? at : right)] || 1;
          }
        }
      }
    }
    for (let block = 1; block < columns * rows; block++) bytes.set(TYPE, first + block * BLOCK);
    bytes[bytes.length - 1] = 0x80;
    return bytes;
  }
}
