import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STAGE_FOCUS_RATIO, stageHasFocus, TOUCH_ONLY } from "../src/components/home/stage-focus";

describe("stageHasFocus", () => {
  it("leaves the page alone while no video is open, however much of the stage shows", () => {
    for (const touchOnly of [false, true]) {
      expect(stageHasFocus("none", 1, touchOnly)).toBe(false);
      expect(stageHasFocus("none", 0, touchOnly)).toBe(false);
    }
  });

  it("gives the page to an open video while the stage fills the screen, playing or paused", () => {
    expect(stageHasFocus("playing", 1, false)).toBe(true);
    expect(stageHasFocus("paused", 1, false)).toBe(true);
  });

  it("holds on down to half of the stage, and lets go below it", () => {
    expect(STAGE_FOCUS_RATIO).toBe(0.5);
    for (const touchOnly of [false, true]) {
      expect(stageHasFocus("playing", 0.5, touchOnly)).toBe(true);
      expect(stageHasFocus("playing", 0.49, touchOnly)).toBe(false);
      expect(stageHasFocus("playing", 0, touchOnly)).toBe(false);
    }
  });

  it("gives the page back on a touch screen as soon as the video is not playing", () => {
    expect(stageHasFocus("playing", 1, true)).toBe(true);
    expect(stageHasFocus("paused", 1, true)).toBe(false);
    expect(stageHasFocus("paused", 0.5, true)).toBe(false);
  });
});

describe("TOUCH_ONLY", () => {
  // Where the navigation comes back over a paused video, the stylesheet has to make room for it.
  it("is the condition on which the stylesheet moves the video's top bar under the navigation", () => {
    // A checkout may give the stylesheet Windows line endings; the rule below is written with "\n".
    const styles = readFileSync(join(__dirname, "../src/components/home/home.css"), "utf8").replace(/\r\n/g, "\n");
    expect(styles).toContain(
      `@media ${TOUCH_ONLY} {\n  :root:not([data-focus-mode="true"]) .home-page .lb-topbar {\n    padding-top: calc(var(--island-bottom) + 0.5rem);`,
    );
  });
});
