import { PlaybackError, type PlaybackAsset } from './playback-error';

export function assetError(asset?: PlaybackAsset): PlaybackError {
  return new PlaybackError('worker_asset', 'worker', 'mkv', undefined, asset);
}

/** The error for one file. Only the workers need the text, so it stays out of the base bundle. */
export function fileError(file: PlaybackAsset['file'], problem: PlaybackAsset['problem']): PlaybackError {
  return assetError({
    file,
    problem,
    message: problem === 'missing'
      ? `The media engine could not load ${file}. Check that it is in the asset folder.`
      : `The media engine found ${file} from another version or build. Copy all asset files again.`,
  });
}

/** Reads a file of the asset folder. Used in the workers. */
export async function fetchAsset(baseURL: string, file: PlaybackAsset['file'], cache?: RequestCache): Promise<ArrayBuffer> {
  const response = await fetch(`${baseURL}/${file}`, { cache }).catch(() => undefined);
  // Many apps answer every unknown path with their page.
  const isPage = /^text\/html\b/i.test(response?.headers.get('content-type') ?? '');
  const data = response?.ok && !isPage ? await response.arrayBuffer().catch(() => undefined) : undefined;
  if (!data) throw fileError(file, 'missing');
  return data;
}
