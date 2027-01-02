import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** The part of esbuild's plugin API in use here. tsup does not pass its types on. */
interface Build {
  onResolve(options: { filter: RegExp }, callback: () => { path: string }): void
  onLoad(options: { filter: RegExp }, callback: (args: { path: string }) => { contents: string; loader: 'ts' | 'js'; resolveDir: string }): void
  onEnd(callback: (result: { metafile?: { inputs: Record<string, unknown> } }) => void): void
}

const CORE = resolve('../lightbird/src')
/** Files that start a worker, and the name of that worker in the standalone folder. */
const STARTERS = [
  { filter: /[\\/]workers[\\/]create-engine-worker\.ts$/, worker: 'engine-worker.js' },
  { filter: /[\\/]workers[\\/]create-ffmpeg-worker\.ts$/, worker: 'ffmpeg-worker.js' },
  { filter: /[\\/]@ffmpeg[\\/]ffmpeg[\\/]dist[\\/]esm[\\/]classes\.js$/, worker: 'ffmpeg-class-worker.js' },
]
const NEW_WORKER = /new Worker\(\s*new URL\(\s*["']\.\/[\w-]+\.[jt]s["'],\s*import\.meta\.url\s*\),\s*\{[^}]*\}\s*\)/

/** Builds the element from the source of the core, with workers that start from any origin. */
export const standalone = (loader: 'load-core-module' | 'load-core-script') => ({
  name: 'standalone',
  setup(build: Build) {
    build.onResolve({ filter: /^\.\/load-core$/ }, () => ({ path: resolve(`embed/${loader}.ts`) }))
    build.onResolve({ filter: /^@lightbird\/core\/source$/ }, () => ({ path: join(CORE, 'source.ts') }))
    build.onResolve({ filter: /^@lightbird\/core\/captions$/ }, () => ({ path: join(CORE, 'captions.ts') }))
    for (const { filter, worker } of STARTERS) {
      build.onLoad({ filter }, ({ path }) => {
        const source = readFileSync(path, 'utf8')
        if (!NEW_WORKER.test(source)) throw new Error(`${path} no longer starts its worker in the expected way.`)
        return {
          contents: `import { startWorker } from ${JSON.stringify(resolve('embed/start-worker.ts'))};\n`
            + source.replace(NEW_WORKER, `startWorker(new URL("./${worker}", import.meta.url))`),
          loader: path.endsWith('.ts') ? 'ts' : 'js',
          resolveDir: dirname(path),
        }
      })
    }
  },
})

const bundled = new Map<string, string>()

/** The standalone files contain other packages, whose licenses have to come with them. */
export const licenses = (file: string) => ({
  name: 'licenses',
  setup(build: Build) {
    build.onEnd(({ metafile }) => {
      for (const input of Object.keys(metafile?.inputs ?? {})) {
        const [, folder, name] = /^(.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+))[\\/]/.exec(input) ?? []
        if (!folder || bundled.has(name)) continue
        const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
        const text = readdirSync(folder).find(entry => /^licen[cs]e/i.test(entry))
        bundled.set(name, `${name} ${version} (${license})\n\n${text ? readFileSync(join(folder, text), 'utf8').trim() : 'See the package on npm.'}\n`)
      }
      if (existsSync(dirname(file))) writeFileSync(file, [...bundled.keys()].sort().map(name => bundled.get(name)).join(`\n${'-'.repeat(80)}\n\n`))
    })
  },
})
