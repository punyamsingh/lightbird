import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Readable } from 'node:stream';
import { S3Client } from '@aws-sdk/client-s3';
import { createDelivery, resolveKey, rewritePlaylist } from '../delivery.mjs';

const SECRET = 'top-secret-value';
const MEDIA = {
  ana: { film: { key: 'accounts/ana/film/film.mp4' }, talk: { key: 'accounts/ana/talk/main.m3u8' } },
  ben: { garden: { key: 'accounts/ben/garden/film.mp4' } },
};
let log;
let playlists;
let asked;

beforeEach(() => {
  log = [];
  asked = [];
  playlists = {
    'accounts/ana/talk/main.m3u8': '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",URI="audio/en.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="a"\nvideo/list.m3u8\n',
    'accounts/ana/talk/video/list.m3u8': '#EXTM3U\r\n#EXT-X-MAP:URI="init.mp4",BYTERANGE="10@0"\r\n#EXTINF:1,\r\n0.m4s\r\n#EXTINF:1,\r\n../shared/1.m4s\r\n#EXT-X-ENDLIST',
  };
});

function setUp() {
  const client = new S3Client({ region: 'eu-central-1', credentials: { accessKeyId: 'DEMO', secretAccessKey: SECRET } });
  client.send = async ({ input: { Key } }) => {
    asked.push(Key);
    if (!playlists[Key]) throw Object.assign(new Error(`No ${Key} in films`), { name: 'NoSuchKey' });
    const Body = Readable.from([playlists[Key]]);
    Body.transformToString = async () => playlists[Key];
    return { Body, ContentLength: playlists[Key].length };
  };
  const deliver = createDelivery({
    client, bucket: 'films', lifetime: 120, log: entry => log.push(entry),
    getUser: request => request.headers.get('x-user'),
    findMedia: (user, id) => Object.hasOwn(MEDIA[user] ?? {}, id) ? MEDIA[user][id] : undefined,
  });
  return async (path, user = 'ana', method = 'GET') => {
    const response = await deliver(new Request(`https://app.test${path}`, { method, headers: user ? { 'x-user': user } : {} }));
    if (!response) return undefined;
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, body: text.startsWith('{') ? JSON.parse(text) : undefined };
  };
}

test('signs the file of the user for a limited time, and nobody may keep the answer', async () => {
  const { status, headers, body } = await setUp()('/api/media/film/address');
  const url = new URL(body.url);
  assert.equal(status, 200);
  assert.equal(body.mediaOrigin, url.origin);
  assert.equal(url.pathname, '/accounts/ana/film/film.mp4');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '120');
  assert.equal(url.searchParams.get('response-cache-control'), 'private, no-store');
  assert.equal(headers.get('cache-control'), 'private, no-store');
  assert.equal(headers.get('access-control-allow-origin'), null);
});

test('refuses somebody who is signed out, and answers the same for media of others and media that does not exist', async () => {
  const ask = setUp();
  for (const path of ['/api/media/talk/address', '/api/media/talk/playlist/main.m3u8']) {
    const signedOut = await ask(path, null);
    assert.deepEqual([signedOut.status, signedOut.body], [401, { error: 'signed_out' }]);
    const [others, missing] = [await ask(path, 'ben'), await ask(path.replace('talk', 'nothing'), 'ben')];
    assert.deepEqual([others.status, others.text], [404, missing.text]);
    assert.equal(missing.status, 404);
  }
  assert.deepEqual(asked, [], 'the bucket is not asked');
});

test('takes no address and no key, so it cannot fetch anything else for anybody', async () => {
  const ask = setUp();
  for (const id of ['https%3A%2F%2Felsewhere.test%2Ffilm.mp4', 'accounts%2Fana%2Ffilm%2Ffilm.mp4', '..%2Fben', '%E0%A4%A', '__proto__', 'constructor']) {
    assert.equal((await ask(`/api/media/${id}/address`)).status, 404, id);
  }
  assert.equal((await ask('/api/media/film/address', 'ana', 'POST')).status, 405);
  assert.equal(await ask('/api/other'), undefined);
});

test('signs the files of a playlist and leads to other playlists through the site', async () => {
  const ask = setUp();
  const { body } = await ask('/api/media/talk/address');
  assert.match(body.url, /^\/api\/media\/talk\/playlist\/main\.m3u8\?at=\d+$/);
  const main = await ask(body.url);
  assert.equal(main.headers.get('content-type'), 'application/vnd.apple.mpegurl');
  assert.match(main.text, /NAME="English",URI="\/api\/media\/talk\/playlist\/audio\/en\.m3u8"\n/);
  assert.match(main.text, /\n\/api\/media\/talk\/playlist\/video\/list\.m3u8\n/);

  const list = await ask('/api/media/talk/playlist/video/list.m3u8');
  const signed = list.text.split('\n').flatMap(line => line.match(/https:[^"]+/) ?? []);
  assert.deepEqual(signed.map(url => new URL(url).pathname), ['init.mp4', '0.m4s'].map(name => `/accounts/ana/talk/video/${name}`).concat('/accounts/ana/talk/shared/1.m4s'));
  assert(signed.every(url => new URL(url).searchParams.has('X-Amz-Signature')));
  assert.match(list.text, /",BYTERANGE="10@0"\n/);
});

test('finds other playlists by their tag, whatever they are called, and sends nothing else through the site', async () => {
  const ask = setUp();
  playlists['accounts/ana/talk/main.m3u8'] = ['#EXTM3U', '#EXT-X-STREAM-INF:BANDWIDTH=1', '# a comment', 'video/list', '#EXT-X-STREAM-INF:BANDWIDTH=2', 'video/high.m3u',
    '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="frames"', '#EXT-X-SESSION-KEY:METHOD=AES-128,URI="key.m3u8"'].join('\n');
  playlists['accounts/ana/talk/video/list'] = '#EXTM3U\n#EXTINF:1,\n0.ts';
  playlists['accounts/ana/talk/notes.txt'] = 'private notes';
  const lines = (await ask('/api/media/talk/playlist/main.m3u8')).text.split('\n');
  const route = '/api/media/talk/playlist/';
  assert.deepEqual([lines[3], lines[5]], [`${route}video/list`, `${route}video/high.m3u`]);
  assert.match(lines[6], /URI="\/api\/media\/talk\/playlist\/frames"$/);
  assert.match(lines[7], /URI="https:.*X-Amz-Signature/);
  assert.match((await ask(`${route}video/list`)).text, /\nhttps:.*\/video\/0\.ts\?.*X-Amz-Signature/);
  assert.equal((await ask(`${route}notes.txt`)).status, 502);
});

test('does not sign what a playlist names outside its folder', async () => {
  const ask = setUp();
  const references = ['../../ben/garden/film.mp4', '/accounts/ben/garden/film.mp4', 'https://elsewhere.test/1.ts', '//elsewhere.test/1.ts',
    '%2e%2e/%2e%2e/ben/film.mp4', '..%2F..%2F..%2Fben/film.mp4', '..\\..\\..\\ben\\film.mp4', 'data:text/plain,x', 'skd://key', '..', '%'];
  for (const reference of references) {
    for (const line of [reference, `#EXT-X-KEY:METHOD=AES-128,URI="${reference}"`]) {
      playlists['accounts/ana/talk/video/list.m3u8'] = `#EXTM3U\n${line}`;
      const { status, text } = await ask('/api/media/talk/playlist/video/list.m3u8');
      assert.deepEqual([status, text], [502, '{"error":"unavailable"}'], line);
    }
  }
  asked = [];
  for (const file of ['..%2F..%2Fben%2Fgarden%2Flist.m3u8', '%2Faccounts%2Fben%2Flist.m3u8', 'https:%2F%2Felsewhere.test%2Flist.m3u8']) {
    assert.equal((await ask(`/api/media/talk/playlist/${file}`)).status, 502, file);
  }
  assert.deepEqual(asked, []);
});

test('refuses a lifetime that the player cannot keep up with', () => {
  assert.throws(() => createDelivery({ lifetime: 30 }), RangeError);
  assert.throws(() => createDelivery({ lifetime: NaN }), RangeError);
});

test('reads no playlist that is too long', async () => {
  playlists['accounts/ana/talk/video/list.m3u8'] = `#EXTM3U\n${'#'.repeat(2 * 1024 * 1024)}`;
  assert.equal((await setUp()('/api/media/talk/playlist/video/list.m3u8')).status, 502);
});

test('logs outcomes without addresses, files, secrets, or an ID that somebody made up', async () => {
  const ask = setUp();
  await ask('/api/media/film/address');
  await ask('/api/media/made-up-id/address');
  await ask('/api/media/film/address', null);
  await ask('/api/media/talk/playlist/missing.m3u8');
  assert.deepEqual(log, [
    { kind: 'address', outcome: 'ok', id: 'film' },
    { kind: 'address', outcome: 'not_found' },
    { kind: 'address', outcome: 'signed_out' },
    { kind: 'playlist', outcome: 'failed', id: 'talk', reason: 'NoSuchKey' },
  ]);
});

test('keeps names with spaces and signs, and needs a folder', async () => {
  assert.equal(resolveKey('a b/', 'a b/main.m3u8', 'part%20#1.ts'), 'a b/part ');
  assert.equal(resolveKey('a+b/', 'a+b/main.m3u8', 'part%231+2.ts?token=x'), 'a+b/part#1+2.ts');
  assert.throws(() => resolveKey('', 'main.m3u8', '1.ts'));
  assert.equal(await rewritePlaylist('#EXTM3U\n\n# URI="a comment"\n1.ts', () => 'signed'), '#EXTM3U\n\n# URI="a comment"\nsigned');
});
