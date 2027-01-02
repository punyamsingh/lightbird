import type { NextConfig } from 'next';
import path from 'path';
import { ASSET_BASE } from './scripts/asset-version';

const nextConfig: NextConfig = {
  // The screen reader workflow builds the site once and runs it on other machines, which then
  // need no install of their own.
  ...(process.env.STANDALONE_BUILD
    ? { output: 'standalone' as const, outputFileTracingRoot: path.resolve(__dirname, '../..') }
    : {}),
  // The Test workflow sets these two. Its browser jobs run `next start`, which does not read the
  // file traces: they tell a deployment which files to copy. They take longer than the compiler.
  ...(process.env.SKIP_BUILD_TRACES ? { outputFileTracingExcludes: { '**': ['**/*'] } } : {}),
  // One job checks the types. The others build the same sources.
  typescript: { ignoreBuildErrors: Boolean(process.env.SKIP_BUILD_TYPES) },
  env: { NEXT_PUBLIC_ASSET_BASE: ASSET_BASE },
  transpilePackages: ['@lightbird/core', '@lightbird/player-react', 'lucide-react'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'placehold.co', port: '', pathname: '/**' },
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
        ],
      },
      {
        source: `${ASSET_BASE}/:file*`,
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
  webpack: (config, { isServer, webpack }) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true, layers: true };
    if (!isServer) {
      config.output.globalObject = 'self';
      // WebTorrent (and its Node.js deps) reference `global`; polyfill it for browsers.
      config.plugins.push(
        new webpack.DefinePlugin({ global: 'globalThis' }),
      );
    }

    // Resolve workspace packages to source code so webpack can handle
    // Worker bundling (new URL(..., import.meta.url)) and "use client" directives
    // Subpaths must come before the bare specifier: webpack matches these keys
    // by prefix, so '@lightbird/core' alone would send '@lightbird/core/search'
    // to src/index.ts/search. Every subpath in the package's exports map needs
    // an entry here.
    config.resolve.alias = {
      ...config.resolve.alias,
      '@lightbird/core/captions': path.resolve(__dirname, '../../packages/lightbird/src/captions.ts'),
      '@lightbird/core/diagnostics': path.resolve(__dirname, '../../packages/lightbird/src/diagnostics.ts'),
      '@lightbird/core/react': path.resolve(__dirname, '../../packages/lightbird/src/react/index.ts'),
      '@lightbird/core/fullscreen': path.resolve(__dirname, '../../packages/lightbird/src/fullscreen.ts'),
      '@lightbird/core/load-state': path.resolve(__dirname, '../../packages/lightbird/src/load-state.ts'),
      '@lightbird/core/source': path.resolve(__dirname, '../../packages/lightbird/src/source.ts'),
      '@lightbird/core/search': path.resolve(__dirname, '../../packages/lightbird/src/search.ts'),
      '@lightbird/core': path.resolve(__dirname, '../../packages/lightbird/src/index.ts'),
      '@lightbird/player-react': path.resolve(__dirname, '../../packages/ui/src/index.ts'),
    };

    return config;
  },
};

export default nextConfig;
