/** Bytes per second in the largest fitting unit, such as `850 KB/s` or `3.4 MB/s`. */
export function formatSpeed(bytesPerSecond: number): string {
  const kilobytes = Number.isFinite(bytesPerSecond) ? Math.max(0, bytesPerSecond) / 1024 : 0;
  if (kilobytes < 1000) return `${Math.floor(kilobytes)} KB/s`;
  const megabytes = kilobytes / 1024;
  if (megabytes < 1000) return `${megabytes.toFixed(1)} MB/s`;
  return `${(megabytes / 1024).toFixed(1)} GB/s`;
}

/** Whole percent of a part from 0 to 1. Rounds down, so 100 means that nothing is missing. */
export function toPercent(part: number): number {
  if (Number.isNaN(part)) return 0;
  return Math.floor(Math.min(1, Math.max(0, part)) * 100);
}

export interface TorrentTitleParts {
  /** The name of the film or episode. */
  title: string;
  /** What a release name adds to it, such as `2014 · 1080p · BluRay`, or null. */
  details: string | null;
}

const VIDEO_EXTENSION = /\.(mp4|mkv|webm|mov|avi|wmv|flv|m4v|ts)$/i;
// Only words that are no part of an ordinary title. "4K", "Web" and "HDR" alone could be.
const QUALITY = /^[[(]?(\d{3,4}p|(blu-?ray|b[dr]rip|web-?(dl|rip)|hdtv|hdrip|dvdrip|remux|[xh]\.?26[45]|hevc)(?![a-z]))/i;
const YEAR = /^[[(]?(19|20)\d{2}[\])]?$/;

/**
 * Splits a release name such as `Big.Buck.Bunny.2008.1080p.BluRay.x264-GROUP`
 * into a title and its details. A name without quality words stays whole.
 */
export function splitTorrentTitle(name: string): TorrentTitleParts {
  const base = name.trim().replace(VIDEO_EXTENSION, "");
  // Dots and underscores stand for spaces only in a name that has no spaces.
  const words = (/\s/.test(base) ? base : base.replace(/[._]+/g, " ")).split(/\s+/).filter(Boolean);
  const quality = words.findIndex((word, index) => index > 0 && QUALITY.test(word));
  if (quality === -1) return { title: words.join(" "), details: null };

  const start = quality > 1 && YEAR.test(words[quality - 1]) ? quality - 1 : quality;
  const details = words.slice(start).map((word) => word.replace(/[[\](),]/g, "")).filter((word) => /\w/.test(word));
  const title = words.slice(0, start).join(" ").replace(/[\s\-–([]+$/, "");
  return title ? { title, details: details.join(" · ") } : { title: words.join(" "), details: null };
}
