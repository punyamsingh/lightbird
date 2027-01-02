/** The part of the core that the element uses, for the standalone builds. See `ElementCore`. */
import { configureLightBird, getConfig } from '../../lightbird/src/config';

export { configureLightBird };
export { createVideoPlayer, prepareVideoPlayer } from '../../lightbird/src/video-processor';
export { DashPlayer } from '../../lightbird/src/players/dash-player';
export { HLSPlayer } from '../../lightbird/src/players/hls-player';
export { SubtitleConverter } from '../../lightbird/src/subtitles/subtitle-converter';
export { describeNativePlaybackError, describePlaybackError } from '../../lightbird/src/utils/playback-error';

// The media engine of the same version lies next to this file. What the page has set comes first.
if (!getConfig().assetBase) configureLightBird({ assetBase: new URL('.', import.meta.url).href + 'engine' });
