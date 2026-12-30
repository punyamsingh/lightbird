import { Download, X } from "lucide-react";
import { Button } from "./primitives/button";

interface SaveVideoButtonProps {
  /** Saved part from 0 to 1, or null while nothing is saved. */
  progress: number | null;
  onClick: () => void;
}

const RADIUS = 20;
const LENGTH = 2 * Math.PI * RADIUS;

/** Round glass button of the top bar. A ring around it shows how much has been saved. */
export function SaveVideoButton({ progress, onClick }: SaveVideoButtonProps) {
  const isSaving = progress !== null;
  const label = isSaving ? `Stop saving, ${Math.floor(progress * 100)}% saved` : "Save video";
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={isSaving ? `Saving ${Math.floor(progress * 100)}%` : label}
      onClick={onClick}
      className="lb-save-video group/save pointer-events-auto relative h-11 w-11 shrink-0 rounded-full bg-white/10 text-white backdrop-blur-md transition-[opacity,background-color] duration-300 ease-in-out hover:bg-white/20 hover:text-white"
    >
      {isSaving && (
        <svg aria-hidden="true" viewBox="0 0 44 44" className="absolute inset-0 !h-full !w-full -rotate-90">
          <circle
            cx="22" cy="22" r={RADIUS} fill="none" stroke="hsl(var(--accent))" strokeWidth="2.5" strokeLinecap="round"
            strokeDasharray={LENGTH} strokeDashoffset={LENGTH * (1 - progress)}
            className="transition-[stroke-dashoffset] duration-300"
          />
        </svg>
      )}
      <Download aria-hidden="true" strokeWidth={1.5} className={isSaving ? "group-hover/save:hidden group-focus-visible/save:hidden" : undefined} />
      {isSaving && <X aria-hidden="true" strokeWidth={1.5} className="hidden group-hover/save:block group-focus-visible/save:block" />}
    </Button>
  );
}
