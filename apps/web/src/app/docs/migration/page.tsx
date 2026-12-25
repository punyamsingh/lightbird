import Link from "next/link";
import { pageMetadata, pages, REPOSITORY_URL } from "@/lib/site";
import { CodeBlock } from "../code-block";

const guide = `${REPOSITORY_URL}/blob/master/MIGRATION.md`;

export const metadata = pageMetadata(pages.migration);

export default function MigrationPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-10 px-6 py-16 sm:px-10">
      <header className="space-y-4">
        <Link href="/docs" className="text-primary hover:underline">Documentation</Link>
        <h1 className="font-headline text-4xl font-black">Migrate from 0.x to 1.0</h1>
        <p className="text-muted-foreground">
          Install compatible 1.x versions of the LightBird packages you use and
          update any custom integrations that depend on the APIs below.
        </p>
      </header>

      <section aria-labelledby="react-package" className="space-y-4">
        <h2 id="react-package" className="font-headline text-2xl font-bold">React package rename</h2>
        <p>
          Replace <code>@lightbird/ui</code> with <code>@lightbird/player-react</code> in
          dependencies, imports, stylesheet imports, and Tailwind content paths.
          The rename shipped in 0.11, so apps already on the new package only need to upgrade.
        </p>
        <CodeBlock>{`npm uninstall @lightbird/ui
npm install @lightbird/core@^1.0.0 @lightbird/player-react@^1.0.0`}</CodeBlock>
        <CodeBlock>{`- import { LightBirdPlayer } from '@lightbird/ui';
+ import { LightBirdPlayer } from '@lightbird/player-react';
+ import '@lightbird/player-react/styles.css';`}</CodeBlock>
        <p><a href={`${guide}#rename-the-react-package`} className="text-primary hover:underline">Dependency and Tailwind examples</a></p>
      </section>

      <section aria-labelledby="custom-players" className="space-y-4">
        <h2 id="custom-players" className="font-headline text-2xl font-bold">Custom players</h2>
        <ul className="list-disc space-y-3 pl-5">
          <li>Supply <code>onAddMagnet</code> and <code>torrentStatus</code> when rendering <code>PlaylistPanel</code> directly. See the <a href={`${guide}#update-custom-playlist-layouts`} className="text-primary hover:underline">file-only playlist example</a>.</li>
          <li>Handle <code>HLSPlayerFile</code> in exhaustive uses of the <code>ProcessedFile</code> union. See the <a href={`${guide}#handle-hls-in-exhaustive-core-types`} className="text-primary hover:underline">type-narrowing example</a>.</li>
          <li>Use <code>FeatureFlagsProvider</code> around the React player when enabling LightBird flags. The SDK registers its provider under the <code>lightbird</code> domain. See the <a href={`${guide}#use-the-lightbird-feature-flag-domain`} className="text-primary hover:underline">provider example</a>.</li>
        </ul>
        <p>For a core-only or Web Component integration, use the applicable command.</p>
        <CodeBlock>{`npm install @lightbird/core@^1.0.0
npm install @lightbird/player@^1.0.0`}</CodeBlock>
      </section>

      <section aria-labelledby="new-in-one" className="space-y-4">
        <h2 id="new-in-one" className="font-headline text-2xl font-bold">What&apos;s new in 1.0</h2>
        <p>
          Use the standalone Web Component, adaptive HLS playback, frame export,
          A–B looping, smooth seeking, touch controls, and online subtitle search.
          Try the <Link href="/playground" className="text-primary hover:underline">player playground</Link> for integration examples.
        </p>
        <p><a href={guide} className="text-primary hover:underline">Full migration guide on GitHub</a></p>
      </section>
    </main>
  );
}
