import { defineConfig } from 'tsup'
import { stripComments } from './strip-comments'

// Every entry ships without its source comments. Editors read the docs from the .d.ts files.
const plugins = [
  {
    name: 'strip-comments',
    renderChunk: (code: string) => ({ code: stripComments(code) }),
  },
]

export default defineConfig([
  // Main entry (framework-agnostic core)
  {
    entry: { index: 'src/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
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
    entry: { search: 'src/search.ts' },
    format: ['esm', 'cjs'],
    dts: true,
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
  // React subpath (hooks)
  {
    entry: { 'react/index': 'src/react/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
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
])
