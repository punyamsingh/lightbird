"use client";

import { useEffect, useId, useRef } from "react";
import { Eyebrow } from "@/components/eyebrow";
import { WEB_COMPONENT_FEATURES } from "@/lib/playground-snippet";
import { cn } from "@/lib/utils";
import { toggleFeature, type PlaygroundOptions, type PreviewUrls } from "./options";
import { useTarget } from "./target";

type SwitchRowProps = {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

/** An on/off option. The whole row is the switch: the label names it, the hint describes it. */
function SwitchRow({ label, hint, checked, onChange }: SwitchRowProps) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={`${id}-label`}
      aria-describedby={`${id}-hint`}
      onClick={() => onChange(!checked)}
      className="group flex min-h-[3.75rem] w-full items-center justify-between gap-4 border-b border-hairline py-2 text-left"
    >
      <span>
        <span id={`${id}-label`} className="block text-sm/normal font-semibold">
          {label}
        </span>
        <span id={`${id}-hint`} className="block text-xs/normal text-dim">
          {hint}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="w-[2.875rem] shrink-0 rounded-full bg-white/[0.16] p-[0.1875rem] transition-colors duration-300 group-aria-checked:bg-primary"
      >
        <span className="block size-5 rounded-full bg-white transition-transform [transition-duration:400ms] ease-brand group-aria-checked:translate-x-5" />
      </span>
    </button>
  );
}

type UrlFieldProps = {
  label: string;
  placeholder: string;
  hint?: string;
  value: string;
  /** The address the preview uses, which follows `value` only when it is committed. */
  applied: string;
  onChange: (value: string) => void;
  /** The visitor has finished with the address: Enter was pressed, or the field was left. */
  onCommit: () => void;
};

function UrlField({ label, placeholder, hint, value, applied, onChange, onCommit }: UrlFieldProps) {
  const id = useId();
  // Space around an address is not part of it.
  const pending = value.trim() !== applied.trim();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[0.8125rem] text-subtle">
        {label}
      </label>
      {/*
        16px on a phone, where a smaller field makes Safari zoom the page on focus. Focus is
        shown by the site's own ring, as on every other control.
      */}
      <input
        id={id}
        type="url"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onCommit}
        onKeyDown={(event) => {
          // Enter that confirms a word being composed is not the end of the address.
          if (event.key === "Enter" && !event.nativeEvent.isComposing) onCommit();
        }}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="h-11 min-w-0 rounded-[0.625rem] border border-hairline-strong bg-black px-3 text-base text-foreground placeholder:text-[#6F7B88] md:text-sm"
      />
      {/*
        Always on the page, and worded the same whatever is typed: a screen reader reads the
        line out when it appears, not again with every key. Empty, it takes up no room.
      */}
      <p aria-live="polite" className="text-xs/normal text-subtle empty:-mt-1.5">
        {pending && "Press Enter or leave the field to update the preview."}
      </p>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs/normal text-dim">
          {hint}
        </p>
      )}
    </div>
  );
}

type OptionsPanelProps = {
  options: PlaygroundOptions;
  onChange: (changes: Partial<PlaygroundOptions>) => void;
  /** The addresses the preview uses, and the way to bring one in line with its field. */
  appliedUrls: PreviewUrls;
  onApplyUrls: (urls: Partial<PreviewUrls>) => void;
  className?: string;
};

/**
 * The attributes of `<lightbird-player>`, as switches, chips and fields. The React component
 * takes none of them, so while it is the target they are shown switched off, as what the
 * other target offers, and on a narrow screen they step aside for the code.
 */
export function OptionsPanel({ options, onChange, appliedUrls, onApplyUrls, className }: OptionsPanelProps) {
  const [target, setTarget] = useTarget();
  const isReact = target === "react";
  const id = useId();
  const controlsRef = useRef<HTMLFieldSetElement>(null);
  const focusPending = useRef(false);

  // The note's button leaves the page as it switches target: carry on at the first option.
  useEffect(() => {
    if (!focusPending.current || isReact) return;
    focusPending.current = false;
    controlsRef.current?.querySelector("button")?.focus();
  }, [isReact]);

  return (
    <section
      aria-labelledby={`${id}-title`}
      // Wraps a long token, such as a list joined with slashes, once the text is enlarged.
      className={cn(
        "flex min-w-0 flex-col gap-5 break-words rounded-[1.25rem] border border-hairline bg-surface-1/[0.94] p-6",
        className,
      )}
    >
      <Eyebrow as="h2" id={`${id}-title`}>
        Options
      </Eyebrow>

      {isReact && (
        <p className="rounded-[0.625rem] border border-link/35 bg-brand/[0.08] px-3.5 py-3 text-[0.8125rem]/normal text-foreground">
          The React <code className="font-mono">&lt;LightBirdPlayer /&gt;</code> is a zero-config drop-in — it
          manages its own controls and options internally. Switch to the{" "}
          <button
            type="button"
            onClick={() => {
              focusPending.current = true;
              setTarget("web-component");
            }}
            className="rounded-sm font-medium text-link underline underline-offset-2 hover:text-link-hover"
          >
            Web Component
          </button>{" "}
          option to tweak attributes live.
        </p>
      )}

      <fieldset
        ref={controlsRef}
        disabled={isReact}
        className="flex min-w-0 flex-col gap-5 disabled:opacity-40 max-lg:disabled:hidden"
      >
        <legend className="sr-only">Web Component attributes</legend>
        <div className="flex flex-col">
          <SwitchRow
            label="Controls"
            hint="Show the LightBird control bar"
            checked={options.controls}
            onChange={(controls) => onChange({ controls })}
          />
          {options.controls && (
            <SwitchRow
              label="Native controls"
              hint="Use the browser's built-in controls instead"
              checked={options.nativeControls}
              onChange={(nativeControls) => onChange({ nativeControls })}
            />
          )}
          <SwitchRow
            label="Autoplay"
            hint="Start on load (pair with muted)"
            checked={options.autoPlay}
            onChange={(autoPlay) => onChange({ autoPlay })}
          />
          <SwitchRow
            label="Muted"
            hint="Start without sound"
            checked={options.muted}
            onChange={(muted) => onChange({ muted })}
          />
          <SwitchRow
            label="Playlist"
            hint="Load a 3-clip sample playlist (sources attribute)"
            checked={options.playlist}
            onChange={(playlist) => onChange({ playlist })}
          />
        </div>

        {options.controls && !options.nativeControls && (
          <div>
            <h3 id={`${id}-features`} className="text-sm/normal font-semibold">
              Control-bar features
            </h3>
            <p id={`${id}-features-hint`} className="mt-1.5 text-xs/normal text-dim">
              Allow-list shown in the control bar. Some only appear when relevant (audio for multi-track,
              subtitles with a track, playlist for 2+ sources).
            </p>
            <div
              role="group"
              aria-labelledby={`${id}-features`}
              aria-describedby={`${id}-features-hint`}
              className="mt-3 flex flex-wrap gap-2"
            >
              {WEB_COMPONENT_FEATURES.map((feature) => (
                <button
                  key={feature}
                  type="button"
                  aria-pressed={options.features.includes(feature)}
                  onClick={() => onChange({ features: toggleFeature(options.features, feature) })}
                  // Forced colours drop the tint of a pressed chip, so there it is underlined.
                  className="min-h-11 rounded-full border border-hairline-strong px-3.5 font-mono text-xs text-subtle transition-[background-color,border-color,color,transform] duration-300 ease-brand hover:text-white active:scale-[0.94] aria-pressed:border-link/80 aria-pressed:bg-brand/[0.12] aria-pressed:text-white forced-colors:aria-pressed:underline forced-colors:aria-pressed:decoration-2 forced-colors:aria-pressed:underline-offset-4"
                >
                  {feature}
                </button>
              ))}
            </div>
          </div>
        )}

        <UrlField
          label="Poster URL"
          placeholder="https://…/poster.jpg"
          hint="This page is cross-origin isolated, so the preview shows a poster from another site only when that site sends Cross-Origin-Resource-Policy: cross-origin. A page that is not isolated has no such limit."
          value={options.poster}
          applied={appliedUrls.poster}
          onChange={(poster) => onChange({ poster })}
          onCommit={() => onApplyUrls({ poster: options.poster })}
        />
        <UrlField
          label="Subtitle URL"
          placeholder="https://…/captions.vtt (or .srt)"
          hint="Adds a track so the control bar's CC picker appears. .srt is converted to VTT automatically."
          value={options.subtitleUrl}
          applied={appliedUrls.subtitleUrl}
          onChange={(subtitleUrl) => onChange({ subtitleUrl })}
          onCommit={() => onApplyUrls({ subtitleUrl: options.subtitleUrl })}
        />

        <p className="border-t border-hairline pt-4 text-xs/normal text-dim">
          The styled bar also includes a settings menu (playback speed + brightness/contrast/saturation/hue)
          and a picture-in-picture button where supported. An audio-track picker appears automatically for
          multi-track sources (e.g. MKV or HLS with several audio renditions).
        </p>
      </fieldset>
    </section>
  );
}
