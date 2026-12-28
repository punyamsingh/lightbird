'use strict';

const { createReadStream } = require('node:fs');
const { readFile, stat } = require('node:fs/promises');
const { createServer, request } = require('node:http');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');

const moviVersion = '0.4.1';
const moviCommit = 'eaaa3088aba65454176a180ece2a2ef2af513fa3';
const isolation = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
};
const hopHeaders = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade'];

async function checkMovi(directory) {
  const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  if (pkg.name !== 'movi-player' || pkg.version !== moviVersion) {
    throw new Error(`Use the extracted npm package movi-player@${moviVersion}`);
  }
  await stat(join(directory, 'dist', 'element.global.js'));
  return `movi-player@${moviVersion} (${moviCommit})`;
}

function proxy(incoming, outgoing, target, path) {
  const headers = { ...incoming.headers, host: target.host, 'accept-encoding': 'identity' };
  for (const name of hopHeaders) delete headers[name];
  delete headers['x-lightbird-benchmark'];
  const upstream = request(target, { path, method: incoming.method, headers }, received => {
    const headers = { ...received.headers, ...isolation };
    for (const name of hopHeaders) delete headers[name];
    outgoing.writeHead(received.statusCode, headers);
    pipeline(received, outgoing).catch(() => received.destroy());
  });
  outgoing.on('close', () => upstream.destroy());
  upstream.on('error', () => {
    if (!outgoing.headersSent && !outgoing.destroyed) outgoing.writeHead(502).end();
  });
  incoming.pipe(upstream);
}

async function openOrigin({ baseline, candidate, fixture, movi, onLiveRequest }) {
  const backends = { baseline: new URL(baseline), candidate: new URL(candidate) };
  const fixtureServer = new URL(fixture);
  let transfers;
  const server = createServer(async (incoming, outgoing) => {
    const path = incoming.url;
    if (transfers) watchResponseBytes(outgoing, transfers, path.startsWith('/media/'));
    if (path.startsWith('/media/')) {
      if (path.startsWith('/media/range/live/')) onLiveRequest();
      proxy(incoming, outgoing, fixtureServer, path.slice('/media'.length));
      return;
    }
    if (path === '/benchmark-movi') {
      outgoing.writeHead(200, { ...isolation, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      outgoing.end(`<!doctype html><meta charset="utf-8"><title>Movi playback benchmark</title>
        <script src="/benchmark-movi-assets/element.global.js"></script>
        <movi-player controls autoplay style="display:block;width:100%;height:100vh"></movi-player>
        <input type="file" hidden aria-label="Open benchmark media">`);
      return;
    }
    const asset = /^\/benchmark-movi-assets\/(element\.global\.js|movi\.wasm)$/.exec(path);
    if (asset) {
      try {
        const file = join(movi, 'dist', asset[1]);
        const { size } = await stat(file);
        outgoing.writeHead(200, {
          ...isolation, 'content-length': size, 'cache-control': 'public, max-age=31536000, immutable',
          'content-type': asset[1].endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8',
        });
        if (incoming.method === 'HEAD') outgoing.end();
        else await pipeline(createReadStream(file), outgoing);
      } catch (error) {
        if (!outgoing.headersSent && !outgoing.destroyed) outgoing.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
      }
      return;
    }
    const target = backends[incoming.headers['x-lightbird-benchmark']];
    if (target instanceof URL) proxy(incoming, outgoing, target, path);
    else outgoing.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    startTransferSample() {
      const sample = [];
      transfers = sample;
      return until => summarizeTransfers(sample, until);
    },
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

function watchResponseBytes(response, transfers, media) {
  const record = (chunk, encoding) => {
    if (typeof chunk === 'string' || ArrayBuffer.isView(chunk)) {
      const bytes = typeof chunk === 'string'
        ? Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined)
        : chunk.byteLength;
      transfers.push({ at: performance.timeOrigin + performance.now(), bytes, media });
    }
  };
  for (const method of ['write', 'end']) {
    const original = response[method];
    response[method] = function (chunk, encoding, ...args) {
      record(chunk, encoding);
      return original.call(this, chunk, encoding, ...args);
    };
  }
}

function summarizeTransfers(transfers, until) {
  const total = { bytes: 0, mediaBytes: 0 };
  for (const transfer of transfers) {
    if (transfer.at > until) continue;
    total.bytes += transfer.bytes;
    if (transfer.media) total.mediaBytes += transfer.bytes;
  }
  return total;
}

module.exports = { checkMovi, openOrigin, summarizeTransfers };
