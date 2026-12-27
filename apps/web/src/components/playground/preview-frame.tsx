import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The 16:9 stage a live player fills. The player is laid over the whole frame
 * (`absolute inset-0`), so the frame can leave 16:9 without the player having to know. It
 * grows no taller than the screen below the navigation, which keeps the whole player in view
 * on a phone held sideways. A minimum height given by a caller wins over that limit: a
 * player that needs the room gets it, and the page scrolls.
 *
 * On a phone the frame runs into the page's gutters, to within a quarter rem of the screen's
 * edges: the control row of `<lightbird-player>` needs 352px, more than the column of a 360px
 * screen. The width is in rem, like the gutters, and written as a media query because `max-*`
 * takes no rem beside the pixel breakpoints of the theme.
 */
export function PreviewFrame({ className, ...frame }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "relative aspect-video max-h-[calc(100svh-theme(spacing.island)-1rem)] overflow-hidden rounded-2xl border border-hairline-strong bg-[radial-gradient(90%_90%_at_50%_40%,#0A2238,#000_72%)] shadow-[0_30px_80px_rgb(0_0_0/0.5)] [@media(max-width:26.5rem)]:-mx-5",
        className,
      )}
      {...frame}
    />
  );
}

/**
 * Names the element or component on show, as it is written in code. It sits over the top
 * left corner of the frame, after the player in the markup so that it is drawn above it.
 */
export function PreviewTag({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <code
      className={cn(
        "pointer-events-none absolute left-3.5 top-3.5 z-[1] flex h-[1.625rem] items-center whitespace-nowrap rounded-full border border-hairline-strong bg-black/70 px-2.5 font-mono text-xs text-foreground",
        className,
      )}
    >
      {children}
    </code>
  );
}
