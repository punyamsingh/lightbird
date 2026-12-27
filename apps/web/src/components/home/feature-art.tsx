import type { ReactNode } from "react";
import { BrowserIcon, CloudOffIcon, FileIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { ArtFrame } from "./art-frame";
import { Chip } from "./chip";

/** A small player: a file with its tracks, a caption that comes and goes, and a seek bar. */
export function PlayerArt() {
  return (
    <ArtFrame className="flex min-h-[15rem] flex-col justify-between gap-3 bg-[radial-gradient(120%_90%_at_50%_20%,#0B2540,#020406_70%)] p-3.5">
      <div className="flex flex-wrap gap-1.5">
        <Chip>movie.mkv</Chip>
        <Chip>Audio · English</Chip>
        <Chip>Subtitles · English</Chip>
      </div>
      <p className="home-art-caption self-center rounded-md bg-black/70 px-3 py-1.5 text-sm font-medium text-white">
        Subtitles render right over the picture.
      </p>
      {/* In a panel too narrow for the row, the end time moves to a line of its own. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-subtle">
        <span>12:04</span>
        <span className="h-[3px] min-w-12 flex-1 overflow-hidden rounded-full bg-white/[0.18]">
          {/* At rest it stands where the time beside it says: 12 minutes into 1:47:30. */}
          <span className="home-art-progress block h-full origin-left scale-x-[0.11] bg-brand" />
        </span>
        <span>1:47:30</span>
      </div>
    </ArtFrame>
  );
}

const stops = {
  plain: "border-hairline-strong bg-white/[0.03] text-foreground",
  reached: "border-link/60 bg-brand/[0.12] text-foreground shadow-[0_0_32px_hsl(var(--brand)/0.18)] [&_svg]:text-link",
  skipped: "border-dashed border-hairline-strong bg-white/[0.03] text-dim",
};

function FlowStop({ tone = "plain", icon, children }: { tone?: keyof typeof stops; icon: ReactNode; children: string }) {
  return (
    <div
      className={cn(
        "flex w-[4.5rem] flex-col items-center gap-2.5 rounded-xl border px-1.5 py-4 text-center text-xs min-[720px]:w-[5.25rem]",
        stops[tone],
      )}
    >
      {icon}
      <span>{children}</span>
    </div>
  );
}

/**
 * Where a local file goes: from the device to the browser, and no further. The three stops
 * stand in a row; in a panel too narrow for the row, home.css stands them in a column.
 */
export function PrivacyArt() {
  return (
    <ArtFrame className="home-flow flex min-h-[15rem] items-center px-3.5 py-5">
      <div className="home-flow-stops flex w-full items-center justify-center gap-2">
        <FlowStop icon={<FileIcon />}>Your file</FlowStop>
        <span className="relative h-px min-w-[1.125rem] max-w-16 flex-1 bg-link/50">
          {/* The courier is the track less its dot, so moving it by its own length carries the dot from end to end. */}
          <span className="home-art-courier pointer-events-none absolute -top-[3px] left-0 right-[7px] h-[7px]">
            <span className="block size-[7px] rounded-full bg-[#BFE3FF] shadow-[0_0_12px_hsl(var(--brand))]" />
          </span>
        </span>
        <FlowStop tone="reached" icon={<BrowserIcon />}>
          Your browser
        </FlowStop>
        <span className="h-0 min-w-[1.125rem] max-w-16 flex-1 border-t border-dashed border-white/20" />
        <FlowStop tone="skipped" icon={<CloudOffIcon />}>
          No upload
        </FlowStop>
      </div>
    </ArtFrame>
  );
}
