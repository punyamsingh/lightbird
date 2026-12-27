// Helpers for the tests that read the markup the server sends for a page or a component: what
// a crawler, or a browser that has not run any script yet, receives. The markup comes from
// React, so it is regular enough to read with patterns: attributes are always double-quoted.

/** An element found in the markup. */
export type Found = {
  /** Its attributes, by name. An attribute without a value is the empty string. */
  attributes: Record<string, string>;
  /** The markup inside it. */
  inner: string;
  /** The text inside it, as a reader gets it: without the tags, entities decoded. */
  text: string;
};

/** Turn the character references React writes back into the characters they stand for. */
export const decode = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

/** The attributes written in an opening tag, by name. */
export const attributesOf = (source: string): Record<string, string> =>
  Object.fromEntries([...source.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map(([, name, value = ""]) => [name, decode(value)]));

/**
 * Every `tag` element in the markup. An element that holds others of its own kind ends at the
 * first closing tag: read those with `opening`.
 */
export function all(markup: string, tag: string): Found[] {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "g");
  return [...markup.matchAll(pattern)].map(([, attributes, inner]) => ({
    attributes: attributesOf(attributes),
    inner,
    text: decode(inner.replace(/<[^>]+>/g, "")),
  }));
}

/** The attributes of every opening `tag`, for elements that hold others of their own kind. */
export const opening = (markup: string, tag: string) =>
  [...markup.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, "g"))].map(([, attributes]) => attributesOf(attributes));

/** The text of the markup on one line, with a space where each tag was. */
export const textOf = (markup: string) => decode(markup.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
