/** Starts the media engine worker. Written inline for the reason given in create-ffmpeg-worker.ts. */
export function createEngineWorker(): Worker {
  return new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
}
