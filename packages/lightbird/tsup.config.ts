import { relative } from 'node:path'
import { defineConfig } from 'tsup'
import { stripComments } from './strip-comments'
import { resolveWorkerUrls } from './worker-url'

// The CI jobs that only run the packages leave the types out, which take most of the build.
const dts = !process.env.SKIP_BUILD_TYPES

const plugins = [
  // Every entry ships without its source comments. Editors read the docs from the .d.ts files.
  {
    name: 'strip-comments',
    renderChunk: (code: string) => ({ code: stripComments(code) }),
  },
  {
    name: 'worker-urls',
    renderChunk(this: { format: string }, code: string, chunk: { path: string }) {
      const file = relative('dist', chunk.path).replace(/\\/g, '/')
      return { code: resolveWorkerUrls(code, file, this.format === 'cjs' ? 'cjs' : 'esm') }
    },
  },
]

export default defineConfig([
  // Main entry (framework-agnostic core)
  {
    entry: { index: 'src/index.ts' },
    // Names stay as written. Only syntax and white space are minified, for the
    // size budget in scripts/check-core-bundle.js.
    minifySyntax: true,
    minifyWhitespace: true,
    format: ['esm', 'cjs'],
    dts,
    splitting: true,
    treeshake: true,
    plugins,
    // Output is cleaned once by the package script, before parallel entries.
    clean: false,
    outDir: 'dist',
    external: [
      'react',
      '@ffmpeg/ffmpeg',
      '@ffmpeg/core',
      '@ffmpeg/util',
    ],
  },
  // Online subtitle search subpath. Kept out of the base entry so it stays
  // within the gzipped budget enforced by scripts/check-core-bundle.js.
  {
    entry: { search: 'src/search.ts', source: 'src/source.ts' },
    format: ['esm', 'cjs'],
    dts,
    splitting: true,
    treeshake: true,
    plugins,
    outDir: 'dist',
    external: [
      'react',
      '@ffmpeg/ffmpeg',
      '@ffmpeg/core',
      '@ffmpeg/util',
    ],
  },
  // Playback diagnostics, opt-in, so pages that do not measure playback never load it. The caption
  // settings, the load state and the fullscreen of the players stay out of the base entry for the same
  // budget. The custom element starts with the last two and loads the engines later.
  {
    entry: {
      diagnostics: 'src/diagnostics.ts', captions: 'src/captions.ts', fullscreen: 'src/fullscreen.ts', 'load-state': 'src/load-state.ts',
    },
    format: ['esm', 'cjs'],
    dts,
    splitting: true,
    treeshake: true,
    plugins,
    outDir: 'dist',
  },
  // React subpath (hooks)
  {
    entry: { 'react/index': 'src/react/index.ts' },
    format: ['esm', 'cjs'],
    dts,
    splitting: true,
    treeshake: true,
    plugins,
    outDir: 'dist',
    external: [
      'react',
      '@ffmpeg/ffmpeg',
      '@ffmpeg/core',
      '@ffmpeg/util',
    ],
  },
  // FFmpeg worker. A file of its own: it is the only one that imports @ffmpeg/*
  // statically. create-ffmpeg-worker starts it for the CommonJS entries.
  {
    entry: {
      'workers/ffmpeg-worker': 'src/workers/ffmpeg-worker.ts',
      'workers/create-ffmpeg-worker': 'src/workers/create-ffmpeg-worker.ts',
      // Media engine worker. It loads wasm/dist from the app's own assets when it starts.
      'workers/engine-worker': 'src/workers/engine-worker.ts',
      'workers/create-engine-worker': 'src/workers/create-engine-worker.ts',
    },
    format: ['esm'],
    splitting: false,
    treeshake: true,
    plugins,
    outDir: 'dist',
    external: [
      '@ffmpeg/ffmpeg',
      '@ffmpeg/core',
      '@ffmpeg/util',
    ],
  },
])
