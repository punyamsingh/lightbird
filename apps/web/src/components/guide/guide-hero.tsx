import { ButtonLink } from "@/components/button-link";
import { ArrowRightIcon } from "@/components/icons";
import { PageIntro } from "@/components/page-intro";
import type { Guide } from "@/content/guides";
import { GuideMark } from "./guide-mark";

/*
 * The hero changes layout at 45em, which is 720px at the usual text size. The breakpoint is in
 * em so that it follows the reader's text size as it follows page zoom: with text twice as
 * large, the title and the mark only share a row from 1440px.
 */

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
              <ArrowRightIcon size={16} />
            </ButtonLink>
          }
          aside={<GuideMark />}
          // A guide is a landing page: its title and introduction are set a size up, as display type.
          size="display"
          className="[@media(min-width:45em)]:flex-nowrap"
        >
          {intro}
        </PageIntro>
      </div>
    </div>
  );
}
