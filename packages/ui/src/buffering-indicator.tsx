import { Loader2 } from "lucide-react";

interface BufferingIndicatorProps {
  text: string;
  /** A number that changes all the time, such as the speed. */
  detail?: string;
}

/** Over the picture while a video that has already started waits for more data. The player announces it. */
export function BufferingIndicator({ text, detail }: BufferingIndicatorProps) {
  return (
    <div className="lb-buffering pointer-events-none absolute inset-0 z-10 flex items-center justify-center motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
      <div className="flex max-w-[90%] items-center gap-3 rounded-full bg-black/60 px-4 py-2.5 text-sm text-white backdrop-blur-md">
        <Loader2 aria-hidden="true" strokeWidth={1.5} className="size-5 shrink-0 motion-safe:animate-spin" />
        <span>{text}</span>
        {detail && <span className="truncate tabular-nums text-white/70">{detail}</span>}
      </div>
    </div>
  );
}
