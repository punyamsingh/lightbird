import { renderToStaticMarkup } from "react-dom/server";
import NotFound, { metadata } from "../src/app/not-found";
import { pages } from "../src/lib/site";
import { all } from "../test-utils/markup";

// The markup the server sends for an address that does not exist, under the layout's
// navigation and footer.

describe("the page for an address that does not exist", () => {
  const markup = renderToStaticMarkup(<NotFound />);

  it("is the main content that the skip link of the layout leads to", () => {
    expect(markup).toMatch(/^<main id="content"/);
    expect(all(markup, "main")).toHaveLength(1);
  });

  it("says what happened in its one heading", () => {
    expect(all(markup, "h1").map(({ text }) => text)).toEqual(["Page not found"]);
    expect(markup).toContain("This address does not lead to a page.");
  });

  it("names where the visitor is in the breadcrumb, after a link home", () => {
    const [breadcrumb] = all(markup, "nav");
    expect(breadcrumb.attributes["aria-label"]).toBe("Breadcrumb");
    expect(all(markup, "li").find(({ attributes }) => attributes["aria-current"] === "page")?.text).toBe("/Not found");
  });

  it("offers the player and the documentation, by name", () => {
    const links = all(markup, "a").map(({ attributes, text }) => [attributes.href, text || attributes["aria-label"]]);
    expect(links).toEqual([
      [pages.home.path, "LIGHTBIRD"],
      [pages.home.path, "Open the video player"],
      [pages.docs.path, "Read the documentation"],
    ]);
  });

  it("keeps itself out of search results and lets its links be followed", () => {
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it("has a title of its own, with no template applied to it", () => {
    expect(metadata.title).toEqual({ absolute: "Page not found | LightBird" });
  });
});
