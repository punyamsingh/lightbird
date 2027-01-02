/** Width and height of one pixel, in any unit. */
export type PixelShape = [number, number];

type Read = (offset: number, length: number) => Promise<Uint8Array>;

const SEGMENT = 0x18538067;
const TRACKS = 0x1654ae6b;
const CLUSTER = 0x1f43b675;
const TRACK = 0xae;
const VIDEO = 0xe0;
const PIXEL_WIDTH = 0xb0;
const PIXEL_HEIGHT = 0xba;
const DISPLAY_WIDTH = 0x54b0;
const DISPLAY_HEIGHT = 0x54ba;
/** The description of the tracks is far smaller, unless the file is broken. */
const MAX_TRACKS_SIZE = 4 * 1024 * 1024;

interface Element {
  id: number;
  /** Where its content starts, from the start of `bytes`. */
  start: number;
  /** Infinity when the file does not say. */
  size: number;
}

/**
 * The pixel shape of each video track of a Matroska file, in file order, or `undefined` for
 * square pixels. A browser does not look for it in the packets.
 */
export async function readPixelShapes(read: Read): Promise<Array<PixelShape | undefined>> {
  for (let at = 0; ;) {
    const element = readElement(await read(at, 16), 0);
    if (!element || element.id === CLUSTER) return [];
    at += element.start;
    if (element.id === SEGMENT) continue;
    if (element.id === TRACKS) {
      if (element.size > MAX_TRACKS_SIZE) return [];
      const bytes = await read(at, element.size);
      return children(bytes).filter(({ id }) => id === TRACK).flatMap((track) => {
        const video = children(contentOf(bytes, track)).find(({ id }) => id === VIDEO);
        return video ? [shapeOf(contentOf(contentOf(bytes, track), video))] : [];
      });
    }
    at += element.size;
    if (!Number.isFinite(at)) return [];
  }
}

function shapeOf(video: Uint8Array): PixelShape | undefined {
  const values = new Map(children(video).map((element) => [
    element.id, contentOf(video, element).reduce((value, byte) => value * 256 + byte, 0),
  ]));
  const width = values.get(PIXEL_WIDTH);
  const height = values.get(PIXEL_HEIGHT);
  if (!width || !height) return undefined;
  const across = (values.get(DISPLAY_WIDTH) || width) * height;
  const down = (values.get(DISPLAY_HEIGHT) || height) * width;
  if (across === down) return undefined;
  const divisor = gcd(across, down);
  const shape: PixelShape = [across / divisor, down / divisor];
  // The numbers have to fit in 32 bits.
  return Math.max(...shape) < 2 ** 31 ? shape : undefined;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

const contentOf = (bytes: Uint8Array, { start, size }: Element) => bytes.subarray(start, start + size);

function children(bytes: Uint8Array): Element[] {
  const found: Element[] = [];
  for (let at = 0; at < bytes.length;) {
    const element = readElement(bytes, at);
    if (!element) break;
    found.push(element);
    at = element.start + element.size;
  }
  return found;
}

/** An identifier and a size, each with its own length in the leading zeros of its first byte. */
function readElement(bytes: Uint8Array, at: number): Element | undefined {
  const idLength = Math.clz32(bytes[at]) - 23;
  const sizeLength = Math.clz32(bytes[at + idLength]) - 23;
  const start = at + idLength + sizeLength;
  if (idLength > 4 || sizeLength > 8 || !(start <= bytes.length)) return undefined;
  const id = bytes.subarray(at, at + idLength).reduce((value, byte) => value * 256 + byte, 0);
  const unknown = bytes.subarray(at + idLength, start).every((byte, i) => byte === (i ? 255 : 255 >> (sizeLength - 1)));
  const first = bytes[at + idLength] & (255 >> sizeLength);
  const size = bytes.subarray(at + idLength + 1, start).reduce((value, byte) => value * 256 + byte, first);
  return { id, start, size: unknown ? Infinity : size };
}
