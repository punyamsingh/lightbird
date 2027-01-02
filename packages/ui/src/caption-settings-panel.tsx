"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  captionCss, describeCaptionOffset, CAPTION_LOOKS, CAPTION_OFFSET, CAPTION_SIZE,
  type CaptionLook, type CaptionSettings,
} from "@lightbird/core/captions";
import { ChevronLeft, Minus, Plus } from "lucide-react";
import { Button } from "./primitives/button";
import { Input } from "./primitives/input";
import { RadioGroup, RadioGroupRow } from "./primitives/radio-group";
import { Slider } from "./primitives/slider";

interface CaptionSettingsPanelProps {
  settings: CaptionSettings;
  /** Goes back to the list of subtitles. */
  onBack: () => void;
}

const heading = "text-xs font-medium text-muted-foreground";
const reset = "rounded-md px-2.5 text-left text-sm font-medium text-accent transition-colors hover:bg-foreground/10 disabled:opacity-50 disabled:hover:bg-transparent";

/** Seconds as they are typed. Keeps what is in the field until it is a number. */
function TimingField({ offset, onChange, labelledBy }: { offset: number; onChange: (seconds: number) => void; labelledBy: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      type="number"
      aria-labelledby={labelledBy}
      step={CAPTION_OFFSET.step}
      min={-CAPTION_OFFSET.limit}
      max={CAPTION_OFFSET.limit}
      value={typed ?? offset}
      onChange={(event) => {
        setTyped(event.target.value);
        if (event.target.value !== "") onChange(event.target.valueAsNumber);
      }}
      onBlur={() => setTyped(null)}
      className="h-9 min-w-0 flex-1 text-center tabular-nums"
    />
  );
}

/** Look, size, position and timing of the captions. Opens in place of the list of subtitles. */
export function CaptionSettingsPanel({ settings, onBack }: CaptionSettingsPanelProps) {
  const { preferences, offset, track } = useSyncExternalStore(settings.subscribe, settings.getState, settings.getState);
  const { look, size, position, restyle } = preferences;
  const [said, setSaid] = useState("");
  const timingId = useId();
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { backRef.current?.focus(); }, []);

  const shift = (seconds: number) => {
    settings.setOffset(offset + seconds);
    setSaid(describeCaptionOffset(settings.getState().offset));
  };
  // A subtitle with its own styles keeps them, unless the viewer says otherwise. Pictures cannot change.
  const ownStyle = Boolean(track?.picture) || (Boolean(track?.styled) && !restyle);
  const place = position ?? { x: 50, y: 100 };
  const sliders = [
    ["Text size", `${size}%`, { value: [size], ...CAPTION_SIZE, onValueChange: ([value]) => settings.update({ size: value }) }],
    ["Height on the screen", position ? `${100 - place.y}%` : "Automatic", {
      value: [100 - place.y], max: 100, step: 5, onValueChange: ([value]) => settings.update({ position: { ...place, y: 100 - value } }),
    }],
    ["Left to right", position ? `${place.x}%` : "Automatic", {
      value: [place.x], max: 100, step: 5, onValueChange: ([value]) => settings.update({ position: { ...place, x: value } }),
    }],
  ] as Array<[string, string, React.ComponentProps<typeof Slider>]>;

  return (
    <div>
      <button ref={backRef} type="button" aria-label="Back to subtitles" onClick={onBack} className="flex w-full items-center gap-1.5 rounded-md px-1.5 text-sm font-medium transition-colors hover:bg-foreground/10">
        <ChevronLeft aria-hidden="true" className="h-4 w-4" />Subtitle settings
      </button>
      <p role="status" className="sr-only">{said}</p>

      {track?.browserOnly ? (
        <p className="px-2.5 py-3 text-sm text-muted-foreground">
          This browser draws the subtitles of this stream itself. Change how they look in the caption settings of your device.
        </p>
      ) : (<>
        <div className="space-y-2 px-2.5 py-2">
          <p id={timingId} className={heading}>Timing in seconds</p>
          {track ? (<>
            <div className="flex items-center gap-1.5">
              <Button variant="secondary" size="icon" aria-label={`Show ${CAPTION_OFFSET.nudge} seconds earlier`} onClick={() => shift(-CAPTION_OFFSET.nudge)}><Minus aria-hidden="true" /></Button>
              <TimingField key={track.name} offset={offset} onChange={(seconds) => settings.setOffset(seconds)} labelledBy={timingId} />
              <Button variant="secondary" size="icon" aria-label={`Show ${CAPTION_OFFSET.nudge} seconds later`} onClick={() => shift(CAPTION_OFFSET.nudge)}><Plus aria-hidden="true" /></Button>
            </div>
            <p className="text-xs text-muted-foreground">{describeCaptionOffset(offset)}. Kept for this subtitle of this video.</p>
          </>) : <p className="text-sm text-muted-foreground">Turn on a subtitle to change its timing.</p>}
        </div>
        {track && <button type="button" disabled={!offset} onClick={() => { settings.setOffset(0); setSaid("Timing reset"); }} className={reset}>Reset timing</button>}

        <div className="mt-1.5 border-t border-foreground/10 pt-2">
          {track?.styled && (
            <label className="flex cursor-pointer items-start gap-2.5 px-2.5 pb-2 text-sm">
              <input type="checkbox" checked={restyle} onChange={(event) => settings.update({ restyle: event.target.checked })} className="mt-0.5 h-4 w-4 accent-accent" />
              <span>Replace the style of this subtitle<span className="block text-xs text-muted-foreground">It has its own look and positions.</span></span>
            </label>
          )}
          {track?.picture && <p className="px-2.5 pb-2 text-sm text-muted-foreground">This subtitle is stored as pictures. Only its timing can change.</p>}
          <fieldset disabled={ownStyle} className="min-w-0 disabled:opacity-50">
            <div aria-hidden="true" className="mx-2.5 mb-2 flex h-14 items-center justify-center overflow-hidden rounded-md bg-gradient-to-r from-neutral-800 to-neutral-400">
              <span style={{ ...Object.fromEntries(Object.entries(captionCss(look)).map(([name, value]) => [name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()), value])), fontSize: `${size / 100}rem`, padding: "0 .25em" }}>Sample</span>
            </div>
            <RadioGroup aria-label="Subtitle style" value={look} disabled={ownStyle} onValueChange={(value) => settings.update({ look: value as CaptionLook })}>
              {CAPTION_LOOKS.map(({ value, label }) => <RadioGroupRow key={value} value={value}>{label}</RadioGroupRow>)}
            </RadioGroup>
            <div className="px-2.5 pb-1">
              {sliders.map(([name, shown, slider]) => (
                <div key={name} className="space-y-2 pt-3">
                  <p className={heading}>{name}: {shown}</p>
                  <Slider aria-label={name} aria-valuetext={shown} disabled={ownStyle} {...slider} trackClassName="h-8" thumbClassName="h-8 w-3 border" />
                </div>
              ))}
              <p className="pt-2 text-xs text-muted-foreground">You can also drag the subtitles on the video.</p>
            </div>
          </fieldset>
          <div className="flex flex-col">
            <button type="button" disabled={!position || ownStyle} onClick={() => { settings.update({ position: null }); setSaid("Position reset"); }} className={reset}>Reset position</button>
            <button type="button" onClick={() => { settings.reset(); setSaid("Style and position reset"); }} className={reset}>Reset style and position</button>
          </div>
        </div>
      </>)}
    </div>
  );
}
