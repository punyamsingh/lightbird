/// <reference lib="webworker" />

import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import { toBlobURL, fetchFile } from '@ffmpeg/util';
import { PlaybackError, type PlaybackErrorCode } from '../utils/playback-error';
import { streamHeader } from '../parsers/ffmpeg-log';

// ─── Message Protocol ────────────────────────────────────────────────────────

// Messages sent FROM main thread TO worker
export type WorkerInbound =
  | {
      id: string;
      type: 'REMUX';
      payload: {
        file: File;
        fileName: string;
        audioTrackIndex: number;
        /** Explicit switches require a matching stream even on video-only inputs. */
        requireAudio?: true;
      };
    }
  | {
      id: string;
      type: 'PROBE';
      payload: { file: File };
    }
  | {
      id: string;
      type: 'EXTRACT_SUBTITLE';
      payload: {
        file: File;
        fileName: string;
        trackIndex: number;
      };
    };

// Messages sent FROM worker TO main thread
export type WorkerOutbound =
  | { id: string; type: 'PROGRESS'; progress: number }
  | { id: string; type: 'REMUX_DONE'; data: Uint8Array; logs: string }
  | { id: string; type: 'PROBE_DONE'; logs: string }
  | { id: string; type: 'EXTRACT_SUBTITLE_DONE'; srtText: string }
  | { id: string; type: 'ERROR'; error: string; code?: 'INVALID_AUDIO_TRACK' | PlaybackErrorCode };

// ─── FFmpeg Instance (worker-local, not the main-thread singleton) ───────────

let ffmpeg: FFmpeg | null = null;
let assets: { coreURL: string; wasmURL: string } | undefined;

async function getWorkerFFmpeg(): Promise<FFmpeg> {
  if (ffmpeg) return ffmpeg;

  const instance = new FFmpeg();
  // Load from our own origin (public/ffmpeg/) — avoids COEP restrictions on
  // cross-origin fetches that would block unpkg.com at runtime.
  const baseURL = '/ffmpeg';
  assets ??= {
    coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
    wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
  };
  await instance.load(assets);
  ffmpeg = instance;
  return ffmpeg;
}

async function probeMountedFile(ff: FFmpeg, file: File): Promise<string[]> {
  const directory = '/probe';
  const name = 'input.mkv';
  await ff.createDir(directory);
  let mounted = false;
  const logs: string[] = [];
  const logHandler = ({ message }: { message: string }) => logs.push(message);
  ff.on('log', logHandler);
  try {
    // WORKERFS serves seekable Blob slices. Matroska can follow SeekHead
    // offsets to find chapters and other metadata outside the header.
    mounted = await ff.mount(FFFSType.WORKERFS, { blobs: [{ name, data: file }] }, directory);
    if (!mounted) throw new PlaybackError('worker_asset', 'worker', 'mkv');
    // With no output specified, FFmpeg lists the input and returns nonzero.
    await ff.exec(['-hide_banner', '-i', `${directory}/${name}`]);
  } finally {
    ff.off('log', logHandler);
    if (mounted) await ff.unmount(directory);
    await ff.deleteDir(directory);
  }
  return logs;
}

// ─── Serial Queue ─────────────────────────────────────────────────────────────
// Serialize all operations against the shared FFmpeg instance so that
// concurrent messages don't interleave FS paths, event handlers, or ff.exec().

let processingChain: Promise<void> = Promise.resolve();

// ─── Message Handler ─────────────────────────────────────────────────────────

async function handleMessage(event: MessageEvent<WorkerInbound>): Promise<void> {
  const { id, type, payload } = event.data;

  try {
    const ff = await getWorkerFFmpeg().catch(() => {
      throw new PlaybackError('worker_asset', 'worker', 'mkv');
    });

    if (type === 'PROBE') {
      const logs = await probeMountedFile(ff, payload.file).catch(error => {
        // A read exception can leave an open descriptor retaining the mounted File.
        ffmpeg = null;
        ff.terminate();
        throw error;
      });
      if (!logs.some(line => streamHeader.test(line))) {
        throw new PlaybackError('corrupt', 'decode', 'mkv');
      }
      self.postMessage({ id, type: 'PROBE_DONE', logs: logs.join('\n') } satisfies WorkerOutbound);

    } else if (type === 'EXTRACT_SUBTITLE') {
      const outputName = `subtitle_${payload.trackIndex}_${Date.now()}.srt`;
      try {
        await ff.writeFile(payload.fileName, await fetchFile(payload.file));
        await ff.exec([
          '-i', payload.fileName,
          '-map', `0:s:${payload.trackIndex}`,
          outputName,
        ]);
        const data = await ff.readFile(outputName) as Uint8Array;
        const srtText = new TextDecoder().decode(data);
        self.postMessage({ id, type: 'EXTRACT_SUBTITLE_DONE', srtText } satisfies WorkerOutbound);
      } finally {
        try { await ff.deleteFile(outputName); } catch { /* ignore */ }
        try { await ff.deleteFile(payload.fileName); } catch { /* ignore */ }
      }

    } else if (type === 'REMUX') {
      const progressHandler = ({ progress }: { progress: number }) => {
        self.postMessage({
          id,
          type: 'PROGRESS',
          progress: Math.max(0, Math.min(0.99, progress)),
        } satisfies WorkerOutbound);
      };
      ff.on('progress', progressHandler);

      let outputName: string | null = null;
      const logs: string[] = [];
      const logHandler = ({ message }: { message: string }) => logs.push(message);
      ff.on('log', logHandler);

      try {
        await ff.writeFile(payload.fileName, await fetchFile(payload.file));

        try {
          // Header-only probe to discover streams before remuxing
          await ff.exec(['-i', payload.fileName]);
        } catch { /* non-zero exit expected with no output */ }

        const { audioTrackIndex, requireAudio } = payload;
        if (!logs.some(line => streamHeader.test(line))) {
          throw new PlaybackError('corrupt', 'decode', 'mkv');
        }
        const audioTrackCount = logs.filter(line => streamHeader.exec(line)?.[2].toLowerCase() === 'audio').length;
        const videoOnly = audioTrackCount === 0 && audioTrackIndex === 0 && !requireAudio;
        if (!videoOnly && (!Number.isInteger(audioTrackIndex) || audioTrackIndex < 0 || audioTrackIndex >= audioTrackCount)) {
          self.postMessage({
            id,
            type: 'ERROR',
            code: 'INVALID_AUDIO_TRACK',
            error: `No MKV audio track at index ${audioTrackIndex}`,
          } satisfies WorkerOutbound);
          return;
        }

        const audioArgs = videoOnly ? [] : ['-map', `0:a:${audioTrackIndex}`, '-c:a', 'aac'];
        outputName = `output_${Date.now()}.mp4`;
        const exitCode = await ff.exec([
          '-i', payload.fileName,
          '-map', '0:v:0',
          ...audioArgs,
          '-c:v', 'copy',
          '-movflags', 'frag_keyframe+empty_moov',
          outputName,
        ]);
        if (exitCode !== 0) {
          const missingAudioDecoder = !videoOnly && logs.some(line =>
            /decoder .* not found|no decoder .* stream #0:/i.test(line));
          throw new PlaybackError(missingAudioDecoder ? 'audio_codec' : 'decode', 'decode', 'mkv');
        }

        const data = await ff.readFile(outputName) as Uint8Array;

        // Transfer the buffer (zero-copy) back to main thread
        self.postMessage(
          { id, type: 'REMUX_DONE', data, logs: logs.join('\n') } satisfies WorkerOutbound,
          [data.buffer],
        );

      } finally {
        ff.off('progress', progressHandler);
        ff.off('log', logHandler);
        if (outputName) { try { await ff.deleteFile(outputName); } catch { /* ignore */ } }
        try { await ff.deleteFile(payload.fileName); } catch { /* ignore */ }
      }
    }

  } catch (error) {
    self.postMessage({
      id,
      type: 'ERROR',
      code: error instanceof PlaybackError ? error.detail.code : 'unknown',
      error: error instanceof PlaybackError ? error.message : 'Media processing failed.',
    } satisfies WorkerOutbound);
  }
}

self.onmessage = (event: MessageEvent<WorkerInbound>) => {
  processingChain = processingChain
    .then(() => handleMessage(event))
    .catch(() => {}); // errors are reported as ERROR messages inside handleMessage
};
