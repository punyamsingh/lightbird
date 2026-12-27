import type { GuideQuestion } from "@/content/guides";

/**
 * Questions that each open to their answer, the first one already open. They are native
 * disclosure widgets, so they work from the keyboard and before any script has run.
 */
export function GuideQuestions({ questions }: { questions: readonly GuideQuestion[] }) {
  return (
    <div className="rounded-2xl border border-hairline bg-surface-1/[0.94]">
      {questions.map(({ question, answer }, index) => (
        <details key={question} open={index === 0} className="group border-b border-hairline last:border-b-0">
          {/* The ring is drawn inside the row, so it never crosses the frame or the next question. */}
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-[0.9375rem] px-[1.125rem] py-3.5 text-base font-medium text-white focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
            {question}
            {/* A plus that turns into a cross. The turn is only animated when motion is welcome. */}
            <span
              aria-hidden="true"
              className="font-mono text-link group-open:rotate-45 motion-safe:transition-transform motion-safe:ease-brand motion-safe:[transition-duration:400ms]"
            >
              +
            </span>
          </summary>
          <p className="px-[1.125rem] pb-[1.125rem] text-[0.9375rem] text-subtle">{answer}</p>
        </details>
      ))}
    </div>
  );
}
