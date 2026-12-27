import { DEFAULT_SHORTCUTS } from "../../../packages/lightbird/src/utils/keyboard-shortcuts";
import { keycapFor, keycaps, type KeyPress } from "../src/components/home/keycaps";

const press = (key: string, overrides: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  typing: false,
  ...overrides,
});

describe("keycaps", () => {
  it("shows six shortcuts, each with its own id", () => {
    expect(keycaps.map(({ cap }) => cap)).toEqual(["Space", "F", "← →", "M", "[ ]", "?"]);
    expect(new Set(keycaps.map(({ id }) => id)).size).toBe(keycaps.length);
  });

  it("only shows keys the player binds by default, without a modifier", () => {
    const plain = DEFAULT_SHORTCUTS.filter(({ modifiers }) => !modifiers).map(({ defaultKey }) => defaultKey);
    for (const { keys } of keycaps) {
      for (const key of keys) expect(plain).toContain(key);
    }
  });

  it("gives every key to one keycap only", () => {
    const keys = keycaps.flatMap((keycap) => keycap.keys);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("keycapFor", () => {
  it("finds the keycap for a key, whichever of its keys is pressed", () => {
    expect(keycapFor(press(" "))?.id).toBe("play");
    expect(keycapFor(press("ArrowLeft"))?.id).toBe("seek");
    expect(keycapFor(press("ArrowRight"))?.id).toBe("seek");
    expect(keycapFor(press("["))?.id).toBe("chapters");
    expect(keycapFor(press("]"))?.id).toBe("chapters");
    expect(keycapFor(press("?"))?.id).toBe("shortcuts");
  });

  it("takes a letter in either case", () => {
    expect(keycapFor(press("f"))?.id).toBe("fullscreen");
    expect(keycapFor(press("F"))?.id).toBe("fullscreen");
    expect(keycapFor(press("M"))?.id).toBe("mute");
  });

  it("ignores keys that are not on the card", () => {
    expect(keycapFor(press("x"))).toBeUndefined();
    expect(keycapFor(press("Enter"))).toBeUndefined();
    expect(keycapFor(press("ArrowUp"))).toBeUndefined();
  });

  it("leaves browser shortcuts alone", () => {
    expect(keycapFor(press("f", { ctrlKey: true }))).toBeUndefined();
    expect(keycapFor(press("f", { metaKey: true }))).toBeUndefined();
    expect(keycapFor(press("ArrowLeft", { altKey: true }))).toBeUndefined();
  });

  it("ignores what is typed into a field", () => {
    expect(keycapFor(press("m", { typing: true }))).toBeUndefined();
    expect(keycapFor(press(" ", { typing: true }))).toBeUndefined();
  });
});
