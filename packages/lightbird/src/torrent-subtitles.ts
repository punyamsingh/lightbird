/** Subtitle files that the player can show. */
const SUBTITLE_FILE = /\.(srt|vtt)$/i;
/** Larger than any real subtitle file. */
const MAX_BYTES = 5 * 1024 * 1024;
const EPISODE = /s(\d{1,2})[ ._-]?e(\d{1,3})(?!\d)|(?:^|\D)(\d{1,2})x(\d{2,3})(?!\d)/i;

interface NamedFile {
  name: string;
  path: string;
  length: number;
}

const withoutExtension = (name: string) => name.replace(/\.[^.]*$/, '').toLowerCase();

function episodeOf(path: string): string | undefined {
  const match = EPISODE.exec(path);
  return match ? `${Number(match[1] ?? match[3])}x${Number(match[2] ?? match[4])}` : undefined;
}

/**
 * The subtitle files of a torrent that belong to one of its videos: named after the video,
 * in a folder named after it, or for the same episode. With one video they all do.
 */
export function subtitlesFor<T extends NamedFile>(video: NamedFile, files: T[], videos: NamedFile[]): T[] {
  const subtitles = files
    .filter(({ name, length }) => SUBTITLE_FILE.test(name) && length > 0 && length <= MAX_BYTES)
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  if (videos.length < 2) return subtitles;

  const title = withoutExtension(video.name);
  const others = videos.map(({ name }) => withoutExtension(name)).filter((name) => name !== title);
  const episode = episodeOf(video.name);
  return subtitles.filter(({ name, path }) => {
    const parts = path.toLowerCase().split(/[\\/]/);
    const named = (videoTitle: string) =>
      parts.includes(videoTitle) || withoutExtension(name) === videoTitle || name.toLowerCase().startsWith(`${videoTitle}.`);
    if (named(title)) return true;
    // "Film.srt" is also the start of "Film.2.srt".
    if (others.some(named)) return false;
    return episode !== undefined && episodeOf(path) === episode;
  });
}
