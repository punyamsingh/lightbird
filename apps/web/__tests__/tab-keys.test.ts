import { tabForKey } from "../src/lib/tab-keys";

describe("tabForKey", () => {
  it("steps to the next and the previous tab with the arrows", () => {
    expect(tabForKey("ArrowRight", 0, 3)).toBe(1);
    expect(tabForKey("ArrowRight", 1, 3)).toBe(2);
    expect(tabForKey("ArrowLeft", 2, 3)).toBe(1);
    expect(tabForKey("ArrowLeft", 1, 3)).toBe(0);
  });

  it("wraps around at both ends", () => {
    expect(tabForKey("ArrowRight", 2, 3)).toBe(0);
    expect(tabForKey("ArrowLeft", 0, 3)).toBe(2);
  });

  it("jumps to the first tab with Home and the last with End", () => {
    expect(tabForKey("Home", 2, 3)).toBe(0);
    expect(tabForKey("End", 0, 3)).toBe(2);
  });

  it("stays put in a list of one tab", () => {
    expect(tabForKey("ArrowRight", 0, 1)).toBe(0);
    expect(tabForKey("ArrowLeft", 0, 1)).toBe(0);
  });

  it.each(["ArrowDown", "ArrowUp", "Tab", "Enter", " ", "a", "Escape"])("leaves %j to the browser", (key) => {
    expect(tabForKey(key, 1, 3)).toBeNull();
  });
});
