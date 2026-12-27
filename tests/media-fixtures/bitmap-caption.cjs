'use strict';

// A PGS display set containing a tiny white "HI" bitmap and a second set to clear it.
// PGS timestamps are in 90 kHz ticks and multi-byte fields are big-endian.
function bitmapCaption() {
  const glyphs = [
    '#...#.###',
    '#...#..#.',
    '#...#..#.',
    '#####..#.',
    '#...#..#.',
    '#...#..#.',
    '#...#.###',
  ];
  const scale = 4;
  const width = glyphs[0].length * scale;
  const height = glyphs.length * scale;
  const pixels = [];
  for (const row of glyphs) {
    const line = [...row].flatMap(pixel => Array(scale).fill(pixel === '#' ? 1 : 2));
    for (let repeat = 0; repeat < scale; repeat++) pixels.push(...line, 0, 0);
  }

  function segment(time, type, payload = Buffer.alloc(0)) {
    const header = Buffer.alloc(13);
    header.write('PG');
    header.writeUInt32BE(time * 90000, 2);
    header.writeUInt32BE(time * 90000, 6);
    header[10] = type;
    header.writeUInt16BE(payload.length, 11);
    return Buffer.concat([header, payload]);
  }

  const x = (320 - width) / 2;
  const y = 144;
  const display = Buffer.from([1, 64, 0, 180, 0x10]); // 320×180 canvas, 24 fps
  const object = Buffer.alloc(11);
  object[3] = 0xc0; // Single object fragment (first and last).
  object.writeUIntBE(pixels.length + 4, 4, 3);
  object.writeUInt16BE(width, 7);
  object.writeUInt16BE(height, 9);

  return Buffer.concat([
    segment(1, 0x16, Buffer.concat([display, Buffer.from([0, 0, 0x80, 0, 0, 1, 0, 0, 0, 0, 0, x, 0, y])])),
    segment(1, 0x17, Buffer.from([1, 0, 0, x, 0, y, 0, width, 0, height])),
    segment(1, 0x14, Buffer.from([0, 0, 1, 235, 128, 128, 255, 2, 16, 128, 128, 0])),
    segment(1, 0x15, Buffer.concat([object, Buffer.from(pixels)])),
    segment(1, 0x80),
    segment(3, 0x16, Buffer.concat([display, Buffer.from([0, 1, 0, 0, 0, 0])])),
    segment(3, 0x80),
  ]);
}

module.exports = { bitmapCaption };
