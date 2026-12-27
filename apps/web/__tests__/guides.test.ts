import { guides, otherGuides } from "../src/content/guides";

describe("otherGuides", () => {
  it.each(guides.map((guide) => [guide.page.path, guide] as const))(
    "offers every guide but %s, in the order they are published",
    (_path, current) => {
      const others = otherGuides(current);
      expect(others).toHaveLength(guides.length - 1);
      expect(others).not.toContain(current);
      expect(others).toEqual(guides.filter((guide) => guide !== current));
    },
  );

  it("recognises the current guide by its path rather than by identity", () => {
    const [first, ...rest] = guides;
    expect(otherGuides({ ...first })).toEqual(rest);
  });
});

describe("guide content", () => {
  // The page keys its lists by these texts, and a visitor tells sections apart by their headings.
  it.each(guides.map((guide) => [guide.page.path, guide] as const))("repeats no heading, step, paragraph or question in %s", (_path, guide) => {
    const lists = [
      guide.sections.map(({ heading }) => heading),
      guide.questions.map(({ question }) => question),
      ...guide.sections.map(({ steps = [] }) => steps),
      ...guide.sections.map(({ paragraphs = [] }) => paragraphs),
    ];
    for (const list of lists) expect(new Set(list).size).toBe(list.length);
  });

  it.each(guides.map((guide) => [guide.page.path, guide] as const))("gives every section of %s something to show, and the guide a question", (_path, guide) => {
    for (const { steps, paragraphs, sample } of guide.sections) {
      expect((steps?.length ?? 0) + (paragraphs?.length ?? 0) + (sample ? 1 : 0)).toBeGreaterThan(0);
    }
    expect(guide.questions.length).toBeGreaterThan(0);
  });

  it("captions every code sample", () => {
    const samples = guides.flatMap(({ sections }) => sections.flatMap(({ sample }) => sample ?? []));
    expect(samples.length).toBeGreaterThan(0);
    for (const { label, code } of samples) {
      expect(label.trim()).not.toBe("");
      expect(code.trim()).not.toBe("");
    }
  });
});
