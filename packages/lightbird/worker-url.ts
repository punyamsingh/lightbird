import { posix } from 'node:path'

/** The function in dist/workers/create-<name>.js that starts each worker. */
const STARTERS: Record<string, string> = {
  'ffmpeg-worker': 'createFFmpegWorker',
  'engine-worker': 'createEngineWorker',
}

const NEW_WORKER = /new Worker\(\s*new URL\(\s*["']\.\/([\w-]+)\.ts["'],\s*import\.meta\.url\s*\),\s*\{[^}]*\}\s*\)/g

/**
 * Points the `new Worker(new URL('./name.ts', import.meta.url))` of a built file at the worker
 * shipped in dist/workers. The source URL is relative to src/workers, and the code around it can
 * end up in any built file.
 *
 * A CommonJS file has no `import.meta`, and bundlers do not look for workers in one. There the
 * worker is started by the ES module next to it, required only when a worker is needed so that
 * the entry still loads in Node versions that cannot require an ES module.
 *
 * @param file Path of the built file, relative to dist, with forward slashes.
 */
export function resolveWorkerUrls(code: string, file: string, format: 'esm' | 'cjs'): string {
  const shipped = (name: string) => {
    const path = posix.relative(posix.dirname(file), `workers/${name}.js`)
    return path.startsWith('.') ? path : `./${path}`
  }
  return code.replace(NEW_WORKER, (_, name: string) =>
    format === 'esm'
      ? `new Worker(new URL("${shipped(name)}", import.meta.url), { type: "module" })`
      : `require("${shipped(`create-${name}`)}").${STARTERS[name]}()`,
  )
}
