import type { ReactNode } from "react";
import { CodeBlock } from "@/components/code-block";
import { SubHeading } from "@/components/docs/section";
import { Cell, ColumnHeader, RowHeader, TableCard, TableRow } from "@/components/docs/table-card";
import { inlineLinkClasses } from "@/components/inline-link";
import { Reveal } from "@/components/reveal";
import { REPOSITORY_URL } from "@/lib/site";

const EXAMPLE_URL = `${REPOSITORY_URL}/tree/release/examples/private-media`;

const INSTALL = "npm install @lightbird/player @aws-sdk/client-s3 @aws-sdk/s3-request-presigner";

const BUCKET = 'aws s3api put-bucket-cors --bucket my-private-media --cors-configuration "file://bucket-cors.json"';

const SERVER = `// app/api/media/[...path]/route.js in Next.js
import { S3Client } from '@aws-sdk/client-s3';
import { createDelivery } from './delivery.mjs';

const deliver = createDelivery({
  client: new S3Client({ region: 'eu-central-1' }),
  bucket: 'my-private-media',
  // Your sign-in: the user of this request, or null.
  getUser: (request) => readSession(request),
  // Your database: { key: 'courses/42/main.m3u8' } if this user may watch it now, or null.
  findMedia: (user, id) => findWatchableMedia(user, id),
});

export const GET = (request) => deliver(request);`;

const PAGE = `<lightbird-player controls></lightbird-player>
<p id="message" role="status"></p>

<script type="module">
  import '@lightbird/player';
  import { playPrivateMedia } from './private-player.js';

  const messages = {
    signed_out: 'Your sign-in has ended. Sign in again to go on.',
    no_access: 'You do not have access to this video.',
    unavailable: 'The video cannot be opened right now.',
  };
  const media = playPrivateMedia(document.querySelector('lightbird-player'), (outcome) => {
    document.getElementById('message').textContent = messages[outcome] ?? '';
  });

  media.open('lesson-1');
  // media.resume() goes on after the viewer has signed in again.
  // media.close() takes the video away when they sign out.
</script>`;

const OUTCOMES: [event: string, result: ReactNode][] = [
  ["The address expired", "Nothing. The player gets a new one and plays on at the same place."],
  ["Their sign-in ended", <>Your message for <code>signed_out</code>. After the next sign-in, <code>media.resume()</code> goes on where they were.</>],
  ["They lost access, or the video is not theirs", <>Your message for <code>no_access</code>.</>],
  ["The bucket does not answer", <>Your message for <code>unavailable</code>.</>],
];

const TRY_IT = `pnpm install
pnpm turbo build --filter=@lightbird/player
pnpm --filter @lightbird/example-private-media start`;

function ExampleLink({ path = "", children }: { path?: string; children: ReactNode }) {
  return <a className={inlineLinkClasses} href={`${EXAMPLE_URL}${path}`}>{children}</a>;
}

/** How a site plays videos from a private bucket to the users who may watch them. */
export function PrivateMedia() {
  return (
    <div className="mt-4 space-y-4 text-[0.9375rem] text-subtle">
      <p>
        For a site with videos that only some signed-in users may watch, such as a course. The videos stay in a
        private S3 bucket. Your server checks the user and signs an address that works for five minutes. When it
        expires, the player asks for a new one, so the user is checked again. This is an{" "}
        <ExampleLink>example to copy from</ExampleLink>, and not part of the npm packages.
      </p>

      <SubHeading id="private-media-files" className="pt-6">1. Get the files</SubHeading>
      <p>
        Copy <ExampleLink path="/delivery.mjs"><code>delivery.mjs</code></ExampleLink> to your server and{" "}
        <ExampleLink path="/public/private-player.js"><code>private-player.js</code></ExampleLink> to your page. You also
        need <ExampleLink path="/bucket-cors.json"><code>bucket-cors.json</code></ExampleLink> for the next step.
      </p>
      <CodeBlock label="Terminal" copyLabel="Copy packages for private media">{INSTALL}</CodeBlock>

      <SubHeading id="private-media-bucket" className="pt-6">2. Prepare the bucket</SubHeading>
      <p>
        Keep Block Public Access on. Put each video in a folder of its own, with all playlists and segments of a
        stream. The role of your server needs only <code>s3:GetObject</code>. Then put the address of your site in <code>bucket-cors.json</code>, in
        place of <code>https://app.example.com</code>, and allow it to read:
      </p>
      <CodeBlock label="Terminal" copyLabel="Copy bucket command">{BUCKET}</CodeBlock>

      <SubHeading id="private-media-server" className="pt-6">3. Connect your server</SubHeading>
      <p>
        You write two functions: who is signed in, and whether they may watch a video. Both run for every
        request. An MP4, WebM or HLS stream works. <code>deliver</code> takes a standard <code>Request</code>, so it
        also fits other servers under <code>/api/media/</code>.
      </p>
      <CodeBlock label="Server" copyLabel="Copy server example">{SERVER}</CodeBlock>

      <SubHeading id="private-media-page" className="pt-6">4. Play it on your page</SubHeading>
      <p>
        The page only knows the ID of a video. In a React app, use <code>&lt;lightbird-player&gt;</code> here too:
        the React player opens what the viewer picks, and has no prop for a video of yours.
      </p>
      <CodeBlock label="HTML" copyLabel="Copy page example">{PAGE}</CodeBlock>

      <SubHeading id="private-media-viewers" className="pt-6">What viewers see</SubHeading>
      <Reveal>
        <TableCard label="What viewers of private media see">
          <thead>
            <tr>
              <ColumnHeader>What happened</ColumnHeader>
              <ColumnHeader>What they see</ColumnHeader>
            </tr>
          </thead>
          <tbody>
            {OUTCOMES.map(([event, result]) => (
              <TableRow key={event}>
                <RowHeader>{event}</RowHeader>
                <Cell>{result}</Cell>
              </TableRow>
            ))}
          </tbody>
        </TableCard>
      </Reveal>

      <SubHeading id="private-media-limits" className="pt-6">What to know first</SubHeading>
      <ul className="list-disc space-y-2 pl-5 marker:text-dim">
        <li>
          It controls who can open a video. Somebody who may watch can still save it. To prevent that you need DRM,
          which LightBird does not support yet.
        </li>
        <li>
          A signed address works for whoever has it until it expires, also after the user has lost access. Change
          this time with <code>lifetime</code>, in seconds. The minimum is 60.
        </li>
        <li>Use HTTPS, and a session cookie with <code>HttpOnly</code>, <code>Secure</code> and <code>SameSite=Lax</code>, and without <code>Domain</code>.</li>
        <li>
          Long streams with many viewers at once are better served by a CDN with signed cookies. The{" "}
          <ExampleLink path="#how-many-viewers">README</ExampleLink> says when, and what else to set up.
        </li>
        <li>It was tested in Chromium with a stand-in for the bucket. Try it with your own bucket before you go live.</li>
      </ul>

      <SubHeading id="private-media-try" className="pt-6">Try it without a bucket</SubHeading>
      <p>
        In a copy of the repository, this starts a site on your computer with two made-up accounts and a stand-in
        for the bucket. Open the address it prints, and sign in as Ana or Ben.
      </p>
      <CodeBlock label="Terminal" copyLabel="Copy demo commands">{TRY_IT}</CodeBlock>
    </div>
  );
}
