import { ButtonLink } from "@/components/button-link";
import { LightBirdLogo } from "@/components/lightbird-logo";
import { PageIntro } from "@/components/page-intro";
import type { Guide } from "@/content/guides";

/*
 * The hero changes layout at 45em, which is 720px at the usual text size. The breakpoint is in
 * em so that it follows the reader's text size as it follows page zoom: with text twice as
 * large, the title and the mark only share a row from 1440px.
 */

/**
 * The glowing mark of a guide. From 45em it is centred in a column beside the text, the two
 * sharing the row 1 to 0.7; on a narrower screen it sits above the text, and is left out where
 * that would push the title off a short one. The square around it is what the background scene
 * keeps its icons clear of, so it stays still while the mark drifts.
 */
function GuideMark() {
  return (
    // The column's minimum is in pixels, like the mark: a minimum that grew with the text would take the row from the title.
    <div
      aria-hidden="true"
      className="order-first mb-14 mt-6 flex w-full shrink-0 justify-center self-center [@media(max-width:44.99em)_and_(max-height:37.49em)]:hidden [@media(min-width:45em)]:order-none [@media(min-width:45em)]:my-0 [@media(min-width:45em)]:w-auto [@media(min-width:45em)]:min-w-[240px] [@media(min-width:45em)]:basis-[calc((100%-2.5rem)*0.7/1.7)]"
    >
      {/* In pixels, like the mark inside it: decoration does not grow with the reader's text size. */}
      <span data-scene-keeper className="grid size-[96px] place-items-center">
        <LightBirdLogo size={84} priority className="guide-mark [filter:drop-shadow(0_0_30px_hsl(var(--brand)/0.6))]" />
      </span>
    </div>
  );
}

/**
 * The opening of a guide. The introduction is body text, so it never sits straight on the
 * background scene: a veil as black as the scene lies under the text column and clears before
 * it reaches the mark, which leaves the hero black and the icons free to gather round the mark.
 */
export function GuideHero({ guide }: { guide: Guide }) {
  const { page, audience, heading, intro, action } = guide;
  return (
    <div className="border-b border-hairline bg-black/80 [@media(min-width:45em)]:bg-transparent [@media(min-width:45em)]:bg-gradient-to-r [@media(min-width:45em)]:from-black/80 [@media(min-width:45em)]:from-[58%] [@media(min-width:45em)]:to-[70%]">
      <div className="site-wrap pb-[5.5rem] pt-page-top">
        <PageIntro
          label={page.label}
          eyebrow={audience}
          title={heading}
          actions={
            <ButtonLink href={action.href}>
              {action.label}
              <span aria-hidden="true">→</span>
            </ButtonLink>
          }
          aside={<GuideMark />}
          // A guide is a landing page: its title and introduction are set a size up, as display type.
          className="[&_h1+p]:mt-[1.375rem] [&_h1+p]:text-[1.125rem] [&_h1]:max-w-[38.75rem] [&_h1]:text-[length:clamp(2.375rem,5vw,3.875rem)] [@media(min-width:45em)]:flex-nowrap"
        >
          {intro}
        </PageIntro>
      </div>
    </div>
  );
}
