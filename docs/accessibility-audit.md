# Accessibility audit

This audit for [issue #76](https://github.com/punyamsingh/lightbird/issues/76) covers the docs landing page, both playground integrations, the React player with a video loaded, and the Web Component controls.

Each axis below has one of three verdicts:

- **Pass** means the code was reviewed and an automated check covers it.
- **Fixed** means the audit found a defect and this repository now has the fix and a test for it.
- **Gap noted** means the behavior is known, documented, and not changed.

## Verdicts

| Axis | Verdict | Detail |
| --- | --- | --- |
| Captions | Pass for WebVTT and SRT in Chromium. Gap noted for ASS/SSA and for Firefox and Safari. | [Captions](#captions) |
| ARIA | Fixed | [ARIA](#aria) |
| Keyboard | Fixed | [Keyboard](#keyboard) |
| Focus | Fixed | [Focus](#focus) |
| Screen reader | Fixed in code. Manual VoiceOver and NVDA pass not done. | [Screen readers](#screen-readers) |
| Web Component | Pass | [Web Component](#web-component) |
| Automated checks | Pass | [Automated checks](#automated-checks) |

## Captions

The React player reads cues from the `TextTrack` API and renders them as text in the page, so WebVTT and SRT captions are real text that assistive technology and browser zoom can reach. The Web Component adds native `<track>` elements and the browser draws the cues. CI loads a WebVTT file into the React player in Chromium and checks that the cue text appears at the right time.

Two gaps remain:

- **ASS/SSA is visual only.** `ASSRenderer` in `@lightbird/core` draws styled text onto a canvas, which has no text alternative. Offer a WebVTT or SRT track, or a transcript, alongside styled ASS/SSA captions. Neither the React player nor the Web Component uses the canvas renderer.
- **Firefox and Safari are not verified.** Cue rendering relies on standard `TextTrack` and `<track>` behavior, but nobody has checked timing and track selection in those two browsers.

## ARIA

Every control has an accessible name, and every icon is hidden from assistive technology. A unit test fails if a control icon loses `aria-hidden`.

| Control | React player | Web Component |
| --- | --- | --- |
| Play and pause | Button named Play or Pause | Button named Play or Pause |
| Mute | Button named Mute or Unmute | Button named Mute or Unmute |
| Volume | Slider with a percentage as its value text | Range input with a percentage as its value text |
| Seek | Slider with "elapsed of total" as its value text | Range input with "elapsed of total" as its value text |
| Fullscreen | Button named Fullscreen or Exit fullscreen | Button named Fullscreen or Exit fullscreen |
| Picture-in-picture | Button named Enter or Exit picture-in-picture | Button with `aria-pressed` |
| Quality | Button with `aria-expanded`, opening a labeled radio group | Not offered |
| Subtitles | Button with `aria-expanded`, opening a labeled radio group | Button with `aria-expanded`, opening items with `aria-pressed` |
| Audio tracks | Button with `aria-expanded`, opening a labeled radio group | Button with `aria-expanded`, opening items with `aria-pressed` |
| Playback speed | Button with `aria-expanded`, opening a labeled radio group | Items with `aria-pressed` in Settings |
| Playlist | Button with `aria-expanded`, opening a labeled dialog | Button with `aria-expanded`, opening items with `aria-pressed` |
| Loop | Button with `aria-pressed` in Settings | Not offered |
| A-B loop | Button in Settings whose name is the next step | Not offered |
| Frame export | Screenshot button in Settings | Not offered |
| Settings | Button with `aria-expanded`, opening a labeled dialog | Button with `aria-expanded`, opening a labeled dialog |
| Chapters | Button with `aria-expanded`. The playing chapter has `aria-current`. | Not offered |

Defects fixed in the audit:

- Loop and the A-B loop had keyboard shortcuts and no control. Both are now buttons in Settings.
- The volume slider and the brightness, contrast, saturation, hue, and zoom sliders reported raw numbers such as `0.55`. They now report `55%` or `90 degrees`.
- The Web Component showed picture-in-picture state by color alone. The button now sets `aria-pressed`. It also never detected the state, because `document.pictureInPictureElement` reports the host element for a video inside a shadow root. It now follows the video's own enter and leave events.
- The Previous and Next tooltips showed each other's shortcut key.
- The loading overlay and the playback error were silent. The loading message is now a status region, the processing bar is a `progressbar`, and the error is an alert.
- The video element had no name. It now takes the name of the playing item.

The Playback speed and Subtitles buttons keep fixed names. Their current value is announced inside the dialog each one opens.

## Keyboard

Every control is a Tab stop in reading order: Seek, Previous video, Play, Next video, Mute, Volume, Subtitles, Playback speed, Settings, Fullscreen. CI checks this order in the React player with a video loaded. Popovers and dialogs trap focus and return it to their trigger when dismissed.

The shortcuts in `keyboard-shortcuts.ts` work wherever focus is, except in a text field or an open dialog. Defects fixed in the audit:

- **Space on a focused button did the wrong thing.** A keyboard user who tabbed to Mute and pressed Space toggled playback. Space and Enter now belong to the control that has keyboard focus. After a mouse click on a control, Space still plays and pauses.
- **Arrow keys on a focused slider acted twice.** An arrow key on the volume slider changed the volume by two steps, and the left and right arrows also moved the video. The shortcut handler now skips a key that the focused control has already handled.
- **The seek slider moved a twentieth of a second per key press.** It now moves 5 seconds per arrow key, 30 seconds with Shift, and 60 seconds with Page Up and Page Down. Home and End go to the start and the end.

The Web Component registers no document-level shortcuts. Every control in it is a native button or range input, so the browser's own keys apply.

## Focus

Every interactive element shows a focus ring. Each `outline: none` in the code has a replacement ring. The audit found one that did not: subtitle search results showed only a faint background tint when focused, and now show a ring.

Focus stays on a control when its state changes. Unit tests cover play to pause in both players, and CI checks it in Chromium. Web Component menus keep focus on the same item when their contents are rebuilt.

## Screen readers

Keyboard shortcuts change playback without moving focus, so before the audit a screen reader said nothing after one. The React player now has a polite status region that reports each shortcut: Playing, Paused, Muted, Unmuted, the new volume, the new position after a seek, the chapter, loop state, A-B loop points, and fullscreen. Playing and fullscreen are announced once the browser confirms them, so a refused request is not reported as a success. Buttons and sliders announce their own changes and do not use the region.

Quality, subtitle, audio track, and speed changes are made in labeled radio groups, which announce the selection themselves.

**Not done:** nobody has run the manual pass with VoiceOver in Safari and Chrome and NVDA in Firefox. The automated checks confirm roles, names, states, and the text of the status region as the browser exposes them. They do not confirm what each screen reader says or when.

## Web Component

The controls sit in an open shadow root and the accessibility tree includes them. CI finds each one by role and name from outside the shadow root. A `role` and `aria-label` set on the host element apply as expected, for example `role="region" aria-label="Product demo"`.

## Automated checks

The Test workflow runs `pnpm test:accessibility` against the production build. It runs axe-core with the WCAG 2.0 and 2.1 level A and AA rules on:

- `/docs`, at desktop width and at 390 CSS pixels with the API reference expanded
- `/playground` with the React player, the Web Component, and the Web Component Settings dialog
- `/` with a video loaded in the React player, alone and with the Settings and Subtitles dialogs open

The same script checks the Tab order, Space and arrow keys on focused controls, seek slider steps, focus through play and pause, shortcut announcements, the Loop toggle, and WebVTT cue text.

To run it locally, build and start the web app on port 9002 and install Chromium with `pnpm exec playwright install chromium`. Then run `pnpm test:accessibility`.

## Earlier fixes

| Area | Fix |
| --- | --- |
| Text contrast | The white label on the old docs demo link measured 4.09:1. The link now uses the darker primary theme color. |
| Mobile reflow | The decorative hero glow stays within the content width. Code samples and wide tables have keyboard-focusable scroll areas. |
| Dialogs | Player popovers have accessible names. Web Component dialogs take focus on open, wrap Tab and Shift+Tab, and close with Escape. |
| Text contrast on `/` | The home page introduction and the active rows in the player's Settings menu used the primary blue as text on a dark background, at 3.21:1 and 3.67:1. They now use the lighter accent blue, at 4.75:1 and 5.43:1. |
