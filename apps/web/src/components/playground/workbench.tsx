"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buttonClasses } from "@/components/button-link";
import { generateSnippet } from "@/lib/playground-snippet";
import { cn } from "@/lib/utils";
import {
  defaultOptions,
  hostedPlaceholder,
  SAMPLES,
  toConfig,
  type PlaygroundOptions,
  type PreviewUrls,
} from "./options";
import { OptionsPanel } from "./options-panel";
import { ReactPreview } from "./react-preview";
import { SnippetCard } from "./snippet-card";
import { useTarget } from "./target";
import { useFileDrop } from "./use-file-drop";
import { WebComponentPreview } from "./web-component-preview";

const note = "text-sm text-dim";

/**
 * The preview starts without a video. The page opens on the Web Component, so a sample would
 * begin streaming from another site on every visit, wanted or not; until the visitor chooses,
 * the snippet shows where a video's address goes.
 */
const noVideo = { src: "", snippetSrc: hostedPlaceholder("video.mp4") };

/**
 * The playground below its introduction: a live player, the options that shape it and the
 * code that reproduces it. One set of options drives both the preview and the snippet.
 *
 * In the markup the options come between the preview and the code, which is the order they
 * are used in and the order a narrow screen stacks them in. On a wide screen the options
 * stand beside the other two.
 */
export function Workbench() {
  const [target] = useTarget();
  const isWebComponent = target === "web-component";
  const [options, setOptions] = useState(defaultOptions);
  // The two addresses as the preview has them: a step behind the fields while one is typed.
  const [appliedUrls, setAppliedUrls] = useState<PreviewUrls>({ poster: "", subtitleUrl: "" });
  // What the preview plays, and what the snippet shows in its place.
  const [video, setVideo] = useState(noVideo);
  const objectUrl = useRef<string | null>(null);

  const releaseObjectUrl = useCallback(() => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }, []);
  useEffect(() => releaseObjectUrl, [releaseObjectUrl]);

  // The playlist plays in place of the single video, so a video that has just been chosen
  // would stay out of sight for as long as the playlist stayed on.
  const show = useCallback((chosen: typeof noVideo) => {
    setVideo(chosen);
    setOptions((current) => (current.playlist ? { ...current, playlist: false } : current));
  }, []);

  const loadFile = useCallback(
    (file: File) => {
      releaseObjectUrl();
      const src = URL.createObjectURL(file);
      objectUrl.current = src;
      show({ src, snippetSrc: hostedPlaceholder(file.name) });
    },
    [releaseObjectUrl, show],
  );

  const loadSample = (url: string) => {
    releaseObjectUrl();
    show({ src: url, snippetSrc: url });
  };

  const fileDrop = useFileDrop(loadFile);

  const changeOptions = useCallback(
    (changes: Partial<PlaygroundOptions>) => setOptions((current) => ({ ...current, ...changes })),
    [],
  );
  const applyUrls = useCallback(
    (urls: Partial<PreviewUrls>) => setAppliedUrls((current) => ({ ...current, ...urls })),
    [],
  );

  // Kept stable between renders: the preview applies its configuration whenever it changes.
  // It takes the two addresses as they were last committed, while the snippet follows the fields.
  const previewConfig = useMemo(
    () => toConfig({ ...options, ...appliedUrls }, video.src),
    [options, appliedUrls, video.src],
  );
  const snippet = useMemo(
    () => generateSnippet(toConfig(options, video.snippetSrc), target),
    [options, video.snippetSrc, target],
  );

  return (
    <div className="mt-10 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:grid-rows-[auto_1fr] lg:gap-y-4">
      {/*
        The whole column takes a dropped file, not the frame alone: the control under it says
        "drop", and a file that lands beside its target would replace the page. The React
        player has a drop target of its own.
      */}
      <section
        aria-labelledby="playground-preview"
        className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1"
        {...(isWebComponent ? fileDrop.zone : undefined)}
      >
        <h2 id="playground-preview" className="sr-only">
          Preview
        </h2>
        {isWebComponent ? (
          <>
            <WebComponentPreview config={previewConfig} dragging={fileDrop.dragging} />
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Before its label, so the label can show when the input has keyboard focus. */}
              <input
                id="playground-file"
                type="file"
                accept="video/*,.mkv"
                className="peer sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // Let go of the file: an input that still holds it reports nothing when the
                  // same file is chosen again, as after a sample took its place.
                  event.target.value = "";
                  if (file) loadFile(file);
                }}
              />
              <label
                htmlFor="playground-file"
                className={buttonClasses({
                  size: "sm",
                  className:
                    "cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-[3px] peer-focus-visible:outline-link",
                })}
              >
                Drop or browse a video
              </label>
              <span className="text-dim">or try a stream:</span>
              {SAMPLES.map(({ name, url }) => (
                <button
                  key={url}
                  type="button"
                  aria-pressed={!options.playlist && video.src === url}
                  onClick={() => loadSample(url)}
                  className={buttonClasses({ variant: "quiet", size: "sm" })}
                >
                  {name}
                </button>
              ))}
            </div>
            <p className={cn(note, "mt-3.5")}>
              Everything runs in your browser — files never leave your machine. The browser plays MP4 and
              WebM itself. For an address that ends in .m3u8 or .mkv the element loads the core engine on
              demand; a file from your device is always played by the browser.
            </p>
          </>
        ) : (
          <>
            <ReactPreview />
            <p className={note}>
              The React drop-in is self-configuring — it ships its own upload UI, controls, subtitles, and
              playlist. Try it here, then copy the snippet.
            </p>
          </>
        )}
      </section>
      <OptionsPanel
        options={options}
        onChange={changeOptions}
        appliedUrls={appliedUrls}
        onApplyUrls={applyUrls}
        className="lg:col-start-2 lg:row-span-2 lg:row-start-1"
      />
      <SnippetCard snippet={snippet} className="lg:col-start-1 lg:row-start-2" />
    </div>
  );
}
