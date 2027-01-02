import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { checkSignature, startStore } from '../demo/store.mjs';

const credentials = { accessKeyId: 'DEMO', secretAccessKey: 'demo-secret' };
let store;
let client;
let clock = 0;

before(async () => {
  store = await startStore({
    bucket: 'films', files: new Map([['a b/film.mp4', { type: 'video/mp4', body: Buffer.from('0123456789') }]]), credentials,
    cors: { CORSRules: [{ AllowedOrigins: ['https://app.test'], AllowedMethods: ['GET'], AllowedHeaders: ['range'], ExposeHeaders: ['ETag'] }] },
    now: () => new Date(Date.now() + clock),
  });
  client = new S3Client({ endpoint: store.url, region: 'us-east-1', forcePathStyle: true, credentials });
});
after(() => store.close());

const get = (key = 'a b/film.mp4') => new GetObjectCommand({ Bucket: 'films', Key: key });
const status = async (...request) => (await fetch(...request)).status;

// From "Authenticating Requests: Using Query Parameters" in the S3 documentation.
test('accepts the signature that AWS publishes as its example, until it expires', () => {
  const url = '/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request'
    + '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host'
    + '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404';
  const request = { method: 'GET', url, headers: { host: 'examplebucket.s3.amazonaws.com' } };
  const example = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
  const at = time => checkSignature(request, example, new Date(time));
  assert.equal(at('2013-05-24T23:59:59Z'), undefined);
  assert.equal(at('2013-05-25T00:00:00Z'), 'AccessDenied');
  assert.equal(checkSignature({ ...request, method: 'HEAD' }, example, new Date('2013-05-24T12:00:00Z')), 'SignatureDoesNotMatch');
});

test('serves what the SDK signs, with ranges, and what it asks for itself', async () => {
  const url = await getSignedUrl(client, get(), { expiresIn: 60 });
  const part = await fetch(url, { headers: { Range: 'bytes=2-4' } });
  assert.deepEqual([part.status, await part.text(), part.headers.get('content-range')], [206, '234', 'bytes 2-4/10']);
  const { Body } = await client.send(get());
  assert.equal(await Body.transformToString(), '0123456789');
});

test('refuses requests without a signature, with a changed one, for another file, and after the expiry', async () => {
  const url = await getSignedUrl(client, get(), { expiresIn: 60 });
  assert.equal(await status(url.split('?')[0]), 403);
  assert.equal(await status(url.replace('film.mp4', 'other.mp4')), 403);
  assert.equal(await status(url.replace('X-Amz-Expires=60', 'X-Amz-Expires=6000')), 403);
  assert.equal(await status(url, { headers: { Authorization: 'Bearer token' } }), 400);
  clock = 61_000;
  assert.equal(await status(url), 403);
  clock = 0;
});

test('allows only the origin of the site to read', async () => {
  const url = await getSignedUrl(client, get(), { expiresIn: 60 });
  const allowed = async origin => (await fetch(url, { headers: { Origin: origin } })).headers.get('access-control-allow-origin');
  assert.equal(await allowed('https://app.test'), 'https://app.test');
  assert.equal(await allowed('https://other.test'), null);
});
