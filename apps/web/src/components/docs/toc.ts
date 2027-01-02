/** A section of the documentation, as the "On this page" navigation lists it. */
export type TocEntry = { id: string; label: string; children?: readonly TocEntry[] };

/** The documentation's sections in page order. Each id is an element on the page. */
export const toc: readonly TocEntry[] = [
  { id: "overview", label: "Overview" },
  { id: "features", label: "Features" },
  { id: "install", label: "Installation" },
  { id: "all-features", label: "All Features" },
  {
    id: "api",
    label: "API Reference",
    children: [
      { id: "api-core", label: "Core" },
      { id: "api-source", label: "Source Discovery" },
      { id: "api-search", label: "Subtitle Search" },
      { id: "api-captions", label: "Caption Settings" },
      { id: "api-loading", label: "Load State" },
      { id: "api-fullscreen", label: "Fullscreen" },
      { id: "api-diagnostics", label: "Diagnostics" },
      { id: "api-hooks", label: "React Hooks" },
      { id: "api-ui", label: "UI Components" },
    ],
  },
  { id: "web-component", label: "Web Component" },
  { id: "private-media", label: "Private Media" },
  { id: "bundle-size", label: "Bundle Size" },
  { id: "browser-support", label: "Browser Support" },
];

/** Every listed id in page order: a section first, then the parts inside it. */
export const tocIds: readonly string[] = toc.flatMap(({ id, children = [] }) => [
  id,
  ...children.map((child) => child.id),
]);

/** Where the top edge of a section sits, in pixels below the top of the viewport. */
export type SectionTop = { id: string; top: number };

/**
 * The section being read: the last one, in page order, whose top edge has reached `line`.
 * `line` is the height anchors scroll to, so following a link marks the section it names.
 * Until the first section gets there, the first one is current.
 */
export function currentSection(sections: readonly SectionTop[], line: number): string | undefined {
  let current = sections[0]?.id;
  for (const { id, top } of sections) {
    if (top <= line) current = id;
  }
  return current;
}

/** A list that scrolls on its own: how far it is scrolled and how much of it shows. */
export type ScrolledList = { scrollTop: number; height: number };

/** An item of that list, measured from the top of the list's content. */
export type ListItem = { top: number; bottom: number };

/**
 * How far the list must be scrolled for `item` to show. An item already in view leaves the
 * list where it is. One that is cut off, or out of view, is brought in by the shortest
 * way, with `margin` to spare on the side it came from so that its neighbour shows too.
 */
export function scrollTopToShow(list: ScrolledList, item: ListItem, margin = 0): number {
  if (item.top < list.scrollTop) return Math.max(0, item.top - margin);
  if (item.bottom > list.scrollTop + list.height) return item.bottom + margin - list.height;
  return list.scrollTop;
}
