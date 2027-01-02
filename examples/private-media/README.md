# Private media for signed-in users

Plays videos from a private bucket to the users who may watch them. The server checks the user and signs
addresses that work for a few minutes. The player asks for a new one when an address expires, and goes on
where it was. Written for [#198](https://github.com/punyamsingh/lightbird/issues/198).

**Result of the evaluation:** LightBird needs no relay and no new API for this. The
[request policy](../../packages/lightbird/README.md#headers-and-credentials) and
[`renewSource`](../../packages/lightbird/README.md#addresses-that-expire) are enough, with a small server part that
belongs to your site. So this is an example to copy from, and not a package or a hosted service.

## Try it

From the root of the repository, after `pnpm install`:

```bash
pnpm turbo build --filter=@lightbird/player
pnpm --filter @lightbird/example-private-media start
```

Open the address it prints and sign in as Ana or Ben. Addresses last one minute there. Nothing leaves your computer:
a stand-in for the bucket checks signatures and expiry as S3 does.

| File | What it is |
|---|---|
| `delivery.mjs` | The server part, for your site. Uses the AWS SDK. |
| `public/private-player.js` | The page part, for your site. |
| `bucket-cors.json` | The CORS rules of the bucket. |
| `demo/` | Made-up accounts, video and bucket. **Only for your computer:** anybody can sign in there. |

## How it works

1. The page asks your site for a video by its ID: `GET /api/media/harbour/address`.
2. Your site checks the sign-in and whether this user may watch this video. It answers 401, 404, or an address.
3. **A file** gets a signed address in the bucket. The browser reads it from there, also when the viewer seeks.
4. **An HLS stream** gets the address of a playlist on your site. Each playlist is read from the bucket, and every
   segment, key and subtitle in it gets a signed address. The media itself never passes through your site.
5. When an address has expired, the bucket answers 403 and the player calls `renewSource`, which repeats step 1. So the
   user is checked again, at the latest when the next part is needed after the lifetime.

What the viewer gets:

| Situation | Server | Page |
|---|---|---|
| The address expired | 200 | Playback goes on. Position, speed and pause stay. |
| The sign-in has ended | 401 | "Your sign-in has ended." After the next sign-in, playback goes on at the same place. |
| Access was taken away, the video is of somebody else, or does not exist | 404 | "You do not have access to this video." The three look the same, so nobody learns which IDs exist. |
| The bucket does not answer, or a playlist is not valid | 502 | "The video cannot be opened right now." |

The video element does not tell a refused file from one that is down, so `player.loadState.error` says `unavailable`
there. The page knows the reason from its own server, and shows that.

## Which protection your media needs

| You need | Use |
|---|---|
| Only the right users can open a video, and links that leak stop working soon | This example |
| The same, and nobody in between can read it | This example. HTTPS does that. |
| A user who may watch must not be able to save or pass on the video | DRM, through Encrypted Media Extensions. LightBird does not support it yet: [#197](https://github.com/punyamsingh/lightbird/issues/197). |
| A contract with a studio, a robustness level, or output protection | DRM, as above |

- A signed address is a key. Whoever has it can use it until it expires, in any browser. CORS keeps other *pages* from
  reading the answer. It does not keep a person from opening the address.
- A viewer can save what the browser plays. Encrypting files yourself and giving the page the key does not change that,
  and neither does AES-128 in HLS: the key goes to the same viewer.

## In your site

```js
import { S3Client } from '@aws-sdk/client-s3';
import { createDelivery } from './delivery.mjs';

const deliver = createDelivery({
  client: new S3Client({ region: 'eu-central-1' }),
  bucket: 'my-private-media',
  getUser: (request) => readSession(request),            // your sign-in
  findMedia: (user, id) => findWatchableMedia(user, id), // your database: { key } or nothing
  log: (entry) => logger.info(entry),
});
```

`deliver` takes a standard `Request` and returns a `Response`, or nothing for other paths. That fits a route handler in
Next.js, Hono, Deno or Bun. `demo/site.mjs` shows it with `node:http`.

```js
import { playPrivateMedia } from './private-player.js';

const media = playPrivateMedia(document.querySelector('lightbird-player'), (outcome) => showMessage(outcome));
media.open('harbour');
media.resume(); // after the viewer has signed in again
media.close();  // when the viewer signs out
```

### What has to be in place

- **Bucket:** private, with S3 Block Public Access on. Put `bucket-cors.json` on it, with the exact origin of your site and
  never `*`. Refuse requests without TLS (`aws:SecureTransport`).
- **Folders:** the first playlist of a stream has to end in `.m3u8`. Keep each video with its playlists in a folder of its own. A playlist can only name files in its folder.
  Otherwise whoever can upload a playlist could have any file in the bucket signed.
- **Permissions:** the server signs with a role that may only `s3:GetObject` the media. A signed address can do what
  its signer may do. It also ends with the credentials of the role, even when its own lifetime is longer.
- **Sign-in:** a cookie with `HttpOnly`, `Secure` and `SameSite=Lax`, on HTTPS. The playlists are on your site, so the
  browser sends the cookie along, also in Safari, which plays HLS without letting a page add headers.
- **Cookies and the bucket:** set the session cookie without `Domain`, so that it is for the host of your site only. A cookie for
  `example.com` would also go to media on `media.example.com`. The policy in `private-player.js` (`credentials: 'omit'`) stops that
  for files, and for HLS in most browsers. It cannot where the browser plays HLS itself, as on iPhones before iOS 17.1.
- **Caches:** every answer says `private, no-store`, those of the bucket too. A CDN in front must not ignore the query when it
  looks up a file, or it gives the file of one user to the next without a signature. It also has to respect `no-store`, which in
  CloudFront needs a minimum TTL of 0, or check signatures itself. Otherwise it goes on serving an address that has expired.
- **Page:** `Referrer-Policy: no-referrer`, and a content security policy that names the bucket in `connect-src` and
  `media-src`. `demo/site.mjs` has one.
- **Limits:** limit how often a user can ask, as for any route that needs a sign-in.

### Lifetime

An address keeps working for its lifetime after a user has lost access. The default is 300 seconds. Less than 60 is refused:
the player gives up after two new addresses in a row that did not last 30 seconds. S3 checks the expiry when a request starts,
so a download that is running goes on. To end every address at once, take the permission from the role.

### How many viewers

Signing is work for your server with HLS only. For a film of two hours in segments of 6 seconds (1200), one playlist took about
0.2 seconds of one CPU core on a laptop (Ryzen 7 4800H, Node 24) and had 545 KB, or 1.6 MB with the session token of a role.
Compressed it was about 50 KB. Each viewer needs one per lifetime.

| Audience | Delivery |
|---|---|
| A team, a course, customers of a small shop | This example. Compress the playlists. |
| Many viewers of long streams at once | Use a lifetime of 15 to 60 minutes and longer segments, or cookies signed by a CDN. Those cover a whole folder, so no playlist changes. |
| Viewers far from the bucket | A CDN with addresses or cookies of its own, such as CloudFront. `getUser`, `findMedia`, `renewSource` and the page stay as they are. |
| DASH | Cookies signed by a CDN. A manifest usually names its segments by a pattern, which cannot be signed one by one. |

With cookies of a CDN on another origin, the rule in `private-player.js` has to say `credentials: 'include'`, and the CDN has
to allow that in its CORS answer.

### In operation

- **Watch** the outcomes in the log. Many `signed_out` or `not_found` can be somebody trying IDs. Many `failed` with
  `AccessDenied` mean that the permissions or the clock of the server are wrong.
- **Logs** of `delivery.mjs` have the ID of a video and the outcome, and no address, file name or secret. Errors and diagnostics of
  the player have none either. But access logs of the bucket, a proxy or an error tracker can contain whole signed addresses, and the
  browser writes failed requests to its console. Keep those logs private, or remove the query.
- **Costs:** traffic goes from the bucket to the viewer and is billed there. `no-store` means that a second visit loads again.

## What was tested

`pnpm test:private-media` runs in CI, in Chromium, for a file and for a stream: playing, seeking, two expired addresses, a sign-in
that ends and comes back, access taken away, a second account in the same browser, cookies, CORS, and what errors, logs and
diagnostics contain. The tests in `test/` cover the signing, playlists that try to leave their folder, and the bucket
stand-in, which accepts the example signature in the documentation of S3.

Not tested:

- A real bucket, or a CDN. The stand-in checks signatures, expiry, CORS origins and ranges. It knows no IAM, bucket policies or limits.
- Safari and Firefox. Live streams, though their playlists go the same way.
- MKV. It plays from signed addresses too, but this example has no check for it.
