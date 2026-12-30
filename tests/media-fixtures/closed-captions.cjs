'use strict';

const startCode = Buffer.from([0, 0, 1]);

/** Sets the top bit so that the byte has an odd number of ones, as CEA-608 requires. */
function withParity(byte) {
  let ones = 0;
  for (let bit = 0; bit < 7; bit++) ones += (byte >> bit) & 1;
  return ones % 2 ? byte : byte | 0x80;
}

/** The CEA-608 byte pair of each frame, for pop-on captions on channel CC1. */
function captionPairs(cues, fps) {
  const pairs = new Map();
  for (const { start, end, text } of cues) {
    // Resume caption loading, erase the hidden caption, then row 15.
    const load = [[0x14, 0x20], [0x14, 0x2e], [0x14, 0x70]];
    for (let i = 0; i < text.length; i += 2) load.push([text.charCodeAt(i), text.charCodeAt(i + 1) || 0]);
    const first = start * fps - load.length;
    load.forEach((pair, index) => pairs.set(first + index, pair));
    pairs.set(start * fps, [0x14, 0x2f]); // Show the loaded caption.
    pairs.set(end * fps, [0x14, 0x2c]); // Erase it.
  }
  return pairs;
}

/** An SEI unit with ATSC A/53 caption data. */
function captionUnit([first, second]) {
  return Buffer.from([0, 0, 0, 1, 0x06, 0x04, 14, 0xb5, 0x00, 0x31, ...Buffer.from('GA94'), 0x03, 0x41, 0xff,
    0xfc, withParity(first), withParity(second), 0xff, 0x80]);
}

/**
 * Puts captions into raw H.264 that has one slice per frame and no B-frames, so that the
 * order of the slices is the order of the frames.
 */
function addClosedCaptions(h264, cues, fps) {
  const pairs = captionPairs(cues, fps);
  const output = [];
  let frame = 0;
  let copied = 0;
  for (let at = h264.indexOf(startCode); at !== -1; at = h264.indexOf(startCode, at + 3)) {
    const type = h264[at + 3] & 0x1f;
    if (type !== 1 && type !== 5) continue;
    const unit = at > 0 && h264[at - 1] === 0 ? at - 1 : at;
    output.push(h264.subarray(copied, unit), captionUnit(pairs.get(frame++) ?? [0, 0]));
    copied = unit;
  }
  output.push(h264.subarray(copied));
  return Buffer.concat(output);
}

module.exports = { addClosedCaptions };
