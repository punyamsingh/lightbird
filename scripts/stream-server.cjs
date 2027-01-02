'use strict';

/** The recordings and the servers of the browser checks for streams. */

const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');

/** A name without an extension is a manifest whose address does not tell what it is. */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mp4': 'video/mp4', '.mpd': 'application/dash+xml', stream: 'application/dash+xml' };

/**
 * Splits a recording in `fixtures` into the part every segment needs, and one segment for each
 * fragment. They are fragmented MP4 files, 8 seconds of VP9 and of Opus, with a fragment for each second.
 */
function readRecording(name) {
  const file = readFileSync(join(__dirname, 'fixtures', name));
  const boxes = [];
  for (let at = 0; at < file.length; at += file.readUInt32BE(at)) {
    boxes.push({ type: file.toString('latin1', at + 4, at + 8), bytes: file.subarray(at, at + file.readUInt32BE(at)) });
  }
  const moov = boxes.find(({ type }) => type === 'moov').bytes;
  const mdhd = moov.indexOf('mdhd') + 4;
  const timescale = moov.readUInt32BE(mdhd + (moov[mdhd] ? 20 : 12));
  const segments = boxes.flatMap(({ type, bytes }, i) => type === 'moof' ? [Buffer.concat([bytes, boxes[i + 1].bytes])] : []);
  const starts = segments.map(bytes => {
    const tfdt = bytes.indexOf('tfdt') + 4;
    return (bytes[tfdt] ? Number(bytes.readBigUInt64BE(tfdt + 4)) : bytes.readUInt32BE(tfdt + 4)) / timescale;
  });
  return {
    segments,
    timescale,
    /** The start of each segment in units of the time scale, and the end of the last. */
    ticks: [...starts, starts.at(-1) + 1].map(start => Math.round(start * timescale)),
    init: Buffer.concat(boxes.slice(0, boxes.findIndex(({ type }) => type === 'moof')).map(({ bytes }) => bytes)),
    durations: starts.map((start, i) => (starts[i + 1] ?? start + 1) - start),
  };
}

/**
 * Serves `/<token>/<file>`. `tokens` decides about each address: true lets it pass, false refuses it,
 * a function decides for each file, and can wait, and `{ location }` sends it to another origin.
 * `contentOf` returns the content of a file, or nothing when there is no such file.
 */
async function startOrigin(host, tokens, contentOf) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const [, token, name] = new URL(request.url, 'http://localhost').pathname.split('/');
    const rule = tokens.get(token) ?? false;
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] ?? 'Range');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'OPTIONS') return response.writeHead(204).end();
    requests.push({ token, name, headers: request.headers });
    if (rule.location) return response.writeHead(302, { Location: `${rule.location}/${name}` }).end();
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range) ?? [];
    if (!(typeof rule === 'function' ? await rule(name, Number(from ?? 0), response) : rule)) {
      if (!response.headersSent && !response.destroyed) response.writeHead(403).end();
      return;
    }
    const body = Buffer.from(contentOf(name) ?? '');
    response.setHeader('Content-Type', TYPES[/\.\w+$/.exec(name)?.[0] ?? name] ?? 'application/octet-stream');
    response.setHeader('Accept-Ranges', 'bytes');
    if (from === undefined || Number(from) >= body.length) return response.writeHead(body.length ? 200 : 404).end(body);
    const end = to ? Math.min(Number(to), body.length - 1) : body.length - 1;
    response.writeHead(206, { 'Content-Range': `bytes ${from}-${end}/${body.length}` }).end(body.subarray(Number(from), end + 1));
  });
  await new Promise(resolve => server.listen(0, host, resolve));
  const { port } = server.address();
  return {
    url: `http://${host === '127.0.0.1' ? host : 'localhost'}:${port}`,
    requests,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/** Lets everything pass until `name` is asked for, and refuses from there once `expire` is called. */
function expiring(isRefused) {
  let expire;
  let expired = false;
  const gate = new Promise(resolve => { expire = resolve; }).then(() => { expired = true; });
  return {
    expire,
    expired: gate,
    isExpired: () => expired,
    rule: async name => {
      if (!expired && !isRefused(name)) return true;
      await gate;
      return false;
    },
  };
}

module.exports = { readRecording, startOrigin, expiring };
