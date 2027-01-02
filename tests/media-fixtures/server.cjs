'use strict';

const { createReadStream } = require('node:fs');
const { mkdtemp, rm, stat } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { extname, join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { generateFixtures, hlsDuration, subtitles, subtitleSegment } = require('./generate.cjs');

const mediaNames = new Set([
  'native.mp4', 'native.webm', 'audio-only.m4a', 'audio-with-unsupported-video.mkv',
  'video-only.mkv', 'hevc.mkv', 'colours.mkv', 'audio-only.mkv', 'legacy.avi', 'divx.avi', 'h264.avi', 'mpeg2.mkv', 'mpeg2.avi',
  'broadcast.ts', 'camera.m2ts', 'web.flv', 'disc.mpg', 'media.wmv', 'vc1.wmv', 'wmv9.wmv', 'sorenson.flv', 'tracks.mkv', 'languages.mkv', 'styled.ass', 'bitmap.sup',
  'subtitles.mkv', 'subtitles.ts', 'subtitles.mp4', 'benchmark-tracks.mkv', 'benchmark-dolby.mkv', 'long-gop.mp4', 'uhd-h264.mp4', 'uhd-hevc.mp4',
]);
const contentTypes = {
  '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.ass': 'text/plain; charset=utf-8', '.sup': 'application/octet-stream',
  '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.m2ts': 'video/mp2t',
  '.flv': 'video/x-flv', '.mpg': 'video/mpeg', '.wmv': 'video/x-ms-wmv', '.vtt': 'text/vtt; charset=utf-8',
};
const chunkBytes = 64 * 1024;
const slowChunkBytes = 4096;
const slowDelayMs = 60;
const largeSize = 4 * 1024 ** 3;
const zeroChunk = Buffer.alloc(chunkBytes);

function getRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1] && Number(match[2]) === 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

// Present a valid fast-start MP4 followed by an extended-size free box.
// Only the requested slices of the box are generated, so even a suffix request is cheap.
async function* readBytes(file, fileSize, size, start, end, step, signal) {
  if (start < fileSize) {
    yield* createReadStream(file, { start, end: Math.min(end, fileSize - 1), highWaterMark: step, signal });
  }
  if (end < fileSize) return;
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write('free', 4, 'ascii');
  header.writeBigUInt64BE(BigInt(size - fileSize), 8);
  if (start < fileSize + header.length) {
    yield header.subarray(Math.max(0, start - fileSize), end - fileSize + 1);
  }
  for (let offset = Math.max(start, fileSize + header.length); offset <= end; offset += step) {
    signal.throwIfAborted();
    yield zeroChunk.subarray(0, Math.min(step, end + 1 - offset));
  }
}

function livePlaylist(elapsed, segment) {
  const windowSize = 4;
  const first = Math.floor(elapsed / 1000);
  const playlist = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:1', '#EXT-X-INDEPENDENT-SEGMENTS',
    `#EXT-X-MEDIA-SEQUENCE:${first}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / hlsDuration)}`];
  for (let sequence = first; sequence < first + windowSize; sequence++) {
    if (sequence > first && sequence % hlsDuration === 0) playlist.push('#EXT-X-DISCONTINUITY');
    playlist.push('#EXTINF:1.000000,', segment(sequence));
  }
  return Buffer.from(playlist.join('\n') + '\n');
}

function findAsset(name, elapsed) {
  if (mediaNames.has(name)) return { path: name };
  if (name === 'large.mp4') return { path: 'native.mp4', size: largeSize };
  if (name === 'hls/channel') return { path: 'hls/master.m3u8', type: 'text/plain' };
  if (name === 'hls/master.m3u8' || name === 'live/master.m3u8') return { path: 'hls/master.m3u8' };
  if (name === 'live/subtitles.m3u8') return { path: 'hls/subtitles.m3u8' };
  if (/^hls\/((subtitles|dubbed|captions)\.m3u8|(audio|cc)\/(index\.m3u8|\d+\.ts)|(en|es|signs|carteles)(\.m3u8|-[0-7]\.vtt))$/.test(name)) {
    return { path: name };
  }
  const caption = /^live\/(en|es|signs)(?:\.m3u8|-(\d+)\.vtt)$/.exec(name);
  if (caption) {
    const [, id, number] = caption;
    if (number === undefined) return { content: livePlaylist(elapsed, sequence => `${id}-${sequence}.vtt`) };
    // The number in the cue tells the segments of different loops apart.
    const { cue } = subtitles.find(track => track.id === id);
    return { content: Buffer.from(subtitleSegment(Number(number) % hlsDuration, `${cue} ${number}`)) };
  }
  const variant = /^(hls|live)\/(low|high)\/(index\.m3u8|(\d+)\.ts)$/.exec(name);
  if (!variant) return null;
  const [, kind, quality, asset, sequence] = variant;
  if (kind === 'hls') {
    if (sequence !== undefined && Number(sequence) >= hlsDuration) return null;
    return { path: `hls/${quality}/${asset}` };
  }
  if (asset === 'index.m3u8') return { content: livePlaylist(elapsed, number => `${number}.ts`) };
  if (!Number.isSafeInteger(Number(sequence))) return null;
  return { path: `hls/${quality}/${Number(sequence) % hlsDuration}.ts` };
}

async function serve(directory, request, response, elapsed) {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range');
  response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'OPTIONS') {
    return response.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Range',
    }).end();
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    return response.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' }).end();
  }
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/stream') return response.writeHead(302, { Location: '/range/hls/channel' }).end();
  const match = /^\/(range|ignore-range|slow|fail)\/(.+)$/.exec(pathname);
  const asset = match && findAsset(match[2], elapsed);
  if (!asset) return response.writeHead(404).end();
  const [, mode, name] = match;
  if (mode === 'fail') return response.writeHead(503).end();

  const file = asset.path && join(directory, asset.path);
  const info = file && await stat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (file && !info) return response.writeHead(404).end();
  const fileSize = file ? info.size : asset.content.length;
  const size = asset.size ?? fileSize;
  const acceptsRange = mode !== 'ignore-range';
  response.setHeader('Accept-Ranges', acceptsRange ? 'bytes' : 'none');
  response.setHeader('Content-Type', asset.type ?? contentTypes[extname(name)]);
  const range = acceptsRange && request.headers.range;
  const bytes = range ? getRange(range, size) : { start: 0, end: size - 1 };
  if (!bytes) return response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
  const { start, end } = bytes;
  if (range) response.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  response.writeHead(range ? 206 : 200, { 'Content-Length': end - start + 1 });
  if (request.method === 'HEAD') return response.end();

  const controller = new AbortController();
  response.once('close', () => {
    if (!response.writableFinished) controller.abort();
  });
  const { signal } = controller;
  const step = mode === 'slow' ? slowChunkBytes : chunkBytes;
  const source = file
    ? readBytes(file, fileSize, size, start, end, step, signal)
    : [asset.content.subarray(start, end + 1)];
  await pipeline(async function* () {
    for await (const chunk of source) {
      if (mode === 'slow') await delay(slowDelayMs, undefined, { signal });
      yield chunk;
    }
  }, response, { signal });
}

async function startFixtureServer(directory, { port = 0, now = () => performance.now() } = {}) {
  const began = now();
  const server = createServer((request, response) => {
    serve(directory, request, response, now() - began).catch(error => {
      if (response.destroyed) return;
      console.error(error);
      if (response.headersSent) response.destroy(error);
      else response.writeHead(500).end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

async function withFixtures(run, options) {
  const directory = await mkdtemp(join(tmpdir(), 'lightbird-media-'));
  try {
    generateFixtures(directory, options);
    const server = await startFixtureServer(directory, options);
    try {
      return await run(server.url, directory);
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (require.main === module) {
  withFixtures(async (url, directory) => {
    console.log(`Media fixtures at ${url}/range/ (files in ${directory})`);
    await new Promise(resolve => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
  }, { port: Number(process.env.MEDIA_FIXTURE_PORT || 9003) }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { startFixtureServer, withFixtures };
