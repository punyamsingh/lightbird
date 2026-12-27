import type { ReactNode } from "react";
import { Card } from "@/components/card";
import { Eyebrow } from "@/components/eyebrow";
import { Reveal } from "@/components/reveal";
import { pages } from "@/lib/site";
import { cn } from "@/lib/utils";
import { ArrowLink } from "./arrow-link";
import { PlayerArt, PrivacyArt } from "./feature-art";
import { IntegrationTabs } from "./integration-tabs";
import { integrations } from "./integrations";
import { QualityLadder } from "./quality-ladder";
import { ShortcutKeycaps } from "./shortcut-keycaps";
import { SubtitleSyncDemo } from "./subtitle-sync-demo";

type FeatureCardProps = {
  /** Columns of the twelve it takes on a medium and on a wide screen. */
  span: string;
  /** Milliseconds to hold its reveal back, so a row of cards arrives one after another. */
  delay?: number;
  art: ReactNode;
  title: string;
  link?: { href: string; label: string };
  children: string;
};

/*
 * The padding of a card grows with the text, but only up to a share of the screen: on a phone
 * with enlarged text, the room is worth more to the content than to its margins.
 */
const pad = "p-[min(1.5rem,7.5vw)]";

function FeatureCard({ span, delay, art, title, link, children }: FeatureCardProps) {
  return (
    <Reveal delay={delay} className={span}>
      <Card as="article" className={cn("flex h-full flex-col gap-3", pad)}>
        {art}
        <h2 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-white [overflow-wrap:anywhere]">{title}</h2>
        <p className="text-pretty text-[0.9375rem] text-subtle">{children}</p>
        {link && (
          <ArrowLink href={link.href} className="mt-auto self-start">
            {link.label}
          </ArrowLink>
        )}
      </Card>
    </Reveal>
  );
}

// One column on a narrow screen: twelve tracks and their gaps would not fit beside enlarged text.
const grid = "grid grid-cols-1 gap-4 min-[720px]:grid-cols-12";
const full = "min-[720px]:col-span-12";
const wide = `${full} lg:col-span-7`;
const narrow = `${full} lg:col-span-5`;
const third = "min-[720px]:col-span-6 lg:col-span-4";

/** What the player does and what the packages are for, as a grid of cards. */
export function FeatureGrid() {
  return (
    <section aria-label="What LightBird does" className={cn("site-wrap pt-[4.5rem]", grid)}>
      <FeatureCard
        span={wide}
        art={<PlayerArt />}
        title="Watch local videos"
        link={{ href: pages.mkv.path, label: "Learn about MKV playback" }}
      >
        Select MP4 or WebM files, manage a playlist, and load subtitles. Local files are read in your browser rather
        than uploaded to a video server.
      </FeatureCard>
      <FeatureCard span={narrow} delay={90} art={<PrivacyArt />} title="Your files stay with you">
        Local files are read and processed in your browser. No account is required.
      </FeatureCard>
      <FeatureCard
        span={third}
        art={<QualityLadder />}
        title="Open a video stream"
        link={{ href: pages.hls.path, label: "Play an M3U8 stream" }}
      >
        Use Open URL for a remote video or an accessible HLS stream. Playback depends on the source&apos;s access
        rules, codec support, and browser requirements.
      </FeatureCard>
      <FeatureCard span={third} delay={90} art={<SubtitleSyncDemo />} title="Subtitles that keep time">
        Load SRT, VTT, or ASS/SSA files from the subtitles menu, and adjust the sync offset when the timing is off.
      </FeatureCard>
      <FeatureCard span={third} delay={180} art={<ShortcutKeycaps />} title="Keyboard first">
        Seek, step frame by frame, loop a section, and jump between chapters without the mouse. Every shortcut can
        be rebound.
      </FeatureCard>

      <Reveal className={full}>
        <Card as="article" className={cn("flex flex-wrap gap-10 min-[720px]:p-10", pad)}>
          <div className="flex min-w-0 flex-[4_1_20rem] flex-col gap-3.5">
            <Eyebrow>For developers</Eyebrow>
            <h2 className="text-[2rem] font-semibold leading-tight tracking-[-0.03em] text-white [overflow-wrap:anywhere]">
              Build with LightBird
            </h2>
            <p className="text-pretty text-[0.9375rem] text-subtle">
              Use a ready-made React player, a framework-independent custom element, or the core playback engine and
              hooks to create your own interface.
            </p>
            <ul className="mt-2 border-t border-hairline">
              {integrations.map(({ packageName, summary }) => (
                <li
                  key={packageName}
                  className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-hairline py-2 text-sm text-subtle"
                >
                  <code className="font-mono text-[0.8125rem] text-foreground [overflow-wrap:anywhere]">{packageName}</code>
                  {summary}
                </li>
              ))}
            </ul>
            <ArrowLink href={pages.react.path} className="mt-auto self-start">
              Add a React video player
            </ArrowLink>
          </div>
          <div className="min-w-0 flex-[6_1_26.25rem]">
            <IntegrationTabs />
          </div>
        </Card>
      </Reveal>
    </section>
  );
}
