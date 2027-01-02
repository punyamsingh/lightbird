/**
 * Transport streams and AVI files mark where each part of an H.264 packet starts. MP4 files give
 * the length of each part instead, and keep the parameters of the stream in a header.
 */

const SPS = 7;
const PPS = 8;
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function splitUnits(data: Uint8Array): Uint8Array[] {
  const units: Uint8Array[] = [];
  let start = -1;
  const end = (at: number) => {
    // The zeros before the next start code belong to it. No part ends in one.
    while (at > start && !data[at - 1]) at--;
    if (start >= 0 && at > start) units.push(data.subarray(start, at));
  };
  for (let i = 2; i < data.length;) {
    if (data[i] > 1) i += 3;
    else if (data[i] === 1 && !data[i - 1] && !data[i - 2]) {
      end(i - 2);
      start = i + 1;
      i += 3;
    } else i++;
  }
  end(data.length);
  return units;
}

/** The MP4 header for a stream with start codes. `undefined` when its parameters are not in `setup`. */
export function h264Header(setup: Uint8Array): Uint8Array | undefined {
  const units = splitUnits(setup);
  const ofType = (type: number) => units.filter((unit) => (unit[0] & 31) === type);
  const [sps, pps] = [ofType(SPS), ofType(PPS)];
  if (!sps.length || !pps.length || sps[0].length < 4) return undefined;
  const list = (sets: Uint8Array[]) => sets.flatMap((unit) => [unit.length >> 8, unit.length & 255, ...unit]);
  return Uint8Array.from([1, ...sps[0].subarray(1, 4), 0xff, 0xe0 | sps.length, ...list(sps), pps.length, ...list(pps)]);
}

/** A packet with start codes, as MP4 has it. */
export function withLengths(data: Uint8Array): Uint8Array {
  const units = splitUnits(data);
  const result = new Uint8Array(units.reduce((size, unit) => size + 4 + unit.length, 0));
  const view = new DataView(result.buffer);
  let at = 0;
  for (const unit of units) {
    view.setUint32(at, unit.length);
    result.set(unit, at + 4);
    at += 4 + unit.length;
  }
  return result;
}

/** The MP4 header for AAC-LC whose packets each have a header of their own. */
export function aacHeader(sampleRate = 0, channels = 0): Uint8Array | undefined {
  const rate = AAC_RATES.indexOf(sampleRate);
  const layout = channels === 8 ? 7 : channels;
  if (rate < 0 || layout < 1 || layout > 7 || channels === 7) return undefined;
  return Uint8Array.from([2 << 3 | rate >> 1, (rate & 1) << 7 | layout << 3]);
}

/** An AAC packet without its own header, if it has one. */
export function withoutHeader(data: Uint8Array): Uint8Array {
  const marked = data.length > 9 && data[0] === 0xff && (data[1] & 0xf6) === 0xf0;
  return marked ? data.subarray(data[1] & 1 ? 7 : 9) : data;
}
