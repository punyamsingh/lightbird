/**
 * A shell command after its prompt. The element around it sets the type and decides whether a
 * long command wraps or scrolls. The prompt is decoration: it is not read out, it is not
 * selected with the command, and it stays outside the `<code>` element, whose text is the
 * command alone.
 */
export function ShellCommand({ children }: { children: string }) {
  return (
    <>
      <span aria-hidden="true" className="select-none text-link">
        ${" "}
      </span>
      <code>{children}</code>
    </>
  );
}
