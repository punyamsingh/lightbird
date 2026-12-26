# Accessibility audit

This audit for [issue #76](https://github.com/punyamsingh/lightbird/issues/76) covers the docs landing page, both playground integrations, and custom player controls.

The Test workflow runs `pnpm test:accessibility` against the same production build as the responsive and SEO checks. To run it locally, start the built web app on port 9002 and install Chromium with `pnpm exec playwright install chromium`. The script checks WCAG 2.0 and 2.1 level A and AA axe-core rules and reports the affected elements for each violation.

| Area | Verdict | Findings and remaining validation |
| --- | --- | --- |
| Text contrast | Fixed on the docs landing page | The white label on the old demo link background measured 4.09:1. The link now uses the darker primary theme color. |
| Mobile reflow | Fixed on the docs landing page | The decorative hero glow stays within the content width. Code samples and wide tables have keyboard-focusable scroll areas. CI checks page width and scans the expanded API reference at 390 CSS pixels. |
| Captions | Gap noted | The Web Component creates native `<track>` elements for external subtitles. The core renderer draws styled ASS/SSA text onto canvas. Provide a matching WebVTT track or transcript alongside the canvas presentation. Verify WebVTT cue timing, rendering, and track selection in Chrome, Firefox, and Safari. |
| Control roles and states | Improved in both players | Player popovers have accessible names. The Web Component exposes the active subtitle, audio track, playlist entry, and speed as pressed buttons. Both seek sliders expose elapsed and total time as text. The React subtitle removal button includes the track name and decorative control icons are hidden from assistive technology. Check state announcements with media that enables quality, audio tracks, and captions. |
| Keyboard | Improved in both players | Web Component dialogs move focus inside, wrap Tab and Shift+Tab, and close with Escape. React player popovers trap focus, including on the nested mobile playback-speed path. The demo file picker and code snippets are keyboard reachable. Verify the full tab order and shortcut behavior with loaded media. |
| Focus | Improved in both players | The React seek thumb and Web Component picker items visibly indicate keyboard focus. The Web Component restores focus to the trigger on Escape and when the user selects a track or playlist entry. CI exercises return focus for Web Component Settings and the nested React mobile popovers. Verify focus through playback and media state changes. |
| Screen readers | Manual pass pending | Use VoiceOver with Safari and Chrome and NVDA with Firefox to check the play and pause labels, current time, quality announcements, and decorative icons. |
| Web Component shadow DOM | Automated check in place | Chromium locates the shadow-root controls by role and name, verifies a consumer-supplied host role and label, and exercises the Settings dialog. Verify the same behavior with VoiceOver and NVDA. |
| Automated coverage | Check in place | Chromium scans `/docs` at desktop and mobile widths and `/playground` with React, Web Component, and Web Component Settings visible. The script also checks that Shift+Tab from the first sample reaches the file picker. |
