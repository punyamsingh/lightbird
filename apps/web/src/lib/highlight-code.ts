export type CodeTokenKind = "comment" | "string" | "keyword" | "tag";
export type CodeToken = { text: string; kind?: CodeTokenKind };

// One alternative per kind, in priority order: a comment hides the quotes inside it,
// and a string hides the slashes of a URL.
const pattern = new RegExp(
  [
    /(\{\/\*[\s\S]*?\*\/\}|<!--[\s\S]*?-->|\/\/[^\n]*)/,
    /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/,
    /\b(import|from|export|default|function|return|const|await|async|declare)\b/,
    /(<\/?[A-Za-z][\w.-]*)/,
  ]
    .map(({ source }) => source)
    .join("|"),
  "g",
);
const kinds: readonly CodeTokenKind[] = ["comment", "string", "keyword", "tag"];

/**
 * Split a JavaScript, JSX or HTML sample into tinted and plain runs. It is a light tint
 * for short samples rather than a parser, and the runs always join back into the input.
 */
export function highlightCode(code: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let end = 0;
  for (const match of code.matchAll(pattern)) {
    if (match.index > end) tokens.push({ text: code.slice(end, match.index) });
    tokens.push({ text: match[0], kind: kinds[match.slice(1).findIndex((group) => group !== undefined)] });
    end = match.index + match[0].length;
  }
  if (end < code.length) tokens.push({ text: code.slice(end) });
  return tokens;
}
