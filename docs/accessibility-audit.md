# Accessibility audit

This first pass for [issue #76](https://github.com/punyamsingh/lightbird/issues/76) covers the docs landing page and both playground integrations.

The Test workflow runs `pnpm test:accessibility` against the same production build as the responsive and SEO checks. To run it locally, start the built web app on port 9002 and install Chromium with `pnpm exec playwright install chromium`. The script checks WCAG 2.0 and 2.1 level A and AA axe-core rules and reports the affected elements for each violation.

| Area | Verdict | Findings and remaining validation |
| --- | --- | --- |
| Text contrast | Fixed on the docs landing page | The white label on the old demo link background measured 4.09:1. The link now uses the darker primary theme color. |
| Captions | Gap noted | The Web Component creates native `<track>` elements for external subtitles. The core renderer draws styled ASS/SSA text onto canvas. Provide a matching WebVTT track or transcript alongside the canvas presentation. Verify WebVTT cue timing, rendering, and track selection in Chrome, Firefox, and Safari. |
| Control roles and states | Fixed in the playground | The integration selector is a named group of buttons that expose the current selection through `aria-pressed`. Audit player controls that appear only with particular media or configuration, including captions, quality, audio tracks, playlist, A–B loop, frame export, and settings. |
| Keyboard | Fixed in the playground | The Web Component demo file picker is reachable with Tab. Both generated snippet regions can receive focus for keyboard scrolling. Verify shortcut behavior, tab order, and menu operation with loaded media in each player. |
| Focus | Fixed in the playground | The file-picker label displays a focus ring when the input has keyboard focus. Verify focus remains visible through player state changes and returns to the trigger when each popover closes. |
| Screen readers | Manual pass pending | Use VoiceOver with Safari and Chrome and NVDA with Firefox to check the play and pause labels, current time, quality announcements, and decorative icons. |
| Web Component shadow DOM | Automated check in place | The scan waits for the shadow-root Play button before running axe. Verify that assistive technology announces the host with a consumer-supplied role and label and can reach the shadow controls. |
| Automated coverage | Check in place | Chromium scans `/docs` and `/playground` with the React and Web Component previews. The script also checks that Shift+Tab from the first sample reaches the file picker. |
