import Image from "next/image";
import { HomeIntroduction } from "@/components/home-introduction";
import { LightBirdPlayer, PlayerErrorBoundary } from "@lightbird/player-react";

export default function Home() {
  return (
    <main className="bg-background text-foreground">
      <section
        aria-label="Online video player"
        className="flex h-[calc(100dvh-var(--site-header-height))] flex-col overflow-hidden"
      >
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <PlayerErrorBoundary>
            <LightBirdPlayer
              emptyStateIcon={<Image src="/lightbird-logo.png" alt="" width={64} height={64} unoptimized />}
            />
          </PlayerErrorBoundary>
        </div>
      </section>
      <HomeIntroduction />
    </main>
  );
}
