export type Integration = {
  id: "react" | "web-component" | "core";
  /** The name of its tab. */
  label: string;
  /** The npm package that provides it, and what that package is. */
  packageName: string;
  summary: string;
  install: string;
  /** The language of the sample, shown above it. */
  language: string;
  code: string;
};

/** The three ways to build with LightBird, each with the least code that shows a player. */
export const integrations: readonly Integration[] = [
  {
    id: "react",
    label: "React",
    packageName: "@lightbird/player-react",
    summary: "React player",
    install: "npm install @lightbird/core @lightbird/player-react",
    language: "TSX",
    code: `import { FeatureFlagsProvider, LightBirdPlayer } from '@lightbird/player-react';
import '@lightbird/player-react/styles.css';

export default function VideoPage() {
  return (
    <FeatureFlagsProvider>
      <div style={{ height: '80dvh', minHeight: 320 }}>
        <LightBirdPlayer />
      </div>
    </FeatureFlagsProvider>
  );
}`,
  },
  {
    id: "web-component",
    label: "Web Component",
    packageName: "@lightbird/player",
    summary: "Web Component",
    install: "npm install @lightbird/player",
    language: "HTML",
    code: `<script type="module">
  // A bundler that processes HTML, such as Vite, resolves this import. On a plain page, add an import map first.
  import '@lightbird/player';
</script>

<lightbird-player
  src="/videos/example.mp4"
  controls
></lightbird-player>`,
  },
  {
    id: "core",
    label: "Core engine",
    packageName: "@lightbird/core",
    summary: "Engine and hooks",
    install: "npm install @lightbird/core",
    language: "TypeScript",
    code: `import { createVideoPlayer } from '@lightbird/core';

const player = createVideoPlayer(file);
await player.initialize(videoElement);

console.log('Audio tracks:', player.getAudioTracks());`,
  },
];
