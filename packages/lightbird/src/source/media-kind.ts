import type { PlaybackErrorDetail } from '../utils/playback-error';
import type { MediaRequestPolicy } from './request-policy';

/** Override the source type when a filename or MIME type is unreliable. `mkv` also plays AVI, FLV and MPEG transport stream files. */
export type MediaSourceType = 'native' | 'mkv' | 'hls' | 'dash';

/** Asks for a new address of the same media. */
export interface MediaRenewalRequest {
  /** The `mediaId` of the source. */
  mediaId?: string;
  /** The address that stopped working. */
  url: string;
  /** What went wrong. The video element does not tell an expired address from a broken one. */
  error: PlaybackErrorDetail;
  /** Aborted when the viewer moves on, or when the answer takes more than 15 seconds. */
  signal: AbortSignal;
}

/** Resolves to the new address, or to `null` when there is none and the error is final. */
export type RenewMediaSource = (request: MediaRenewalRequest) => string | null | Promise<string | null>;

export interface MediaRenewalOptions {
  /** Names the media for the host, whatever address it has. */
  mediaId?: string;
  /** Called when the address may have expired. Playback goes on at the address it returns. */
  renewSource?: RenewMediaSource;
}

export interface MediaSourceOptions extends MediaRenewalOptions {
  type?: MediaSourceType;
  signal?: AbortSignal;
  /** Headers and credentials for the requests of this source. */
  requests?: MediaRequestPolicy;
}

export type MediaSource = string | Blob;

export function mimeType(value: string): MediaSourceType | undefined {
  const mime = value.split(';', 1)[0].trim().toLowerCase();
  if (/^(application|audio)\/(x-mpegurl|vnd\.apple\.mpegurl|mpegurl)$/.test(mime)) return 'hls';
  if (mime === 'application/dash+xml') return 'dash';
  if (/^(video|audio)\/(x-)?matroska$|^video\/(avi|(x-)?msvideo|x-flv|mp2t|mpeg)$/.test(mime)) return 'mkv';
  if (mime.startsWith('video/') || mime.startsWith('audio/')) return 'native';
}

/** For a file name, in which `?` and `#` are ordinary characters. */
function nameType(fileName: string): MediaSourceType | undefined {
  const name = fileName.toLowerCase();
  if (name.endsWith('.m3u8')) return 'hls';
  if (name.endsWith('.mpd')) return 'dash';
  if (/\.(mk[av]|divx|asf|vob|avi|wmv|flv|m?2?ts|mpe?g)$/.test(name)) return 'mkv';
  if (/\.(mp[34]|m4[av]|webm|og[gv]|mov|aac|wav|flac|opus)$/.test(name)) {
    return 'native';
  }
}

/** For a URL, without its query string and fragment. */
export function pathType(url: string): MediaSourceType | undefined {
  return nameType(url.split(/[?#]/, 1)[0]);
}

/** Synchronous classification. Undefined means the URL can benefit from discovery. */
export function inferMediaSourceType(source: MediaSource, type?: MediaSourceType): MediaSourceType | undefined {
  if (type === 'native' || type === 'hls' || type === 'dash' || type === 'mkv') return type;
  if (typeof source !== 'string') {
    return nameType('name' in source ? String(source.name) : '') ?? mimeType(source.type) ?? 'native';
  }
  if (source.startsWith('data:')) return mimeType(source.slice(5).split(/[,;]/, 1)[0]) ?? 'native';
  if (/^(?!https?:)[a-z][a-z\d+.-]*:/i.test(source)) return 'native';
  // A MIME hint anywhere in the URL means HLS, as it does for isHlsUrl.
  if (/application\/(x-mpegurl|vnd\.apple\.mpegurl)/i.test(source)) return 'hls';
  // Relative network URLs use the same rules as absolute ones.
  return pathType(source.replace(/^(?:https?:)?\/\/[^/?#]+/i, ''));
}
