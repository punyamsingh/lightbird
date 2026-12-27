/** A playlist item name split for display. */
export interface MediaNameParts {
  /** The name without its file extension. */
  title: string;
  /** The file extension without the dot, as written, or null when there is none. */
  extension: string | null;
}

// Stream names are free text, so only a short run of letters and digits counts
// as an extension. Requiring a letter keeps "Channel 7.1" and "Episode 1.5" whole.
const EXTENSION = /^(?=.*[a-z])[a-z0-9]{1,5}$/i;

/** Splits `Holiday.mp4` into `Holiday` and `mp4`. A name without a file extension is returned whole. */
export function splitMediaName(name: string): MediaNameParts {
  const dot = name.lastIndexOf(".");
  const extension = name.slice(dot + 1);
  // A leading dot marks a hidden file, not an extension.
  if (dot <= 0 || !EXTENSION.test(extension)) return { title: name, extension: null };
  return { title: name.slice(0, dot), extension };
}
