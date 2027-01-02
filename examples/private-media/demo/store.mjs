/**
 * Stands for a private S3 bucket on this computer, so that the example runs without an account. It
 * checks signatures (AWS Signature Version 4) and their expiry as S3 does, and refuses everything else.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const ALGORITHM = 'AWS4-HMAC-SHA256';
const MAX_CLOCK_SKEW_MS = 15 * 60_000;
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const sha256 = text => createHash('sha256').update(text).digest('hex');
const encode = text => encodeURIComponent(text).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** Why a request is refused, or nothing. `url` is the address as it was sent. */
export function checkSignature({ method, url, headers }, { accessKeyId, secretAccessKey }, now = new Date()) {
  const { pathname, searchParams } = new URL(url, 'http://store');
  const query = Object.fromEntries(searchParams);
  const signedQuery = 'X-Amz-Signature' in query;
  if (signedQuery && headers.authorization) return 'InvalidArgument';
  const fields = Object.fromEntries((headers.authorization ?? '').replace(`${ALGORITHM} `, '').split(/,\s*/).map(field => field.split('=')));
  const given = signedQuery ? {
    credential: query['X-Amz-Credential'], date: query['X-Amz-Date'], signed: query['X-Amz-SignedHeaders'], signature: query['X-Amz-Signature'],
  } : { credential: fields.Credential, date: headers['x-amz-date'], signed: fields.SignedHeaders, signature: fields.Signature };
  const [, year, month, day, hour, minute, second] = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(given.date) ?? [];
  if (!year || !given.credential || !given.signature || !given.signed?.split(';').includes('host')) return 'AccessDenied';

  const scope = given.credential.split('/').slice(1);
  if (given.credential.split('/')[0] !== accessKeyId || scope[0] !== year + month + day) return 'AccessDenied';
  const canonical = [
    method, pathname,
    [...searchParams].filter(([name]) => name !== 'X-Amz-Signature').map(([name, value]) => `${encode(name)}=${encode(value)}`).sort().join('&'),
    ...given.signed.split(';').map(name => `${name}:${(headers[name] ?? '').trim().replace(/\s+/g, ' ')}`), '',
    given.signed, signedQuery ? 'UNSIGNED-PAYLOAD' : headers['x-amz-content-sha256'],
  ].join('\n');
  const key = scope.reduce(hmac, `AWS4${secretAccessKey}`);
  const expected = hmac(key, [ALGORITHM, given.date, scope.join('/'), sha256(canonical)].join('\n'));
  const signature = Buffer.from(given.signature, 'hex');
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return 'SignatureDoesNotMatch';

  const age = now - Date.UTC(year, month - 1, day, hour, minute, second);
  const lifetime = signedQuery ? Number(query['X-Amz-Expires']) * 1000 : MAX_CLOCK_SKEW_MS;
  return age >= -MAX_CLOCK_SKEW_MS && age < lifetime ? undefined : 'AccessDenied';
}

/** Serves `/<bucket>/<key>`. `files` maps keys to `{ type, body }`. `requests` notes what arrived. */
export async function startStore({ bucket, files, credentials, cors, now = () => new Date() }) {
  const requests = [];
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://store');
    const { origin, range } = request.headers;
    const rule = cors.CORSRules.find(({ AllowedOrigins }) => AllowedOrigins.includes(origin));
    response.setHeader('Vary', 'Origin');
    if (rule) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Expose-Headers', rule.ExposeHeaders.join(', '));
    }
    if (request.method === 'OPTIONS') {
      if (rule) {
        response.setHeader('Access-Control-Allow-Methods', rule.AllowedMethods.join(', '));
        response.setHeader('Access-Control-Allow-Headers', rule.AllowedHeaders.join(', '));
      }
      return response.writeHead(rule ? 200 : 403).end();
    }
    const refusal = checkSignature(request, credentials, now());
    const key = decodeURIComponent(pathname).slice(bucket.length + 2);
    const file = pathname.startsWith(`/${bucket}/`) ? files.get(key) : undefined;
    const error = refusal ?? (file ? undefined : 'NoSuchKey');
    const status = error ? { NoSuchKey: 404, InvalidArgument: 400 }[error] ?? 403 : range ? 206 : 200;
    requests.push({ method: request.method, key, status, headers: request.headers });
    if (error) return response.writeHead(status, { 'Content-Type': 'application/xml' }).end(`<Error><Code>${error}</Code></Error>`);

    response.setHeader('Content-Type', file.type);
    response.setHeader('Accept-Ranges', 'bytes');
    const cacheControl = searchParams.get('response-cache-control');
    if (cacheControl) response.setHeader('Cache-Control', cacheControl);
    const { length } = file.body;
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range) ?? [];
    if (from === undefined) return response.writeHead(200, { 'Content-Length': length }).end(file.body);
    if (Number(from) >= length) return response.writeHead(416, { 'Content-Range': `bytes */${length}` }).end();
    const end = Math.min(to ? Number(to) : Infinity, length - 1);
    response.writeHead(206, { 'Content-Range': `bytes ${from}-${end}/${length}`, 'Content-Length': end - from + 1 })
      .end(file.body.subarray(Number(from), end + 1));
  });
  // The same host as the demo's site. Browsers keep cookies for a host whatever its port, so cookies
  // of the site could end up here, as with a bucket at media.example.com.
  await new Promise(resolve => { server.listen(0, 'localhost', resolve); });
  return {
    url: `http://localhost:${server.address().port}`,
    requests,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}
