/**
 * @jest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SAMPLE_PLAYLIST, SAMPLES } from "../src/components/playground/options";
import { TargetProvider } from "../src/components/playground/target";
import { TargetSwitch } from "../src/components/playground/target-switch";
import { Workbench } from "../src/components/playground/workbench";

// These tests run the playground in a document: the switch in the introduction and the
// preview, options and code below it, sharing one target. The two players are stood in
// for. The React one is a stub that reports its video like the real one does; importing
// the Web Component's package registers nothing here, so `<lightbird-player>` is a plain
// element whose attributes can be read back.

let mockReportVideo: (item: { name: string } | null) => void = () => undefined;
jest.mock(
  "@lightbird/player-react",
  () => {
    const { createElement } = jest.requireActual<typeof import("react")>("react");
    return {
      LightBirdPlayer: ({ onCurrentItemChange }: { onCurrentItemChange: typeof mockReportVideo }) => {
        mockReportVideo = onCurrentItemChange;
        return createElement("div", { "data-testid": "react-player" });
      },
      PlayerErrorBoundary: ({ children }: { children: unknown }) => children,
    };
  },
  { virtual: true },
);

let mockPackageLoads = true;
jest.mock(
  "@lightbird/player",
  () => {
    if (!mockPackageLoads) throw new Error("The package did not load");
    return {};
  },
  { virtual: true },
);

/** A stand-in for ResizeObserver that remembers what each of its instances watches. */
const resizeObservers: Array<{ notify: ResizeObserverCallback; targets: Set<Element> }> = [];
class FakeResizeObserver {
  readonly targets = new Set<Element>();
  constructor(readonly notify: ResizeObserverCallback) {
    resizeObservers.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  disconnect() {
    this.targets.clear();
  }
}

let objectUrls = 0;
const revoked: string[] = [];
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: FakeResizeObserver });
Object.assign(URL, {
  createObjectURL: () => `blob:playground/${++objectUrls}`,
  revokeObjectURL: (url: string) => void revoked.push(url),
});

let container: HTMLElement;
let root: Root;

/** Render the switch above the workbench, as the page does, and let the package import settle. */
async function renderPlayground() {
  await act(async () => {
    root.render(
      <TargetProvider>
        <TargetSwitch />
        <Workbench />
      </TargetProvider>,
    );
  });
}

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  resizeObservers.length = 0;
  revoked.length = 0;
  mockPackageLoads = true;
  jest.resetModules();
});

const one = <T extends Element = HTMLElement>(selector: string) => {
  const found = container.querySelector<T>(selector);
  if (!found) throw new Error(`Nothing matches ${selector}`);
  return found;
};
const targetGroup = () => one('[role="group"][aria-label="Integration target"]');
const targetButton = (label: string) =>
  [...targetGroup().querySelectorAll("button")].find(({ textContent }) => textContent === label) as HTMLButtonElement;
const pressed = (scope: Element) =>
  [...scope.querySelectorAll('[aria-pressed="true"]')].map(({ textContent }) => textContent);
const click = (element: Element) => act(async () => (element as HTMLElement).click());
const showWebComponent = () => click(targetButton("Web Component"));

const text = (id: string | null) => (id ? document.getElementById(id)?.textContent : undefined);
const switches = () => [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')];
const switchNamed = (name: string) =>
  switches().find((item) => text(item.getAttribute("aria-labelledby")) === name) as HTMLButtonElement;
const featureChip = (name: string) =>
  [...one('[role="group"]:not([aria-label])').querySelectorAll("button")].find(
    ({ textContent }) => textContent === name,
  ) as HTMLButtonElement;
const sampleButton = (name: string) =>
  [...container.querySelectorAll("button")].find(({ textContent }) => textContent === name) as HTMLButtonElement;
const field = (label: string) => {
  const found = [...container.querySelectorAll("label")].find(({ textContent }) => textContent === label);
  return document.getElementById(found?.htmlFor ?? "") as HTMLInputElement;
};
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    // React tracks the value it last rendered, so go through the element's own setter.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const player = () => one("lightbird-player");
const attributes = () => Object.fromEntries([...player().attributes].map(({ name, value }) => [name, value]));
const code = () => one('[aria-label="Generated code snippet"]').textContent ?? "";
const install = () => one('[aria-label="Install command"] code').textContent;
const video = (name: string) => new File(["video"], name, { type: "video/webm" });
const frame = () => player().parentElement!.parentElement!;

type Drag = { files?: File[]; types?: string[]; relatedTarget?: Element | null };
/** Send `target` a drag event as the browser does while something is held over the page. */
function drag(target: Element, type: "dragover" | "dragleave" | "drop", { files = [], types = ["Files"], relatedTarget }: Drag = {}) {
  const dataTransfer = { files, types, dropEffect: "none" };
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer, relatedTarget });
  act(() => void target.dispatchEvent(event));
  return event;
}
// The copy buttons have a status of their own; the preview states its own in a paragraph.
const previewStatus = () => container.querySelector('p[role="status"]');
// What the empty preview says in place of a picture.
const invitation = () => frame().querySelector(":scope > div > p");

describe("the integration target switch", () => {
  const pill = () => one('[role="group"][aria-label="Integration target"] > span');
  /** Give a button the box that layout would have given it. */
  const layOut = (element: HTMLElement, box: { left: number; top: number; width: number; height: number }) =>
    Object.defineProperties(element, {
      offsetLeft: { configurable: true, value: box.left },
      offsetTop: { configurable: true, value: box.top },
      offsetWidth: { configurable: true, value: box.width },
      offsetHeight: { configurable: true, value: box.height },
    });
  const resize = (target: Element) =>
    act(() => {
      for (const observer of resizeObservers) {
        if (observer.targets.has(target)) observer.notify([], observer as unknown as ResizeObserver);
      }
    });

  it("is a named group of two toggle buttons that starts on React", async () => {
    await renderPlayground();
    expect([...targetGroup().querySelectorAll("button")].map(({ textContent }) => textContent)).toEqual([
      "React",
      "Web Component",
    ]);
    expect(targetGroup().querySelectorAll('[role="tab"], [role="tablist"]')).toHaveLength(0);
    expect(pressed(targetGroup())).toEqual(["React"]);
    expect(targetButton("Web Component").getAttribute("aria-pressed")).toBe("false");
  });

  it("presses exactly one button, and pressing the pressed one changes nothing", async () => {
    await renderPlayground();
    await showWebComponent();
    expect(pressed(targetGroup())).toEqual(["Web Component"]);

    await showWebComponent();
    expect(pressed(targetGroup())).toEqual(["Web Component"]);

    await click(targetButton("React"));
    expect(pressed(targetGroup())).toEqual(["React"]);
  });

  it("lays its pill over the pressed button, sliding only when the choice changes", async () => {
    await renderPlayground();
    layOut(targetButton("React"), { left: 4, top: 4, width: 74, height: 44 });
    layOut(targetButton("Web Component"), { left: 78, top: 4, width: 145, height: 44 });
    expect(pill().getAttribute("aria-hidden")).toBe("true");

    // The first measurement puts the pill in place without a slide from nowhere.
    resize(targetGroup());
    expect(pill().style.transform).toBe("translate(4px, 4px)");
    expect(pill().style.width).toBe("74px");
    expect(pill().style.height).toBe("44px");
    expect(pill().style.transitionDuration).toBe("0s");
    expect(pill().dataset.placed).toBe("");

    await showWebComponent();
    expect(pill().style.transform).toBe("translate(78px, 4px)");
    expect(pill().style.width).toBe("145px");
    expect(pill().style.transitionDuration).toBe("");

    // The web font arrives and the button grows: follow at once.
    layOut(targetButton("Web Component"), { left: 80, top: 4, width: 150, height: 44 });
    resize(targetButton("Web Component"));
    expect(pill().style.transform).toBe("translate(80px, 4px)");
    expect(pill().style.width).toBe("150px");
    expect(pill().style.transitionDuration).toBe("0s");
  });
});

describe("with React as the target", () => {
  it("shows the React player and its code, and no file control of its own", async () => {
    await renderPlayground();
    expect(container.querySelector('[data-testid="react-player"]')).not.toBeNull();
    expect(container.querySelector("lightbird-player")).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(install()).toBe("npm install @lightbird/player-react");
    expect(code()).toContain("<LightBirdPlayer />");
    expect(one("code").textContent).toBe("<LightBirdPlayer />");
  });

  it("takes its tag out of the corner while the player shows a video's title there", async () => {
    await renderPlayground();
    const tag = one("code");
    expect(tag.className).not.toContain("opacity-0");

    act(() => mockReportVideo({ name: "clip.webm" }));
    expect(tag.className).toContain("opacity-0");

    act(() => mockReportVideo(null));
    expect(tag.className).not.toContain("opacity-0");
  });

  it("leaves a dropped file to the React player, which takes files itself", async () => {
    await renderPlayground();
    const preview = one('section[aria-labelledby="playground-preview"]');
    expect(drag(preview, "dragover").defaultPrevented).toBe(false);
    expect(drag(preview, "drop", { files: [video("for-react.webm")] }).defaultPrevented).toBe(false);
  });

  it("explains why the options are switched off, and keeps them out of reach", async () => {
    await renderPlayground();
    expect(one("fieldset").hasAttribute("disabled")).toBe(true);
    expect(one("fieldset").matches(":disabled")).toBe(true);
    expect(switchNamed("Controls").matches(":disabled")).toBe(true);
    expect(one("fieldset").parentElement?.textContent).toContain("zero-config drop-in");
  });

  it("switches to the Web Component from the note, and carries focus on to the first option", async () => {
    await renderPlayground();
    const inNote = [...one("fieldset").parentElement!.querySelectorAll("p button")].find(
      ({ textContent }) => textContent === "Web Component",
    );
    await click(inNote as HTMLButtonElement);

    expect(pressed(targetGroup())).toEqual(["Web Component"]);
    expect(one("fieldset").hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(switchNamed("Controls"));
  });

  it("does not move focus when the target is changed from the switch itself", async () => {
    await renderPlayground();
    targetButton("Web Component").focus();
    await showWebComponent();
    expect(document.activeElement).toBe(targetButton("Web Component"));
  });
});

describe("with the Web Component as the target", () => {
  beforeEach(async () => {
    await renderPlayground();
    await showWebComponent();
  });

  it("puts a live element in the preview with the full control bar and, to begin with, no video", () => {
    expect(container.querySelector('[data-testid="react-player"]')).toBeNull();
    expect(attributes()).toEqual({ class: "block h-full w-full bg-transparent", controls: "" });
    expect(previewStatus()).toBeNull();
    expect(invitation()?.textContent).toBe("Drop a video here, or try a stream.");
    expect(install()).toBe("npm install @lightbird/player");
    // Where the video's address goes, rather than a sample nobody asked for.
    expect(code()).toContain(
      '<lightbird-player\n  src="https://your-cdn.example.com/video.mp4"\n  controls\n></lightbird-player>',
    );
    expect(pressed(sampleButton("Big Buck Bunny").parentElement!)).toEqual([]);
  });

  it("plays a sample once its button is pressed, and shows its address in the code", async () => {
    await click(sampleButton("Big Buck Bunny"));
    expect(attributes().src).toBe(SAMPLES[0].url);
    expect(code()).toContain(`\n  src="${SAMPLES[0].url}"\n`);
    expect(pressed(sampleButton("Big Buck Bunny").parentElement!)).toEqual(["Big Buck Bunny"]);
    expect(invitation()).toBeNull();
  });

  it("names each switch by its label alone and describes it with its hint", () => {
    expect(switches().map((item) => text(item.getAttribute("aria-labelledby")))).toEqual([
      "Controls",
      "Native controls",
      "Autoplay",
      "Muted",
      "Playlist",
    ]);
    expect(text(switchNamed("Controls").getAttribute("aria-describedby"))).toBe("Show the LightBird control bar");
    expect(switches().map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false"]);
  });

  it("turns each switch into an attribute of the element and a line of the code", async () => {
    for (const [name, attribute] of [
      ["Autoplay", "autoplay"],
      ["Muted", "muted"],
      ["Native controls", "nativecontrols"],
    ]) {
      await click(switchNamed(name));
      expect(switchNamed(name).getAttribute("aria-checked")).toBe("true");
      expect(attributes()[attribute]).toBe("");
      expect(code()).toContain(`\n  ${attribute}\n`);

      await click(switchNamed(name));
      expect(switchNamed(name).getAttribute("aria-checked")).toBe("false");
      expect(attributes()).not.toHaveProperty(attribute);
      expect(code()).not.toContain(`\n  ${attribute}\n`);
    }
  });

  it("plays the sample playlist in place of the single video", async () => {
    await click(sampleButton("Sintel"));
    await click(switchNamed("Playlist"));
    expect(attributes()).not.toHaveProperty("src");
    expect(JSON.parse(attributes().sources)).toEqual(SAMPLE_PLAYLIST);
    expect(code()).toContain('\n  sources="[{&quot;src&quot;');
    expect(invitation()).toBeNull();

    await click(switchNamed("Playlist"));
    expect(attributes()).not.toHaveProperty("sources");
    expect(attributes().src).toBe(SAMPLES[1].url);
  });

  it("needs no video to play the sample playlist", async () => {
    await click(switchNamed("Playlist"));
    expect(JSON.parse(attributes().sources)).toEqual(SAMPLE_PLAYLIST);
    expect(invitation()).toBeNull();

    await click(switchNamed("Playlist"));
    expect(attributes()).not.toHaveProperty("sources");
    expect(attributes()).not.toHaveProperty("src");
    expect(invitation()).not.toBeNull();
  });

  it("offers only the options that still apply", async () => {
    expect(featureChip("pip")).toBeDefined();

    await click(switchNamed("Native controls"));
    expect(container.querySelector('[role="group"]:not([aria-label])')).toBeNull();

    await click(switchNamed("Controls"));
    expect(switchNamed("Native controls")).toBeUndefined();
    expect(attributes()).not.toHaveProperty("controls");
    expect(attributes()).not.toHaveProperty("nativecontrols");
    expect(code()).not.toContain("controls");
  });

  it("narrows the control bar to the chips left pressed, and names the group after its heading", async () => {
    const group = one('[role="group"]:not([aria-label])');
    expect(text(group.getAttribute("aria-labelledby"))).toBe("Control-bar features");
    expect(text(group.getAttribute("aria-describedby"))).toMatch(/^Allow-list shown in the control bar/);
    expect(pressed(group)).toHaveLength(10);

    await click(featureChip("pip"));
    await click(featureChip("audio"));
    expect(featureChip("pip").getAttribute("aria-pressed")).toBe("false");
    expect(attributes().controls).toBe("play seek volume time subtitles settings fullscreen playlist");
    expect(code()).toContain('\n  controls="play seek volume time subtitles settings fullscreen playlist"\n');

    await click(featureChip("audio"));
    await click(featureChip("pip"));
    expect(attributes().controls).toBe("");
  });

  it("adds the poster and the subtitle track as they are typed, and drops them when cleared", async () => {
    type(field("Poster URL"), " https://x.test/poster.jpg ");
    type(field("Subtitle URL"), "https://x.test/captions.srt");
    expect(attributes().poster).toBe("https://x.test/poster.jpg");
    expect(JSON.parse(attributes().subtitles)).toEqual([
      { src: "https://x.test/captions.srt", label: "Subtitles", srclang: "en" },
    ]);
    expect(code()).toContain('\n  poster="https://x.test/poster.jpg"\n');
    expect(text(field("Subtitle URL").getAttribute("aria-describedby"))).toMatch(/^Adds a track/);

    type(field("Poster URL"), "");
    type(field("Subtitle URL"), "   ");
    expect(attributes()).not.toHaveProperty("poster");
    expect(attributes()).not.toHaveProperty("subtitles");
  });

  it("labels the file control, plays the chosen file and shows a hosted address in the code", async () => {
    const input = one<HTMLInputElement>('input[type="file"]');
    expect(one(`label[for="${input.id}"]`).textContent).toBe("Drop or browse a video");
    expect(input.accept).toBe("video/*,.mkv");

    Object.defineProperty(input, "files", { configurable: true, value: [video("My clip.webm")] });
    act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));

    expect(attributes().src).toMatch(/^blob:playground\/\d+$/);
    expect(code()).toContain('\n  src="https://your-cdn.example.com/My%20clip.webm"\n');
    expect(code()).not.toContain("blob:");
    expect(pressed(sampleButton("Big Buck Bunny").parentElement!)).toEqual([]);
  });

  it("takes a file dropped on the preview, and lets go of it when a sample replaces it", async () => {
    drag(frame(), "dragover");
    expect(frame().hasAttribute("data-dragging")).toBe(true);

    expect(drag(frame(), "drop", { files: [video("dropped.webm")] }).defaultPrevented).toBe(true);
    expect(frame().hasAttribute("data-dragging")).toBe(false);
    const dropped = attributes().src;
    expect(dropped).toMatch(/^blob:playground\//);
    expect(code()).toContain("https://your-cdn.example.com/dropped.webm");

    await click(sampleButton("Sintel"));
    expect(revoked).toEqual([dropped]);
    expect(attributes().src).toBe(SAMPLES[1].url);
    expect(code()).toContain(SAMPLES[1].url);
    expect(pressed(sampleButton("Sintel").parentElement!)).toEqual(["Sintel"]);
  });

  it("takes a file dropped on the control that says to drop one, and on the row around it", () => {
    const control = one('label[for="playground-file"]');
    for (const target of [control, control.parentElement!]) {
      const over = drag(target, "dragover");
      expect(over.defaultPrevented).toBe(true);
      expect(over.dataTransfer.dropEffect).toBe("copy");
      expect(frame().hasAttribute("data-dragging")).toBe(true);

      const before = attributes().src;
      expect(drag(target, "drop", { files: [video("beside.webm")] }).defaultPrevented).toBe(true);
      expect(frame().hasAttribute("data-dragging")).toBe(false);
      expect(attributes().src).toMatch(/^blob:playground\//);
      expect(attributes().src).not.toBe(before);
    }
  });

  it("keeps the frame lit while the file moves about the column, until it is carried away", () => {
    const control = one('label[for="playground-file"]');
    drag(frame(), "dragover");

    drag(frame(), "dragleave", { relatedTarget: control });
    expect(frame().hasAttribute("data-dragging")).toBe(true);

    drag(control, "dragleave", { relatedTarget: document.body });
    expect(frame().hasAttribute("data-dragging")).toBe(false);

    drag(control, "dragover");
    drag(control, "dragleave", { relatedTarget: null });
    expect(frame().hasAttribute("data-dragging")).toBe(false);
  });

  it("leaves a drag that carries no file to the browser", () => {
    const text = { types: ["text/plain"] };
    expect(drag(frame(), "dragover", text).defaultPrevented).toBe(false);
    expect(frame().hasAttribute("data-dragging")).toBe(false);
    expect(drag(frame(), "drop", text).defaultPrevented).toBe(false);
    expect(attributes()).not.toHaveProperty("src");
  });

  it("keeps the options while the React player has the stage, and removes the element", async () => {
    await click(switchNamed("Muted"));
    await click(targetButton("React"));
    expect(container.querySelector("lightbird-player")).toBeNull();
    expect(code()).not.toContain("lightbird-player");

    await showWebComponent();
    expect(switchNamed("Muted").getAttribute("aria-checked")).toBe("true");
    expect(attributes().muted).toBe("");
  });
});

describe("the code card", () => {
  const regions = () => [...container.querySelectorAll('pre[role="region"]')];
  const captions = () =>
    [...one('[aria-label="Install command"]').parentElement!.querySelectorAll(":scope > div > span:first-child")].map(
      ({ textContent }) => textContent,
    );
  const copyLabels = () =>
    [...container.querySelectorAll("button[aria-label^='Copy']")].map((button) => button.getAttribute("aria-label"));

  it("names both samples and lets a keyboard reach them, so a long line can be scrolled", async () => {
    await renderPlayground();
    expect(regions().map((region) => [region.getAttribute("aria-label"), region.getAttribute("tabindex")])).toEqual([
      ["Install command", "0"],
      ["Generated code snippet", "0"],
    ]);
    expect(copyLabels()).toEqual(["Copy install command", "Copy code snippet"]);
  });

  it("shows a prompt before the install command without making it part of the command", async () => {
    await renderPlayground();
    const prompt = one('[aria-label="Install command"] > span');
    expect(prompt.textContent).toBe("$ ");
    expect(prompt.getAttribute("aria-hidden")).toBe("true");
    expect(install()).toBe("npm install @lightbird/player-react");
  });

  it("captions the code with the file it belongs in", async () => {
    await renderPlayground();
    expect(captions()).toEqual(["Install", "App.tsx"]);

    await showWebComponent();
    expect(captions()).toEqual(["Install", "index.html"]);
  });

  it("copies the command and the code exactly as generated", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await renderPlayground();
    await showWebComponent();

    await click(one('button[aria-label="Copy install command"]'));
    await click(one('button[aria-label="Copy code snippet"]'));
    expect(writeText.mock.calls).toEqual([["npm install @lightbird/player"], [code()]]);
    Reflect.deleteProperty(navigator, "clipboard");
  });
});

describe("when the Web Component's package does not load", () => {
  it("says so in the preview, and keeps the rest of the page working", async () => {
    mockPackageLoads = false;
    await renderPlayground();
    await showWebComponent();

    expect(container.querySelector("lightbird-player")).toBeNull();
    expect(previewStatus()?.textContent).toBe("Couldn't load the preview. Check your connection and refresh.");
    await click(switchNamed("Muted"));
    expect(code()).toContain("\n  muted\n");
  });
});
