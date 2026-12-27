import { CopyButton } from "@/components/copy-button";
import { ShellCommand } from "@/components/shell-command";
import { cn } from "@/lib/utils";

type InstallCommandProps = {
  /** The command without a prompt. It is also what the copy button copies. */
  command: string;
  className?: string;
};

/**
 * A one-line shell command with a copy button, as tall as a button so it sits in a row of
 * actions. The copy button's own padding is all the space between the two, which keeps the
 * command on one line down to a 375px screen. Narrower than that it wraps rather than scrolls.
 */
export function InstallCommand({ command, className }: InstallCommandProps) {
  return (
    <div
      className={cn(
        "flex min-h-12 min-w-0 items-center justify-between rounded-xl border border-hairline-strong bg-black pl-4 pr-0.5 font-mono text-[0.8125rem]",
        className,
      )}
    >
      <span className="min-w-0 py-1 [overflow-wrap:anywhere]">
        <ShellCommand>{command}</ShellCommand>
      </span>
      <CopyButton text={command} label="Copy install command" className="shrink-0" />
    </div>
  );
}
