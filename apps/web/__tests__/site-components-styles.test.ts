import { readFileSync } from "node:fs";
import { join } from "node:path";
import postcss, { type AtRule, type ChildNode, type Container, type Root } from "postcss";

// The two stylesheets written by hand: the site's own (globals.css) and the home page's
// (home.css). Nothing here lays a page out. These tests read the rules for what a browser is
// told: under which condition a rule applies, and what it then declares.

const read = (path: string) => postcss.parse(readFileSync(join(__dirname, "../src", path), "utf8"));
const globals = read("app/globals.css");
const home = read("components/home/home.css");
const sheets: Array<[name: string, sheet: Root]> = [
  ["globals.css", globals],
  ["home.css", home],
];

type Declared = { value: string; important: boolean };
type Found = {
  selectors: string[];
  /** The at-rules round the rule, outermost first, as "media (hover: hover)". */
  conditions: string[];
  declarations: Record<string, Declared>;
  line: number;
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function conditionsOf(node: ChildNode): string[] {
  const conditions: string[] = [];
  for (let parent = node.parent as Container | undefined; parent && parent.type !== "root"; parent = parent.parent as Container) {
    if (parent.type === "atrule") conditions.unshift(oneLine(`${(parent as AtRule).name} ${(parent as AtRule).params}`));
  }
  return conditions;
}

/** Every style rule of a sheet, in source order. */
function rules(sheet: Root): Found[] {
  const found: Found[] = [];
  sheet.walkRules((rule) => {
    const declarations: Record<string, Declared> = {};
    rule.walkDecls((declaration) => {
      declarations[declaration.prop] = { value: oneLine(declaration.value), important: declaration.important === true };
    });
    found.push({
      selectors: rule.selectors.map(oneLine),
      conditions: conditionsOf(rule),
      declarations,
      line: rule.source?.start?.line ?? 0,
    });
  });
  return found;
}

/** The rules that name `selector`, optionally only those under `condition`. */
const naming = (sheet: Root, selector: string, condition?: string) =>
  rules(sheet).filter(
    ({ selectors, conditions }) => selectors.includes(selector) && (condition === undefined || conditions.includes(condition)),
  );

/** What the rules that name `selector` under `condition` declare, later rules over earlier ones. */
const declared = (sheet: Root, selector: string, condition?: string) =>
  Object.assign({}, ...naming(sheet, selector, condition).map(({ declarations }) => declarations)) as Record<string, Declared>;

const MOVING = "media (prefers-reduced-motion: no-preference)";
const HOVERS = "media (hover: hover)";
const TOUCH = "media (hover: none) and (pointer: coarse)";
const PAPER = "media print";
const FORCED = "media (forced-colors: active)";
const HOME_BUTTON = ".home-page .lb-empty-state-actions > button";

describe.each(sheets)("%s", (_name, sheet) => {
  it("keeps every hover style for a pointer that hovers, so a tap leaves nothing behind", () => {
    // The thumb of a scrollbar is left out: a touch screen draws none to tap.
    const hovering = rules(sheet).filter(({ selectors }) =>
      selectors.some((selector) => selector.includes(":hover") && !selector.includes("::-webkit-scrollbar")),
    );
    expect(hovering.length).toBeGreaterThan(0);
    for (const { selectors, conditions } of hovering) {
      expect({ selectors, conditions }).toEqual({ selectors, conditions: expect.arrayContaining([HOVERS]) });
    }
  });

  it("animates nothing that has to be laid out again on every frame", () => {
    sheet.walkAtRules("keyframes", (keyframes) => {
      keyframes.walkDecls(({ prop }) => {
        expect({ animation: keyframes.params, prop }).toEqual({
          animation: keyframes.params,
          prop: expect.stringMatching(/^(opacity|transform|filter)$/),
        });
      });
    });
  });
});

describe("the site's buttons", () => {
  // The player renders the two buttons of its empty state itself, so the home page cannot
  // give them a class. They are named beside the classes instead.
  it.each([
    [".btn", HOME_BUTTON],
    [".btn-primary", `${HOME_BUTTON}:first-child`],
    [".btn-ghost", `${HOME_BUTTON}:last-child`],
    [".btn-primary:hover", `${HOME_BUTTON}:first-child:hover`],
    [".btn-ghost:hover", `${HOME_BUTTON}:last-child:hover`],
    [".btn:active", `${HOME_BUTTON}:is(:first-child, :last-child):active`],
  ])("give %s and the home page's player button one rule", (button, playerButton) => {
    const [rule, ...others] = naming(globals, button);
    expect(others).toEqual([]);
    expect(rule.selectors).toEqual([button, playerButton]);
  });

  it("leave the home page's stylesheet only what differs", () => {
    const recipe = rules(globals).filter(({ selectors }) => selectors.some((selector) => selector.startsWith(HOME_BUTTON)));
    for (const { selectors, declarations } of recipe) {
      const playerButton = selectors.find((selector) => selector.startsWith(HOME_BUTTON)) as string;
      // The same selector in home.css would tie with the recipe, and the order of two stylesheets is not a promise.
      for (const again of naming(home, playerButton)) {
        expect(Object.keys(again.declarations).filter((prop) => prop in declarations)).toEqual([]);
      }
    }
  });

  it("keep the player's buttons 48 pixels tall whatever the text size, by a rule that outweighs the recipe", () => {
    expect(declared(globals, ".btn")["min-height"].value).toBe("3rem");
    expect(declared(home, `.home-page .home-stage ${HOME_BUTTON.replace(".home-page ", "")}`)).toMatchObject({
      height: { value: "auto" },
      "min-height": { value: "48px" },
    });
  });

  it("show a press while the pointer is over the button: the press weighs as much as the hover and comes after it", () => {
    /** How much a selector of classes, pseudo-classes and element names weighs: [classes, elements]. */
    const weight = (selector: string) => {
      // :is() weighs as much as the heaviest of its arguments, which here weigh the same.
      const flat = selector.replace(/:is\(([^,)]+)[^)]*\)/g, "$1");
      return [(flat.match(/[.:][\w-]+/g) ?? []).length, (flat.match(/(^|[\s>])[a-z]+/g) ?? []).length];
    };
    const [press] = naming(globals, ".btn:active");
    const hovers = rules(globals).filter(
      ({ selectors, declarations }) => "transform" in declarations && selectors.some((selector) => selector.endsWith(":hover")),
    );
    const lifted = hovers.flatMap(({ selectors }) => selectors).filter((selector) => /^\.btn|^\.home-page \.lb-empty-state-actions/.test(selector));
    expect(lifted).toEqual([
      ".btn-primary:hover",
      `${HOME_BUTTON}:first-child:hover`,
      ".btn-ghost:hover",
      `${HOME_BUTTON}:last-child:hover`,
    ]);
    expect(press.declarations).toHaveProperty("transform");
    for (const hover of lifted) {
      // The press that applies to the same button: a class button's, or the player's.
      const pressed = press.selectors.find((selector) => selector.startsWith(".btn") === hover.startsWith(".btn")) as string;
      expect({ hover, weight: weight(pressed) }).toEqual({ hover, weight: weight(hover) });
      expect(press.line).toBeGreaterThan(naming(globals, hover)[0].line);
    }
  });

  it("show a pressed quiet button as selected without a pointer over it", () => {
    const [pressed] = naming(globals, '.btn-quiet[aria-pressed="true"]');
    expect(pressed.conditions).not.toContain(HOVERS);
    expect(pressed.declarations).toEqual(declared(globals, ".btn-quiet:hover"));
  });
});

describe("the drift of the LightBird mark", () => {
  const keyframes = (sheet: Root) => {
    const names: string[] = [];
    sheet.walkAtRules("keyframes", ({ params }) => {
      names.push(params);
    });
    return names;
  };
  const heroLogo = () => naming(home, ".home-page .home-hero-logo img", MOVING);
  const guideMark = () => naming(globals, ".guide-page .guide-mark", MOVING);

  it("is one animation, kept in the stylesheet that every page loads", () => {
    expect(keyframes(globals).filter((name) => name.endsWith("float"))).toEqual(["mark-float"]);
    expect(keyframes(home).filter((name) => name.endsWith("float"))).toEqual([]);
  });

  it("moves the hero's logo and a guide's mark alike: the same keyframes at the same pace, without end", () => {
    const pace = "mark-float 3.5s ease-in-out infinite alternate";
    expect(guideMark().map(({ declarations }) => declarations.animation.value)).toEqual([pace]);
    // The home page adds the switch that holds its art still while it is off screen.
    expect(heroLogo().map(({ declarations }) => declarations.animation.value)).toEqual([`${pace} var(--home-motion, running)`]);
  });

  it("drifts only where motion is welcome", () => {
    for (const rule of [...naming(globals, ".guide-page .guide-mark"), ...naming(home, ".home-page .home-hero-logo img")]) {
      if ("animation" in rule.declarations) expect(rule.conditions).toContain(MOVING);
    }
  });

  it("holds a guide's mark still while its column is marked as off screen", () => {
    expect(declared(globals, ".guide-page [data-offscreen] .guide-mark", MOVING)).toEqual({
      "animation-play-state": { value: "paused", important: false },
    });
  });
});

describe("the title recipes", () => {
  const plain = (rule: Record<string, Declared>) => Object.fromEntries(Object.entries(rule).map(([prop, { value }]) => [prop, value]));

  it("set the title of a page: large, tight, balanced, and breaking a word wider than the screen", () => {
    const [rule, ...others] = naming(globals, ".page-title");
    expect(others).toEqual([]);
    // A component class, so a utility beside it can change one property of it.
    expect(rule.conditions).toEqual(["layer components"]);
    expect(plain(rule.declarations)).toEqual({
      color: "#fff",
      "font-size": "clamp(2.125rem, 4.4vw, 3.5rem)",
      "font-weight": "600",
      "line-height": "1.05",
      "letter-spacing": "-0.035em",
      "text-wrap": "balance",
      "overflow-wrap": "break-word",
    });
  });

  it("set the title of a section a size down", () => {
    const [rule, ...others] = naming(globals, ".section-title");
    expect(others).toEqual([]);
    expect(rule.conditions).toEqual(["layer components"]);
    expect(plain(rule.declarations)).toEqual({
      color: "#fff",
      "font-size": "clamp(1.75rem, 3vw, 2.375rem)",
      "font-weight": "600",
      "line-height": "1.1",
      "letter-spacing": "-0.03em",
      "text-wrap": "balance",
    });
  });
});

describe("on paper", () => {
  it("prints what was waiting to be revealed", () => {
    expect(declared(globals, ".reveal-waiting", PAPER)).toEqual({
      opacity: { value: "1", important: true },
      transform: { value: "none", important: true },
    });
  });

  it.each([".island", ".skip-link"])("leaves %s off the page", (selector) => {
    expect(declared(globals, selector, PAPER)).toEqual({ display: { value: "none", important: true } });
  });
});

describe("with forced colours", () => {
  const forced = rules(globals).filter(({ conditions }) => conditions.includes(FORCED));

  it.each([".island-link[aria-current]", '.home-page [role="tab"][aria-selected="true"]'])(
    "fills %s with the system highlight, which the forced palette leaves alone",
    (selector) => {
      expect(declared(globals, selector, FORCED)).toEqual({
        "forced-color-adjust": { value: "none", important: false },
        // Over the rule that clears the background once the sliding pill is in place.
        background: { value: "Highlight", important: true },
        color: { value: "HighlightText", important: true },
      });
    },
  );

  it("draws a switch in system colours: an outlined track, and a thumb that stands out on or off", () => {
    const track = '[role="switch"] > [aria-hidden]';
    const on = '[role="switch"][aria-checked="true"] > [aria-hidden]';
    expect(declared(globals, track, FORCED)).toEqual({ outline: { value: "1px solid ButtonText", important: false } });
    expect(declared(globals, `${track} > span`, FORCED).background.value).toBe("ButtonText");
    expect(declared(globals, on, FORCED).background.value).toBe("Highlight");
    expect(declared(globals, `${on} > span`, FORCED).background.value).toBe("HighlightText");
  });

  it("underlines a pressed quiet button, whose colours are all that set it apart from the others", () => {
    expect(declared(globals, '.btn-quiet[aria-pressed="true"]', FORCED)).toEqual({
      "text-decoration": { value: "underline", important: false },
      "text-decoration-thickness": { value: "2px", important: false },
      "text-underline-offset": { value: "4px", important: false },
    });
  });

  it("shows no state by a colour the forced palette would take away", () => {
    expect(forced.length).toBeGreaterThan(0);
    const painted = forced.flatMap(({ declarations }) => Object.entries(declarations)).filter(([prop]) => !prop.startsWith("text-"));
    expect(painted.length).toBeGreaterThan(0);
    for (const [, { value }] of painted) expect(value).toMatch(/^(none|(1px solid )?(ButtonText|Highlight|HighlightText))$/);
    // What is not painted is drawn with the text, in whatever colour the palette gives it.
    for (const { declarations } of forced) {
      for (const [prop, { value }] of Object.entries(declarations)) {
        if (prop.startsWith("text-")) expect(value).toMatch(/^(underline|\d+px)$/);
      }
    }
  });
});

describe("globals.css", () => {
  it("stops text selection in Safari too, which only knows the prefixed property", () => {
    const [rule] = naming(globals, ".select-none");
    expect(rule.conditions).toEqual(["layer utilities"]);
    expect(rule.declarations).toEqual({ "-webkit-user-select": { value: "none", important: false } });
  });

  it("hides the player's empty video where no script can load one", () => {
    expect(declared(globals, ".lb-player video", "media (scripting: none)")).toEqual({
      visibility: { value: "hidden", important: false },
    });
  });

  it("lets a dragged file through the island, so that one dropped there reaches the player under it", () => {
    const rules = naming(globals, ":root[data-file-drag] .island");
    // One rule, under no media query: nothing but the drag decides it.
    expect(rules.map(({ conditions, declarations }) => ({ conditions, declarations }))).toEqual([
      { conditions: ["layer components"], declarations: { "pointer-events": { value: "none", important: false } } },
    ]);
  });

  it("registers the island's height as a length, so that script can read it in pixels", () => {
    const registered: Record<string, string> = {};
    globals.walkAtRules("property", (property) => {
      if (property.params !== "--island-height") return;
      property.walkDecls(({ prop, value }) => {
        registered[prop] = value;
      });
    });
    expect(registered).toEqual({ syntax: '"<length>"', inherits: "true", "initial-value": "54px" });
    // One row of links at the usual text size: 44 + 0.5 × 16 + 2.
    expect(declared(globals, ":root")["--island-height"].value).toBe("calc(44px + 0.5rem + 2px)");
  });
});

describe("home.css", () => {
  it("keeps the footer of the stage clear of a phone's home indicator", () => {
    expect(declared(home, ".home-page .home-stage-foot").bottom.value).toBe("max(1.125rem, env(safe-area-inset-bottom))");
  });

  it("draws the site's focus ring on the two buttons and on the link down the page", () => {
    const ring = declared(globals, ":focus-visible");
    expect(Object.keys(ring)).toEqual(["outline", "outline-offset"]);
    for (const selector of [`${HOME_BUTTON}:focus-visible`, ".home-page .home-stage-cue:focus-visible"]) {
      expect(declared(home, selector)).toEqual(ring);
    }
  });

  it("moves the top bar of the video with the navigation: over the same time, along the same curve", () => {
    const pace = (transition: string, property: string) =>
      transition.split(",").map(oneLine).find((part) => part.startsWith(`${property} `))?.slice(property.length + 1);
    const island = pace(declared(globals, ".island").transition.value, "transform");
    expect(island).toBe("0.6s var(--ease)");
    expect(pace(declared(home, ".home-page .lb-topbar", TOUCH).transition.value, "padding-top")).toBe(island);
  });

  it("spaces the top bar of a roomy video area like the page, and still starts it under the navigation on a touch screen", () => {
    const [roomy] = naming(home, ".home-page .lb-topbar", "container lb-video (width >= 30em)");
    expect(roomy.declarations.padding.value).toBe(
      "max(1.375rem, env(safe-area-inset-top)) max(1.375rem, env(safe-area-inset-right)) 0 max(1.75rem, env(safe-area-inset-left))",
    );
    const [underNavigation] = naming(home, ':root:not([data-focus-mode="true"]) .home-page .lb-topbar', TOUCH);
    expect(underNavigation.declarations["padding-top"].value).toBe("calc(var(--island-bottom) + 0.5rem)");
    expect(underNavigation.line).toBeGreaterThan(roomy.line);
  });

  it("paints the hero logo from its first frame: the entrance fades it in from almost clear, never from nothing", () => {
    const from: Record<string, string> = {};
    home.walkAtRules("keyframes", (keyframes) => {
      if (keyframes.params !== "home-pop") return;
      keyframes.walkDecls(({ prop, value }) => {
        from[prop] = value;
      });
    });
    expect(Object.keys(from).sort()).toEqual(["filter", "opacity", "transform"]);
    expect(Number(from.opacity)).toBeGreaterThan(0);
    expect(Number(from.opacity)).toBeLessThan(0.1);
    expect(declared(home, ".home-page .home-stage[data-entrance] .home-hero-logo").animation.value).toMatch(/^home-pop /);
  });

  it("carries the courier along its track by its own length", () => {
    const moves: string[] = [];
    home.walkAtRules("keyframes", (keyframes) => {
      if (keyframes.params !== "home-travel") return;
      keyframes.walkDecls("transform", ({ value }) => {
        moves.push(value);
      });
    });
    expect(moves).toEqual(["none", "translateX(100%)", "translateX(100%)"]);
  });
});

describe("where the stylesheets load", () => {
  const source = (path: string) => readFileSync(join(__dirname, "../src", path), "utf8");
  const stylesheetImports = (path: string) => [...source(path).matchAll(/^import "([^"]+\.css)";$/gm)].map((match) => match[1]);

  // A stylesheet that belongs to one route is preloaded with every prefetch of that route. On
  // the page that only links there it then goes unused, and the browser says so in the console.
  it("is the root layout for every one of them, so that prefetching a page brings no stylesheet", () => {
    expect(stylesheetImports("app/layout.tsx")).toEqual([
      "./globals.css",
      "../../../../packages/ui/src/styles/responsive.css",
      "@/components/home/home.css",
      "./docs/docs.css",
    ]);
    for (const page of ["app/page.tsx", "app/docs/page.tsx", "app/playground/page.tsx", "app/[guide]/page.tsx", "app/not-found.tsx"]) {
      expect({ page, imports: stylesheetImports(page) }).toEqual({ page, imports: [] });
    }
  });

  it("leaves every other page alone: each rule of a page's stylesheet names its page", () => {
    const scopes: Array<[sheet: Root, scope: RegExp]> = [
      [home, /^(\.home-page|:root|html)\b/],
      [read("app/docs/docs.css"), /^html:has\(\.docs-toc\)/],
    ];
    for (const [sheet, scope] of scopes) {
      const loose = rules(sheet)
        .filter((rule) => !rule.conditions.some((condition) => condition.startsWith("keyframes ")))
        .flatMap((rule) => rule.selectors)
        .filter((selector) => !scope.test(selector));
      expect(loose).toEqual([]);
    }
    // A selector that starts at the root still has to pass through the home page.
    const fromRoot = rules(home)
      .flatMap((rule) => rule.selectors)
      .filter((selector) => /^(:root|html)\b/.test(selector) && !selector.includes(".home-page"));
    expect(fromRoot).toEqual([]);
  });
});
