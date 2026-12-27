import { splitMediaName } from "./utils/media-name";

interface NowPlayingProps {
  /** Name of the current playlist item. */
  name: string;
  /**
   * Whether the name is a file name, whose extension is shown as a tag.
   * Pass false for a name in free text, such as a channel name. Defaults to true.
   */
  splitExtension?: boolean;
}

/**
 * The title of the current video, with its file extension set apart as a tag.
 * Rendered straight into the player's top bar, which fades it together with
 * the control bar.
 */
export function NowPlaying({ name, splitExtension = true }: NowPlayingProps) {
  const { title, extension } = splitExtension ? splitMediaName(name) : { title: name, extension: null };
  return (
    <>
      {/* Keeps the text readable over a bright picture. */}
      <div
        aria-hidden="true"
        className="lb-topbar-scrim absolute inset-x-0 top-0 -z-10 h-[calc(100%+4rem)] bg-gradient-to-b from-black/80 via-black/70 to-transparent transition-opacity duration-300 ease-in-out"
      />
      <div className="lb-now-playing flex min-w-0 flex-1 flex-col gap-1.5 text-white transition-opacity duration-300 ease-in-out">
        <span className="truncate font-mono text-[0.6875rem] uppercase leading-none tracking-[0.2em] text-white/80">
          Now playing
        </span>
        <span className="lb-now-playing-title flex min-w-0 items-baseline gap-2.5 text-lg font-medium leading-6 tracking-tight [text-shadow:0_1px_14px_rgb(0_0_0/0.7)]">
          <span className="truncate">{title}</span>
          {extension && (
            <span className="lb-now-playing-extension shrink-0 font-mono text-[0.6875rem] uppercase tracking-[0.14em] text-[color:color-mix(in_srgb,hsl(var(--accent))_60%,white)]">
              {extension}
            </span>
          )}
        </span>
      </div>
    </>
  );
}
