/** Numbered steps, each with a two-digit counter in the mono face. */
export function GuideSteps({ steps }: { steps: readonly string[] }) {
  return (
    // The counters are drawn here and hidden from assistive technology, which reads the position
    // from the list. Safari only keeps the list role of a list without markers when it is spelled out.
    <ol role="list" className="text-foreground">
      {steps.map((step, index) => (
        <li key={step} className="flex gap-4 border-b border-hairline py-4 first:pt-0 last:border-b-0">
          <span aria-hidden="true" className="shrink-0 font-mono text-xs leading-[1.625rem] text-link">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span className="min-w-0">{step}</span>
        </li>
      ))}
    </ol>
  );
}
