# Accessibility audit

This audit for [issue #76](https://github.com/punyamsingh/lightbird/issues/76) and [issue #95](https://github.com/punyamsingh/lightbird/issues/95) covers the docs landing page, both playground integrations, the React player with a video loaded, and the Web Component controls.

Each axis below has one of three verdicts:

- **Pass** means the code was reviewed and an automated check covers it.
- **Fixed** means the audit found a defect and this repository now has the fix and a test for it.
- **Gap noted** means the behavior is known, documented, and not changed.

## Verdicts

| Axis | Verdict | Detail |
| --- | --- | --- |
| Captions | Pass for WebVTT and SRT in Chromium, Firefox, and WebKit. Styled subtitles inside a file have their text. Gap noted for `ASSRenderer`. | [Captions](#captions) |
| ARIA | Fixed | [ARIA](#aria) |
| Keyboard | Fixed | [Keyboard](#keyboard) |
| Focus | Fixed | [Focus](#focus) |
| Screen reader | Fixed. Pass under NVDA. The VoiceOver checks run in CI and have not yet passed in full. Some announcements are not covered. | [Screen readers](#screen-readers) |
| Web Component | Pass | [Web Component](#web-component) |
| Automated checks | Pass | [Automated checks](#automated-checks) |

## Captions

The React player reads cues from the `TextTrack` API and renders them as text in the page, so WebVTT and SRT captions are real text that assistive technology and browser zoom can reach. The Web Component adds native `<track>` elements and the browser draws the cues, until a viewer changes how they look or when they show. The Web Component then draws them as text in the page too.

CI checks captions in three engines. In Chromium, the Test workflow loads one WebVTT cue into the React player and checks that its text appears. In Firefox and WebKit, a fuller suite runs. Each of its checks loads a file with two cues and a gap between them.

- **React player, WebVTT and SRT.** The first cue shows during its time and the second does not. The second shows during its time. Neither shows in the gap. Choosing Off hides a cue that is due.
- **Web Component.** The browser draws these cues, so the check reads the active cue of the track the browser is showing. It covers a WebVTT track, an SRT track that the component converts, switching between them from the Subtitles menu, and Off.
- **Subtitle settings, both players.** Timing, style, size and position change the cues that show. Large text stays inside the video at every position, in a 320 pixel wide page, and with a phone held either way. When the Web Component takes over the cues, a comparison of the picture shows that those of the browser are gone, and that they are back after a reset.

Viewers set these under Subtitle settings in the Subtitles menu. Each style has text and background, or text and outline, that can be read on any picture. Two sliders place the subtitles, and Reset position undoes it, so dragging them on the video is never required.

Three gaps remain:

- **Picture subtitles cannot be read out.** Blu-ray, DVD and television store subtitles as pictures without text. The canvas is then an image named "Subtitle shown as a picture", so a screen reader learns only that there is one. Their size and colours cannot change either. Offer a text track alongside.
- **`ASSRenderer` is visual only.** It draws ASS/SSA text onto a canvas without a text alternative. Offer a WebVTT or SRT track, or a transcript, alongside it. Neither the React player nor the Web Component uses it. They draw the styled subtitles inside a file from the same cues that the browser times as text, and the canvas is an image named with the text that it shows.
- **Safari itself is not run.** The WebKit check uses the WebKit build that Playwright ships, on macOS. It is the same engine as Safari and not the same application.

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
| Subtitle settings | Page in the Subtitles dialog: number field, buttons, labeled radio group, sliders with value text | The same page. Styles are items with `aria-pressed`. |
| Audio tracks | Button with `aria-expanded`, opening a labeled radio group | Button with `aria-expanded`, opening items with `aria-pressed` |
| Playback speed | Button with `aria-expanded`, opening a labeled radio group | Items with `aria-pressed` in Settings |
| Playlist | Button with `aria-expanded`, opening a labeled dialog | Button with `aria-expanded`, opening items with `aria-pressed` |
| Close video | Button named Close video, shown while a video is current | Not offered |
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
- The React player's Seek slider reported a length for a video that has none, such as a live stream or a recording made in the browser. It now reports the position alone, for example `01:05`, and the time display shows `--:--` for the duration.
- The loading overlay and the playback error were silent. The loading message is now a status region, the processing bar is a `progressbar`, and the error is an alert.
- The video element had no name. It now takes the name of the playing item.
- In Web Component menus, the check mark on the selected item was part of its accessible name, so the item was read as "check mark Off". The mark now has empty alt text.

The Playback speed and Subtitles buttons keep fixed names. Their current value is announced inside the dialog each one opens.

## Keyboard

Every control is a Tab stop in reading order: Seek, Previous video, Play, Next video, Mute, Volume, Subtitles, Playback speed, Settings, Fullscreen. CI checks this order in the React player with a video loaded. The top bar of the video comes before them: Close video, then the Playlist button of a narrow player. Popovers and dialogs trap focus and return it to their trigger when dismissed.

The shortcuts in `keyboard-shortcuts.ts` work while focus is in the player or on nothing in particular. They step aside completely in a text field and in an open dialog. While a link, button, scrollable region or other control elsewhere on the page has focus, the keys that control uses itself stay with it: Space, Enter, the four arrow keys, Home, End, Page Up and Page Down. The other shortcuts, such as `F`, `M` and `?`, keep working. Defects fixed in the audit:

- **Space on a focused button did the wrong thing.** A keyboard user who tabbed to Mute and pressed Space toggled playback. Space and Enter now belong to the control that has keyboard focus. After a mouse click on a control, Space still plays and pauses.
- **Arrow keys on a focused slider acted twice.** An arrow key on the volume slider changed the volume by two steps, and the left and right arrows also moved the video. The shortcut handler now skips a key that the focused control has already handled.
- **The player took keys from the rest of the page.** With focus on a code sample next to the player, an arrow key moved the video instead of scrolling the sample. After a mouse click on a button elsewhere on the page, Space played the video instead of pressing the button. The React player now passes a ref to its root element to `useKeyboardShortcuts` as `scope`. A focused control outside the player then keeps Space, Enter, the arrow keys, Home, End, Page Up and Page Down. Letters, symbols and Ctrl+S still run their shortcuts, so a link that kept focus after a click does not switch off `F`, `M` or `?`. Any focused element outside the player counts as such a control, including a scroll region that the browser made focusable and a control inside a shadow root. Four things do not count:
  - a focusable wrapper around the player, such as a tab panel, which takes focus when the video is clicked
  - a focus target with a negative `tabindex` and no role, such as the destination of a skip link
  - an element marked `data-lightbird-shortcut-scope`, which the player's notifications carry because they render outside its root
  - a control that a fullscreen element covers
- **Command and Windows key combinations ran shortcuts.** Command+F entered fullscreen instead of opening Find, and Command+R set an A-B loop point instead of reloading. A key pressed with Command or the Windows key is no longer a shortcut.
- **Shortcuts ran while typing in a text field inside a shadow root.** The document reports only the host element as focused. The focused element is now looked up through open shadow roots, so typing there stays typing, and a button there keeps Space and Enter.
- **Space and the arrow keys did nothing on a page with an empty player.** The player took them although it had no video to act on, so the page did not scroll. With no video open, only the shortcuts that still have something to do are handled: the shortcut list and fullscreen. A shortcut whose handler reports that it did nothing, or that has no handler, leaves its key to the browser.
- **A rebound shortcut lost its modifiers.** Only the key was stored, so Screenshot rebound from Ctrl+S to plain `X` came back as Ctrl+X. The stored binding now holds the key and its Ctrl, Shift and Alt modifiers. Bindings stored by earlier releases still load.
- **`?` did not open the shortcut list on most keyboards.** The key is typed with Shift, and the match required Shift to be up. Shift is now ignored for a symbol or digit unless the binding asks for it. Letters, Space and named keys still compare Shift exactly, so Shift with the right arrow stays a 30 second seek.
- **The seek slider moved a twentieth of a second per key press.** It now moves 5 seconds per arrow key, 30 seconds with Shift, and 60 seconds with Page Up and Page Down. Home and End go to the start and the end.

The Web Component registers no document-level shortcuts. Its custom seek slider uses the same keyboard steps as the React player, so a single arrow press changes the reported position on short clips. Its other buttons and range inputs use native keyboard behavior.

## Focus

Every interactive element shows a focus ring. Each `outline: none` in the code has a replacement ring. The audit found one that did not: subtitle search results showed only a faint background tint when focused, and now show a ring.

Focus stays on a control when its state changes. Unit tests cover play to pause in both players, and CI checks it in Chromium. Web Component menus keep focus on the same item when their contents are rebuilt.

Three React player controls remove themselves when used, so each one passes focus on. Unit tests cover all three:

- **Close video** disappears with the video. Focus moves to Open video, the first action of the empty state.
- **Cancel** on the loading screen disappears with the file it cancels. Focus moves to Open video and the status region says "Video closed", as with Close video. When the video loads or fails instead, focus moves to the play button, or to the first button of the error: Retry where trying again can help, otherwise Skip to Next. In the Web Component, Cancel gives its focus to Retry playback.
- **Collapse Playlist**, with `hideEmptyPlaylist` set and the playlist still empty, hides the whole sidebar. Focus returns to Open URL, the button that opened it. The hidden sidebar is `inert` and `aria-hidden`, so it holds no Tab stop and is not read.

Open URL moves focus to the URL field of the playlist it opens, each time it is pressed, also when the sidebar is already open. The sidebar also opens on its own: when playback pauses, when Close video ends playback, and when the first item is added under `hideEmptyPlaylist`. It does not take focus then. Unit tests cover all three, and a narrow player that grows wide after its playlist sheet was dismissed.

Open video activated from the keyboard moves focus to Play once the video replaces the empty state, because the button it was on is gone. After a mouse click focus is not moved.

Closing the playlist sheet of a narrow player returns focus to the button that opened it. If that button was removed or is inert by then, focus moves to the playlist button of the top bar, or to Open video when no video is open.

- **Defect fixed: the URL field kept taking focus.** Once Open URL had been used, the field took focus every time the sidebar opened again, for example on pause. The playback shortcuts then stopped working, because focus sat in a text field.

## Close video and dropped files

While a video is current, a bar at the top of the video shows its name and the Close video button. The name is ordinary text, and the video element keeps it as its accessible name. Close video is a 44 pixel button whose icon is hidden from assistive technology.

- **The bar fades with the control bar.** Like the controls, a faded Close video button can still take keyboard focus, and the bar shows itself for as long as focus is inside it. The pointer hides at the same time and returns when it moves. Keyboard focus is not affected.
- **Closing is announced.** The status region says "Video closed". The playlist is kept, so the video can be started again from it.
- **Stopping a torrent is announced.** Closing a video that is streamed from a magnet link stops the torrent and removes its files from the playlist. The status region says "Video closed. Torrent stopped." Removing the last file of a torrent while another video is open says "Torrent stopped".
- **Closing leaves picture-in-picture.** The floating window would otherwise stay open on an empty video, with the player's own control for it out of reach.
- **Removing the current video closes it.** Remove from playlist on the video that is open returns to the empty state and says "Video closed" as well. Focus is not moved, because the playlist is still in use. In a narrow player the playlist is a modal dialog and the status region is outside it, so the message is not read there.
- **Waits are announced when they show.** The status region says what the player waits for, such as "Loading video..." or "Buffering...", once the wait has outlasted its delay of half a second. It says "Video ready" when a video that showed "Loading video..." or "Processing video..." is there. A shorter wait is neither shown nor announced.
- **Dropping files is announced.** Files dropped on the player are added the same way as files from Open video, and the status region says how many videos were added, for example "Added 2 videos". A drop that cannot be used is explained in a notification. Files chosen in the file picker are not announced. An accepted drop releases focus held by a link or button outside the player, so Space and the arrow keys act on the dropped video.
- **Subtitle settings take the focus.** Opening them in the Subtitles menu moves focus to Back, and Back returns it to the button that opened them. A status region reads a new timing, such as "0.5 seconds later", and each reset. CI checks the focus in both players.
- **Dragging is never required.** Subtitles can be placed with sliders. Open video adds the same files, and Add in the Subtitles menu adds subtitle files. The "Drop to play" overlay is decoration: it is hidden from assistive technology and takes no pointer events.

Unit tests cover the names, the hidden icons, the focus moves, and the announcements. The axe scan of `/` with a video loaded takes in the bar, because it is on the page then.

## Screen readers

Keyboard shortcuts change playback without moving focus, so before the audit a screen reader said nothing after one. The React player now has a polite status region that reports each shortcut: Playing, Paused, Muted, Unmuted, the new volume, the new position after a seek, the chapter, loop state, A-B loop points, and fullscreen. Playing and fullscreen are announced once the browser confirms them, so a refused request is not reported as a success. Sliders announce their own changes and do not use the region. The Play button does use it, because VoiceOver does not read the new name of a button that keeps focus.

Quality, subtitle, audio track, and speed changes are made in labeled radio groups, which announce the selection themselves.

### What the screen readers say

CI runs both players under NVDA in Firefox on Windows, and under VoiceOver in WebKit and in Chrome on macOS. Each check moves focus or presses a key in the page, then reads back what the screen reader said. All of these pass under NVDA:

- **Controls.** Each React player control is read with its name and role, for example "Play, button" and "Subtitles, button, collapsed, opens dialog". No icon is read.
- **Sliders.** Seek is read as "00:00 of 00:08" and Volume as a percentage.
- **Play button.** Pressing it says "Playing", and pressing it again says "Paused". NVDA also reads the button's new name.
- **Shortcuts.** With no control focused, each of these is said once: Muted, Unmuted, Volume 95%, Forward to 0:05, Back to 0:00, Loop on, Loop off, A-B loop start set at 0:00, Playing, Paused.
- **Radio groups.** Opening Playback speed reads the group and the current choice, such as "1x, radio button, checked, 4 of 8". An arrow key reads the new choice. A subtitle track is read as a radio button with its position.
- **Errors.** A file that cannot play is announced with its message.
- **Web Component.** The shadow-root controls are read with name and role. A `role` and `aria-label` on the host are read on entry, as "Demo player, region, Play, button". A selected menu item is read as "Normal, toggle button, pressed", with no check mark.

**VoiceOver.** The same checks run under VoiceOver, and the full set has not yet passed there. In the runs so far VoiceOver read the control names and roles, the slider values, each shortcut announcement, the speed and subtitle radio buttons, and the playback error. Two things have not yet been heard under VoiceOver: "Playing" and "Paused" from the Play button after its fix, and the Web Component controls. Under VoiceOver a control's name is accepted from the item under its cursor as well as from speech, because a usage hint can replace the spoken phrase. The `Screen readers and captions` workflow shows the current result.

The checks found two defects, both fixed: the Play button was silent under VoiceOver, and the Web Component read the check mark on a selected menu item.

### Known behavior, not changed

- **The seek position is read every second while Seek has focus during playback.** NVDA reads each new value of a focused slider.
- **A playback error is read twice by NVDA.** The error overlay is an alert, and a notification repeats its message.
- **An uploaded subtitle file is listed as "UNKNOWN (captions.vtt)"**, and that is what is read. The file carries no language.
- **Letter shortcuts in NVDA browse mode.** NVDA uses single letters for its own navigation there. The shortcuts work in focus mode, and every shortcut that has a control can be reached with Tab. The checks send shortcut keys to the page directly.

### Not covered

- **Chapter and fullscreen announcements, and the loading message.** The sample video has no chapters, and the checks do not enter fullscreen.
- **Quality and audio-track radio groups.** They need a stream with several qualities or audio tracks. They use the same radio group component as Playback speed and Subtitles.
- **Close video and dropped files.** The screen reader checks do not press Close video or drop a file, so "Video closed" and "Added 2 videos" have not been heard under NVDA or VoiceOver.
- **Contrast of the title over the picture.** The title sits on a dark gradient that is sized to keep it readable over a white frame. axe cannot measure text over video, and the figure has not been measured in a browser.
- **The Web Component's Play button under VoiceOver.** The component's status region reports only loading and buffering, so it likely says nothing when pressed, as the React player did before the fix.
- **Safari.** WebKit stands in for it, as with captions.
- **A person's judgment.** The checks confirm what is said. They do not judge whether it is easy to follow.

## Web Component

The controls sit in an open shadow root and the accessibility tree includes them. CI finds each one by role and name from outside the shadow root. A `role` and `aria-label` set on the host element apply as expected, for example `role="region" aria-label="Product demo"`.

## Automated checks

The Test workflow runs `pnpm test:accessibility` against the production build. It runs axe-core with the WCAG 2.0 and 2.1 level A and AA rules on:

- `/docs`, at desktop width and at 390 CSS pixels with the API reference expanded
- `/playground` with the React player, the Web Component, and the Web Component Settings dialog
- `/` with a video loaded in the React player, alone and with the Settings and Subtitles dialogs and the subtitle settings open

The same script checks the Tab order, Space and arrow keys on focused controls, seek slider steps, focus through play and pause, shortcut announcements, the Loop toggle, and WebVTT cue text.

To run it locally, build and start the web app on port 9002 and install Chromium with `pnpm exec playwright install chromium`. Then run `pnpm test:accessibility`.

### Screen readers and captions workflow

A second workflow, `Screen readers and captions`, runs the checks in `tests/accessibility`. That folder is its own project outside the pnpm workspace, so the main install and the Test workflow do not include it.

| Job | Runner | Checks |
| --- | --- | --- |
| NVDA and captions in Firefox | Windows | Both players under NVDA in Firefox, and the caption checks |
| VoiceOver in WebKit, VoiceOver in Chrome | macOS | Both players under VoiceOver, one job for each browser |
| Captions in WebKit, HLS subtitles in Safari | macOS | Caption checks in WebKit, then HLS subtitles in Safari |

The workflow starts for pull requests that change the player sources, the subtitle code, or the checks. It can also be started by hand from the Actions tab. [Guidepup](https://www.guidepup.dev) starts each screen reader and reads back its speech.

To run the caption checks locally, build the web app first. Then:

```bash
cd tests/accessibility
pnpm install --ignore-workspace
pnpm exec playwright install chromium firefox webkit
pnpm test:captions
```

The screen reader checks need `npx @guidepup/setup setup`, which changes system settings, and they take over the keyboard and the speech of the machine while they run. Run them in CI unless you are changing them.

## Earlier fixes

| Area | Fix |
| --- | --- |
| Text contrast | The white label on the old docs demo link measured 4.09:1. The link now uses the darker primary theme color. |
| Mobile reflow | The decorative hero glow stays within the content width. Code samples and wide tables have keyboard-focusable scroll areas. |
| Dialogs | Player popovers have accessible names. Web Component dialogs take focus on open, wrap Tab and Shift+Tab, and close with Escape. |
| Text contrast in the packaged theme | `@lightbird/player-react/styles.css` set white text on the accent blue for hovered buttons and the focused option of a select, at 3.38:1. The text is now a dark grey, at 5.43:1. A unit test computes the ratio from the stylesheet. The site sets its own colours and already used dark text there. |
| Text contrast on `/` | The home page introduction and the active rows in the player's Settings menu used the primary blue as text on a dark background, at 3.21:1 and 3.67:1. They now use the lighter accent blue, at 4.75:1 and 5.43:1. |
