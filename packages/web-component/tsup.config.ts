import { defineConfig, type Options } from 'tsup'
import { licenses, standalone } from './embed-plugin'

const EMBED = 'dist/embed'

/** Files for a page without a bundler. They contain everything they need. */
const embed = (loader: 'load-core-module' | 'load-core-script', options: Options): Options => ({
  platform: 'browser',
  minify: true,
  // The package script cleans the folder once, before these run side by side.
  clean: false,
  outDir: EMBED,
  noExternal: [/./],
  esbuildPlugins: [standalone(loader), licenses(`${EMBED}/THIRD_PARTY_LICENSES.txt`)],
  ...options,
})

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    format: ['esm', 'cjs'],
    // The CI jobs that only run the package leave the types out.
    dts: !process.env.SKIP_BUILD_TYPES,
    // The caption settings are a file of their own, which loads with the first subtitle.
    splitting: true,
    treeshake: true,
    clean: false,
    outDir: 'dist',
    // Core stays a separate, lazily-imported chunk so MP4/WebM playback
    // downloads zero core/FFmpeg bytes.
    external: ['@lightbird/core'],
  },
  // <script type="module">
  embed('load-core-module', {
    entry: { 'lightbird-player': 'src/index.ts' },
    format: ['esm'],
    splitting: false,
  }),
  // <script>
  embed('load-core-script', {
    entry: { 'lightbird-player': 'src/index.ts' },
    format: ['iife'],
    globalName: 'LightBird',
  }),
  // Both load these by their names when a source needs them.
  embed('load-core-module', {
    entry: { core: 'embed/core.ts', warnings: 'embed/warnings.ts' },
    format: ['esm'],
    splitting: true,
  }),
  embed('load-core-module', {
    entry: { captions: 'src/captions.ts' },
    format: ['esm'],
    splitting: false,
  }),
  embed('load-core-module', {
    entry: {
      'engine-worker': '../lightbird/src/workers/engine-worker.ts',
      'ffmpeg-worker': '../lightbird/src/workers/ffmpeg-worker.ts',
      'ffmpeg-class-worker': '../lightbird/node_modules/@ffmpeg/ffmpeg/dist/esm/worker.js',
    },
    format: ['esm'],
    splitting: false,
  }),
])
