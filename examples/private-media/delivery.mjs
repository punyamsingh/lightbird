/**
 * The server part: gives a signed-in user short-lived addresses for their own media in a private
 * bucket. It takes the ID of a video, never an address or the name of a file in the bucket.
 *
 *   GET /api/media/<id>/address              { url, mediaOrigin }
 *   GET /api/media/<id>/playlist/<file>      an HLS playlist whose files are signed
 */
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const PATH = '/api/media/';
/** The player stops asking after two addresses in a row that did not last half a minute. */
const MIN_LIFETIME = 60;
const PLAYLIST_TYPE = 'application/vnd.apple.mpegurl';
/** A playlist is held in memory to sign what it names. */
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
/** Answers are for one user, so neither the browser nor a proxy may keep them. */
const PRIVATE = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const isPlaylist = key => key.toLowerCase().endsWith('.m3u8');
const folderOf = key => key.slice(0, key.lastIndexOf('/') + 1);
const json = (status, body) => Response.json(body, { status, headers: PRIVATE });

/**
 * The key of a file that a playlist names. Signing whatever a playlist says would let whoever can
 * upload one read the whole bucket, so the file has to be in the folder of the video.
 */
export function resolveKey(folder, from, reference) {
  const base = new URL('http://bucket/');
  base.pathname = from.split('/').map(encodeURIComponent).join('/');
  let key;
  try {
    const url = new URL(reference, base);
    if (url.origin === base.origin) key = decodeURIComponent(url.pathname.slice(1));
  } catch {
    // Not an address. Refused below.
  }
  const inside = folder && key?.startsWith(folder) && key.slice(folder.length).split('/').every(part => part && part !== '.' && part !== '..');
  if (!inside) throw new Error('A playlist names a file outside the folder of its video');
  return key;
}

/** Tags whose address is another playlist. The name of a file does not have to show it. */
const NAMES_PLAYLIST = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF|RENDITION-REPORT):/;

/**
 * Replaces every address in a playlist, those on a line of their own and those in tags. `replace` gets
 * the address, and whether it leads to another playlist.
 */
export async function rewritePlaylist(text, replace) {
  let variant = false;
  const lines = text.split(/\r?\n/).map(line => {
    if (!line.startsWith('#')) {
      if (!line.trim()) return line;
      const toPlaylist = variant;
      variant = false;
      return replace(line.trim(), toPlaylist);
    }
    if (line.startsWith('#EXT-X-STREAM-INF:')) variant = true;
    const [, before, address, after] = /^(#EXT.*?[:,]URI=")([^"]*)(".*)$/.exec(line) ?? [];
    if (address === undefined) return line;
    return Promise.resolve(replace(address, NAMES_PLAYLIST.test(line))).then(next => before + next + after);
  });
  return (await Promise.all(lines)).join('\n');
}

/**
 * @param {object} options
 * @param {import('@aws-sdk/client-s3').S3Client} options.client May only need `s3:GetObject` on the media.
 * @param {string} options.bucket
 * @param {(request: Request) => any} options.getUser The signed-in user of a request, or nothing. Runs for every request.
 * @param {(user: any, id: string) => any} options.findMedia `{ key }` if the user may watch the video now, or nothing.
 * @param {number} [options.lifetime] Seconds that an address works, at least 60. It also keeps working that long after access has ended.
 * @param {(entry: object) => void} [options.log] Gets outcomes. They hold no address, no key and no ID that was not found.
 * @param {() => Date} [options.now]
 * @returns {(request: Request) => Promise<Response | undefined>} Nothing when the request is not for it.
 */
export function createDelivery({ client, bucket, getUser, findMedia, lifetime = 300, log = () => {}, now = () => new Date() }) {
  if (!(lifetime >= MIN_LIFETIME)) throw new RangeError(`An address has to work for ${MIN_LIFETIME} seconds or longer`);
  const sign = key => getSignedUrl(client, new GetObjectCommand({
    Bucket: bucket, Key: key, ResponseCacheControl: PRIVATE['Cache-Control'],
  }), { expiresIn: lifetime, signingDate: now() });

  async function readPlaylist(key) {
    const { Body, ContentLength } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!(ContentLength <= MAX_PLAYLIST_BYTES)) {
      Body.destroy?.();
      throw new Error('A playlist is too long');
    }
    return Body.transformToString();
  }

  async function playlist(id, mediaKey, file) {
    const folder = folderOf(mediaKey);
    const key = resolveKey(folder, mediaKey, file);
    const original = await readPlaylist(key);
    // The address can name any file of the video. Only playlists are for the site to send.
    if (!/^\uFEFF?#EXTM3U/.test(original)) throw new Error('Not a playlist');
    const text = await rewritePlaylist(original, async (reference, toPlaylist) => {
      const target = resolveKey(folder, key, reference);
      if (!toPlaylist) return sign(target);
      return `${PATH}${encodeURIComponent(id)}/playlist/${target.slice(folder.length).split('/').map(encodeURIComponent).join('/')}`;
    });
    return new Response(text, { headers: { ...PRIVATE, 'Content-Type': PLAYLIST_TYPE } });
  }

  async function address(id, key) {
    const url = await sign(key);
    const mediaOrigin = new URL(url).origin;
    if (!isPlaylist(key)) return json(200, { url, mediaOrigin });
    const file = encodeURIComponent(key.slice(folderOf(key).length));
    // Players take an address they already have for the same one, so each answer has its own.
    return json(200, { url: `${PATH}${encodeURIComponent(id)}/playlist/${file}?at=${now().getTime()}`, mediaOrigin });
  }

  return async request => {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith(PATH)) return undefined;
    const [, encodedId, action, file] = /^([^/]+)\/(?:(address)|playlist\/(.+))$/.exec(pathname.slice(PATH.length)) ?? [];
    if (!encodedId) return json(404, { error: 'not_found' });
    if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });
    const kind = action ? 'address' : 'playlist';

    const user = await getUser(request);
    if (!user) {
      log({ kind, outcome: 'signed_out' });
      return json(401, { error: 'signed_out' });
    }
    let id;
    try {
      id = decodeURIComponent(encodedId);
    } catch {
      return json(404, { error: 'not_found' });
    }
    const media = await findMedia(user, id);
    if (!media) {
      // The same answer for a video of somebody else, so nobody learns which ones there are.
      log({ kind, outcome: 'not_found' });
      return json(404, { error: 'not_found' });
    }
    try {
      const response = await (action ? address(id, media.key) : playlist(id, media.key, file));
      log({ kind, outcome: 'ok', id });
      return response;
    } catch (error) {
      // Messages of the SDK can name the bucket and the file.
      log({ kind, outcome: 'failed', id, reason: error.name });
      return json(502, { error: 'unavailable' });
    }
  };
}
