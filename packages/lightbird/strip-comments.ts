import ts from 'typescript'

/** Comments that a bundler or a tool acts on, and licence notices. */
const KEPT = /[@#]__[A-Z_]+__|webpack[A-Z]\w*:|@vite-ignore|^\/[/*]!|@license|@preserve/

/**
 * Removes the comments of a built JavaScript file, along with the lines they leave empty.
 *
 * Most published files are not minified, and tsup adds comments of its own to all of them.
 * Without this those comments would be published and count against the size budget in
 * scripts/check-core-bundle.js. The file is parsed
 * rather than searched: text that only looks like a comment, in a string, a template or a
 * regular expression, stays as it is.
 */
export function stripComments(code: string): string {
  const file = ts.createSourceFile('chunk.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const comments = new Map<number, number>()

  const visit = (node: ts.Node): void => {
    const children = node.getChildren(file)
    if (children.length > 0) {
      children.forEach(visit)
      return
    }
    // What stands before a token is white space and comments, and nothing else.
    const found = [
      ...(ts.getLeadingCommentRanges(code, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(code, node.pos) ?? []),
    ]
    for (const { pos, end } of found) {
      if (end <= node.getStart(file) && !KEPT.test(code.slice(pos, end))) comments.set(pos, end)
    }
  }
  visit(file)

  let result = ''
  let last = 0
  for (const [pos, end] of [...comments].sort(([a], [b]) => a - b)) {
    const lineStart = code.lastIndexOf('\n', pos - 1) + 1
    const lineEnd = code.indexOf('\n', end)
    const ownLines = !code.slice(lineStart, pos).trim() && lineEnd !== -1 && !code.slice(end, lineEnd).trim()
    result += code.slice(last, ownLines ? Math.max(lineStart, last) : pos)
    // Inside a line the comment may be all that parts two tokens, or ends a statement.
    if (!ownLines) result += code.slice(pos, end).includes('\n') ? '\n' : ' '
    last = ownLines ? lineEnd + 1 : end
  }
  return result + code.slice(last)
}
