import { useCallback, useEffect, useRef, useState } from "react";
import type { PlaylistItem } from "@lightbird/core";
import type { UseMagnetReturn } from "@lightbird/core/react";
import { useToast } from "./use-toast";

export interface SavingVideo {
  url: string;
  /** From 0 to 1. */
  progress: number;
}

/** Saves one video of a torrent at a time. Asking again for the one being saved stops it. */
export function useSaveVideo(saveFile: UseMagnetReturn["saveFile"]) {
  const { toast } = useToast();
  const [saving, setSaving] = useState<SavingVideo | null>(null);
  const activeRef = useRef<{ url: string; controller: AbortController } | null>(null);

  const stopSaving = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current.controller.abort();
    activeRef.current = null;
    setSaving(null);
    toast({ title: "Saving stopped" });
  }, [toast]);

  useEffect(() => () => activeRef.current?.controller.abort(), []);

  const saveVideo = useCallback(async ({ url, name }: Pick<PlaylistItem, "url" | "name">) => {
    if (activeRef.current) {
      const same = activeRef.current.url === url;
      if (same) stopSaving();
      else toast({ title: "Another video is being saved", description: "Wait until it is done, or stop it first." });
      return;
    }
    const active = { url, controller: new AbortController() };
    activeRef.current = active;
    const isActive = () => activeRef.current === active;
    let shown = -1;
    try {
      const result = await saveFile(url, {
        signal: active.controller.signal,
        onProgress: (progress) => {
          const percent = Math.floor(progress * 100);
          if (!isActive() || percent === shown) return;
          shown = percent;
          setSaving({ url, progress });
        },
      });
      if (isActive() && result === "saved") toast({ title: "Video saved", description: name });
      if (isActive() && result === "downloading") toast({ title: "Saving to your downloads", description: name });
    } catch (error) {
      if (!isActive()) return;
      toast({
        title: "The video could not be saved",
        description: (error as Error).name === "QuotaExceededError" ? "There is not enough space there." : "Try again, or choose another place.",
        variant: "destructive",
      });
    }
    if (!isActive()) return;
    activeRef.current = null;
    setSaving(null);
  }, [saveFile, stopSaving, toast]);

  return { saving, saveVideo, stopSaving };
}
