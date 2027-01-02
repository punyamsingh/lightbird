import type { ReactNode } from "react";
import { ButtonLink } from "@/components/button-link";
import { Card } from "@/components/card";
import { CodeBlock } from "@/components/code-block";
import { InstallCommand } from "@/components/docs/install-command";
import { NpmLink } from "@/components/docs/npm-link";
import { DocsSection } from "@/components/docs/section";
import { Cell, ColumnHeader, RowHeader, TableCard, TableRow } from "@/components/docs/table-card";
import { ArrowRightIcon, Icon } from "@/components/icons";
import { PageIntro } from "@/components/page-intro";
import { Reveal } from "@/components/reveal";
import { pageMetadata, pages } from "@/lib/site";
import { ApiEntries, ApiHeading, hookCount } from "./api-reference";
import { BrowserSupport } from "./browser-support";
import { DocsNav } from "./docs-nav";
import { ElementReference } from "./element-reference";
import { InstallTabs } from "./install-tabs";
import { PrivateMedia } from "./private-media";

export const metadata = pageMetadata(pages.docs);

const STATS = ["8+ formats", `${hookCount} React hooks`, "Zero server", "MKV native"];

// The symbol of a reason card grows with the text beside it.
const reasonIcon = "size-[1.375rem] text-link";

const REASONS = [
  {
    icon: (
      <Icon className={reasonIcon}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 9h18M3 15h18M8 4v16M16 4v16" />
      </Icon>
    ),
    title: "MKV in the Browser",
    description: "Play MKV files directly — no server transcoding. Where the browser does not read MKV, the media engine feeds it the original video.",
  },
  {
    icon: (
      <Icon className={reasonIcon}>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M7 15h3M13 15h4M7 11h6" />
      </Icon>
    ),
    title: "Full Subtitle Pipeline",
    description: "SRT, VTT, ASS/SSA with encoding detection, sync offset, and styled rendering.",
  },
  {
    icon: (
      <Icon className={reasonIcon}>
        <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
        <rect x="3" y="14" width="4" height="6" rx="1.5" />
        <rect x="17" y="14" width="4" height="6" rx="1.5" />
      </Icon>
    ),
    title: "Audio Track Switching",
    description: "Multiple audio tracks in MKV containers. Switch between them without reloading.",
  },
  {
    icon: (
      <Icon className={reasonIcon}>
        <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z" />
        <path d="m9 12 2 2 4-4" />
      </Icon>
    ),
    title: "Zero Server Needed",
    description: "Everything runs in the browser. Your videos never leave the device.",
  },
];

const ALL_FEATURES = [
  ["Formats", "MP4, WebM, MOV, MKV, AVI, FLV, TS, M2TS, MPG"],
  ["Subtitles", "SRT, VTT, ASS/SSA, encoding detection, sync offset"],
  ["Audio", "Multi-track switching (MKV), volume control"],
  ["Chapters", "Auto-extraction from MKV, seek bar markers, navigation"],
  ["Playlist", "Drag-and-drop reorder, M3U8 import/export, folder import"],
  ["Playback", "Speed control, frame stepping, loop, progress persistence"],
  ["Visuals", "Video filters (brightness/contrast/saturation/hue), zoom"],
  ["Integration", "Picture-in-Picture, Media Session API, keyboard shortcuts"],
  ["Errors", "Auto-retry with backoff, error recovery UI, stall detection"],
];

/** A list written with slashes, such as brightness/contrast, may break after any of them. */
function breakableAfterSlashes(text: string): ReactNode[] {
  return text.split(/(?<=\/)/).flatMap((part, index) => (index === 0 ? [part] : [<wbr key={index} />, part]));
}

const WC_USAGE = `<!-- Register the element once, anywhere in your app -->
<script type="module">
  // A bundler that processes HTML, such as Vite, resolves this import. On a plain page, add an import map first.
  import '@lightbird/player';
</script>

<!-- Then use it like any other element -->
<lightbird-player
  src="video.mp4"
  controls
  poster="cover.jpg"
></lightbird-player>`;

// Each figure is the gzip size (level 9) of the package's ESM entry in dist/, unminified as
// tsup writes it and npm ships it, to the nearest KB. The CSS figure is dist/styles.css.
// The figure of the base entry includes the chunks that always load with it, as in
// scripts/check-core-bundle.js, which holds the CI budget.
const BUNDLE_SIZES = [
  [
    "@lightbird/core",
    "~21 KB",
    "Base entry: players, parsers, subtitle pipeline, utilities. Contains no FFmpeg.wasm code.",
  ],
  ["@lightbird/core/react", "~23 KB", `Optional subpath: ${hookCount} headless React hooks.`],
  ["@lightbird/player-react", "~47 KB + 11 KB CSS", "Optional: styled drop-in components."],
  [
    "@lightbird/player",
    "~20 KB",
    "Optional: framework-agnostic <lightbird-player> Web Component. Core stays a lazy chunk.",
  ],
  [
    "Media engine (deferred)",
    "~1.5 MB",
    "Fetched for the tracks inside a file, for sound the browser cannot decode, for AVI, FLV and TS files, and for MKV files it does not read.",
  ],
  [
    "FFmpeg.wasm (deferred)",
    "~10 MB",
    "Fetched only when an MKV has to be converted as a whole — never loaded for MP4/WebM playback.",
  ],
];

const proseClasses = "mt-4 text-pretty text-subtle";
const noteClasses = "mt-4 text-sm text-subtle";

export default function DocsPage() {
  return (
    <>
      <DocsNav />

      {/*
        Inline code is set a size down. In running text it takes the full text colour, and a
        path or type too long for the line breaks instead of widening the page.
      */}
      <main
        id="content"
        className="min-w-0 max-w-[51.25rem] [&_:is(p,li,dd)_code]:text-foreground [&_:is(p,li,dd)_code]:[overflow-wrap:anywhere] [&_:is(p,li,dd,th,td)_code]:text-[0.8125rem]"
      >
        <section id="overview" className="pb-[5.5rem] pt-4">
          {/* The documentation's title is set a step larger than the other pages' titles. */}
          <PageIntro label={pages.docs.label} title="LightBird documentation" size="large" />
          <p className="mt-4 max-w-[40rem] text-pretty text-lg leading-[1.6] text-subtle">
            A browser video engine, React player, and Web Component.
          </p>
          <ul className="mt-4 flex flex-wrap gap-x-[1.375rem] gap-y-1.5 font-mono text-xs text-subtle">
            {STATS.map((stat) => (
              <li key={stat}>{stat}</li>
            ))}
          </ul>
          <div className="mt-7 flex flex-wrap gap-3">
            <InstallCommand command="npm install @lightbird/core" className="max-w-[26.25rem] flex-[1_1_20rem]" />
            <ButtonLink href={pages.home.path}>
              Try the demo
              <ArrowRightIcon size={16} />
            </ButtonLink>
            <ButtonLink href={pages.playground.path} variant="ghost">
              Open Playground
              <ArrowRightIcon size={16} />
            </ButtonLink>
          </div>
        </section>

        <DocsSection id="features" title="Why LightBird?">
          <div className="mt-7 grid grid-cols-[repeat(auto-fit,minmax(min(18.75rem,100%),1fr))] gap-4">
            {REASONS.map(({ icon, title, description }, index) => (
              <Reveal key={title} delay={index % 2 === 1 ? 80 : 0}>
                <Card as="article" className="flex h-full flex-col gap-3 p-6">
                  {icon}
                  <h3 className="text-[1.0625rem] font-semibold leading-tight tracking-[-0.02em] text-white">{title}</h3>
                  <p className="text-pretty text-[0.9375rem] text-subtle">{description}</p>
                </Card>
              </Reveal>
            ))}
          </div>
        </DocsSection>

        <DocsSection id="install" title="Installation">
          <Reveal className="mt-7">
            <InstallTabs />
          </Reveal>
          {/* From the lg breakpoint up the rail ends with this link, so it shows once at every width. */}
          <p className="mt-1 lg:hidden">
            <NpmLink />
          </p>
        </DocsSection>

        <DocsSection id="all-features" title="All Features">
          <Reveal className="mt-7">
            <TableCard label="Player features">
              <thead>
                <tr>
                  <ColumnHeader>Category</ColumnHeader>
                  <ColumnHeader>Features</ColumnHeader>
                </tr>
              </thead>
              <tbody>
                {ALL_FEATURES.map(([category, features]) => (
                  <TableRow key={category}>
                    <RowHeader className="whitespace-nowrap">{category}</RowHeader>
                    <Cell>{breakableAfterSlashes(features)}</Cell>
                  </TableRow>
                ))}
              </tbody>
            </TableCard>
          </Reveal>
        </DocsSection>

        {/* The entries are not wrapped in a reveal: each one is a link target, and a target must not move. */}
        <DocsSection id="api" title="API Reference">
          <div id="api-core" className="mt-6">
            <ApiHeading id="api-core-heading" title="Core" entryPoint="@lightbird/core" />
            <ApiEntries entryPoint="@lightbird/core" />
          </div>

          <div id="api-source" className="mt-12">
            <ApiHeading id="api-source-heading" title="Source Discovery" entryPoint="@lightbird/core/source" />
            <ApiEntries entryPoint="@lightbird/core/source" />
          </div>

          <div id="api-search" className="mt-12">
            <ApiHeading id="api-search-heading" title="Subtitle Search" entryPoint="@lightbird/core/search" />
            <ApiEntries entryPoint="@lightbird/core/search" />
          </div>

          <div id="api-captions" className="mt-12">
            <ApiHeading id="api-captions-heading" title="Caption Settings" entryPoint="@lightbird/core/captions" />
            <p className={noteClasses}>
              Experimental: it can change in a minor release. Both players already have these settings in their
              Subtitles menu, so you only need this entry to build your own.
            </p>
            <ApiEntries entryPoint="@lightbird/core/captions" />
          </div>

          <div id="api-loading" className="mt-12">
            <ApiHeading id="api-loading-heading" title="Load State" entryPoint="@lightbird/core/load-state" />
            <p className={noteClasses}>
              Experimental: these can change in a minor release. Both LightBird players use them to show what a video
              waits for, and to keep short waits from flashing on the screen.
            </p>
            <ApiEntries entryPoint="@lightbird/core/load-state" />
          </div>

          <div id="api-fullscreen" className="mt-12">
            <ApiHeading id="api-fullscreen-heading" title="Fullscreen" entryPoint="@lightbird/core/fullscreen" />
            <p className={noteClasses}>
              Experimental: it can change in a minor release. Both LightBird players use it, and ask your page before
              they enter or leave fullscreen. You only need this entry for a player of your own.
            </p>
            <ApiEntries entryPoint="@lightbird/core/fullscreen" />
          </div>

          <div id="api-diagnostics" className="mt-12">
            <ApiHeading id="api-diagnostics-heading" title="Playback Diagnostics" entryPoint="@lightbird/core/diagnostics" />
            <p className={noteClasses}>
              Experimental: the format can change in a minor release, together with its version number. A recording
              stays in the page unless you send it somewhere yourself.
            </p>
            <ApiEntries entryPoint="@lightbird/core/diagnostics" />
          </div>

          <div id="api-hooks" className="mt-12">
            <ApiHeading id="api-hooks-heading" title="React Hooks" entryPoint="@lightbird/core/react" />
            <p className={noteClasses}>
              Call these hooks inside a React component. Pass a ref attached to your video or player container
              where the signature calls for one.
            </p>
            <ApiEntries entryPoint="@lightbird/core/react" />
          </div>

          <div id="api-ui" className="mt-12">
            <ApiHeading id="api-ui-heading" title="UI Components" entryPoint="@lightbird/player-react" />
            <ApiEntries entryPoint="@lightbird/player-react" />
            <p className={noteClasses}>
              Import <code>@lightbird/player-react/styles.css</code> for the precompiled player styles.
              Import <code>@lightbird/player-react/responsive.css</code> for the responsive styles alone.
            </p>
            <CodeBlock className="mt-3.5" copyLabel="Copy styles import">
              {"import '@lightbird/player-react/styles.css';"}
            </CodeBlock>
          </div>
        </DocsSection>

        <DocsSection
          id="web-component"
          title={
            <>
              Web Component{" "}
              {/* Moves to the next line whole, and breaks only where it is wider than the line. */}
              <code className="inline-block max-w-full text-base font-normal tracking-normal text-subtle [overflow-wrap:anywhere]">
                @lightbird/player
              </code>
            </>
          }
        >
          <p className={proseClasses}>
            The <code>&lt;lightbird-player&gt;</code> custom element wraps <code>@lightbird/core</code> as a
            framework-agnostic Web Component — usable in Vue, Svelte, Angular, Solid, or plain HTML with no
            React dependency. It uses Shadow DOM for style encapsulation and lazy-loads the core engine (and
            FFmpeg.wasm, for MKV) only when an HLS, DASH or MKV source is first encountered.
          </p>
          <Reveal className="mt-7">
            <CodeBlock label="HTML" copyLabel="Copy Web Component example">
              {WC_USAGE}
            </CodeBlock>
          </Reveal>
          <ElementReference />
          <div className="mt-12">
            <ApiHeading id="web-component-exports" title="Package exports" entryPoint="@lightbird/player" showPackage={false} />
            <ApiEntries entryPoint="@lightbird/player" />
          </div>
        </DocsSection>

        <DocsSection id="private-media" title="Private Media">
          <PrivateMedia />
        </DocsSection>

        <DocsSection id="bundle-size" title="Bundle Size">
          <p className={proseClasses}>
            LightBird&apos;s &ldquo;lightweight&rdquo; promise is enforced, not assumed. The base{" "}
            <code>@lightbird/core</code> entry contains{" "}
            <strong className="font-semibold text-foreground">zero FFmpeg.wasm code</strong> — FFmpeg is reached
            only through a dynamic <code>import()</code> and a lazily-created Web Worker. An app that only plays
            MP4/WebM downloads none of the multi-megabyte FFmpeg payload. A CI bundle-size budget fails the build
            if the base entry grows past its threshold or regains a static FFmpeg import.
          </p>
          <Reveal className="mt-7">
            <TableCard label="Package bundle sizes" className="min-w-[44rem]">
              <thead>
                <tr>
                  <ColumnHeader>Package</ColumnHeader>
                  <ColumnHeader>Gzipped</ColumnHeader>
                  <ColumnHeader>When it loads</ColumnHeader>
                </tr>
              </thead>
              <tbody>
                {BUNDLE_SIZES.map(([name, size, loads]) => (
                  <TableRow key={name}>
                    <RowHeader className="whitespace-nowrap">
                      {name.startsWith("@") ? <code>{name}</code> : name}
                    </RowHeader>
                    <Cell>
                      <span className="whitespace-nowrap font-mono text-[0.8125rem] text-foreground">{size}</span>
                    </Cell>
                    <Cell>{loads}</Cell>
                  </TableRow>
                ))}
              </tbody>
            </TableCard>
          </Reveal>
          <p className={noteClasses}>
            Package sizes are each package&apos;s published entry file compressed with gzip, before a bundler
            minifies it. The CI budget measures the base entry the same way.
          </p>
        </DocsSection>

        <DocsSection id="browser-support" title="Browser Support">
          <BrowserSupport />
        </DocsSection>
      </main>
    </>
  );
}
