/**
 * A site with two made-up accounts, for this computer only: anybody who opens it can sign in as either.
 * In your site, your own sign-in and your own database take the place of this file.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { S3Client } from '@aws-sdk/client-s3';
import { createDelivery } from '../delivery.mjs';
import { buildBucket } from './media.mjs';
import { startStore } from './store.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(here, '../public');
const PLAYER = join(dirname(fileURLToPath(import.meta.resolve('@lightbird/player/custom-elements.json'))), 'embed');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
const BUCKET = 'private-media';

/** Who may watch what. The key never leaves the server by itself, only inside a signed address. */
const LIBRARY = [
  { id: 'harbour', owner: 'ana', title: 'Harbour (one file)', key: 'accounts/ana/harbour/film.mp4' },
  { id: 'lecture', owner: 'ana', title: 'Lecture (stream)', key: 'accounts/ana/lecture/main.m3u8' },
  { id: 'garden', owner: 'ben', title: 'Garden (one file)', key: 'accounts/ben/garden/film.mp4' },
];

export async function startDemo({ port = 0, lifetime = 300, log = () => {}, player = PLAYER } = {}) {
  let ahead = 0;
  const now = () => new Date(Date.now() + ahead);
  const credentials = { accessKeyId: `DEMO${randomBytes(8).toString('hex').toUpperCase()}`, secretAccessKey: randomBytes(30).toString('base64') };
  const cors = JSON.parse(readFileSync(join(here, '../bucket-cors.json'), 'utf8'));
  const store = await startStore({ bucket: BUCKET, files: buildBucket(), credentials, cors, now });
  const client = new S3Client({ endpoint: store.url, region: 'us-east-1', forcePathStyle: true, credentials });

  const sessions = new Map();
  const removed = new Set();
  const getUser = request => sessions.get(/(?:^|;\s*)session=([\w-]+)/.exec(request.headers.get('cookie') ?? '')?.[1]);
  const mediaOf = user => LIBRARY.filter(({ id, owner }) => owner === user && !removed.has(id));
  const deliver = createDelivery({
    client, bucket: BUCKET, lifetime, log, now, getUser,
    findMedia: (user, id) => mediaOf(user).find(media => media.id === id),
  });

  function file(pathname) {
    const path = pathname.startsWith('/player/') ? join(player, pathname.slice(8)) : join(PUBLIC, pathname === '/' ? 'index.html' : pathname);
    const allowed = path.startsWith(player) || path.startsWith(PUBLIC);
    if (!allowed || !statSync(path, { throwIfNoEntry: false })?.isFile()) return new Response('Not found', { status: 404 });
    return new Response(readFileSync(path), { headers: {
      'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
      // Addresses of the media are in the page, so nothing may pass them on.
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': ["default-src 'none'", "script-src 'self' blob: 'wasm-unsafe-eval'", "worker-src 'self' blob:",
        `connect-src 'self' ${store.url}`, `media-src 'self' blob: ${store.url}`, "style-src 'unsafe-inline'",
        "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; '),
    } });
  }

  async function answer(request) {
    const { pathname } = new URL(request.url);
    const delivered = await deliver(request);
    if (delivered) return delivered;
    const user = getUser(request);
    if (pathname === '/api/library') {
      const media = user ? mediaOf(user).map(({ id, title }) => ({ id, title })) : [];
      return Response.json({ user: user ?? null, media }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const [, next] = /^\/demo\/sign-in\/(ana|ben)$/.exec(pathname) ?? [];
    if (request.method === 'POST' && next) {
      const session = randomUUID();
      sessions.set(session, next);
      return new Response(null, { status: 204, headers: { 'Set-Cookie': `session=${session}; Path=/; HttpOnly; SameSite=Lax` } });
    }
    if (request.method === 'POST' && pathname === '/demo/sign-out') {
      endSessions(user);
      return new Response(null, { status: 204, headers: { 'Set-Cookie': 'session=; Path=/; Max-Age=0' } });
    }
    return file(pathname);
  }
  function endSessions(user) {
    for (const [session, owner] of sessions) if (owner === user) sessions.delete(session);
  }

  const server = createServer(async (incoming, outgoing) => {
    try {
      const response = await answer(new Request(new URL(incoming.url, site.url), { method: incoming.method, headers: { cookie: incoming.headers.cookie ?? '' } }));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      log({ outcome: 'failed', reason: error.name });
      outgoing.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject).listen(port, 'localhost', resolve); });
  const site = {
    url: `http://localhost:${server.address().port}`,
    store,
    /** Lets every address that was given out expire. */
    expireAddresses: () => { ahead += (lifetime + 1) * 1000; },
    endSessions,
    removeMedia: id => removed.add(id),
    close: () => Promise.all([store.close(), new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })]),
  };
  cors.CORSRules[0].AllowedOrigins = [site.url];
  return site;
}
