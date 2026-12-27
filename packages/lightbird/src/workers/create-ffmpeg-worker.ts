/**
 * Starts the FFmpeg worker. Bundlers only find the worker when `new Worker(new URL(...))` is
 * written inline like this. The build points the URL at the shipped file (see worker-url.ts).
 */
export function createFFmpegWorker(): Worker {
  return new Worker(new URL('./ffmpeg-worker.ts', import.meta.url), { type: 'module' });
}
