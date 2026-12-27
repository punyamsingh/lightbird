import type { Metadata } from "next";
import { ButtonLink } from "@/components/button-link";
import { PageIntro } from "@/components/page-intro";
import { pages } from "@/lib/site";

// A page for an address that does not exist stays out of search results; its links may be followed.
export const metadata: Metadata = {
  title: { absolute: "Page not found | LightBird" },
  robots: { index: false, follow: true },
};

/**
 * What an address that leads nowhere shows. It is a page of the site like any other: the
 * layout gives it the navigation, the background and the footer, and it opens with the same
 * introduction as the other pages, so the visitor has the way back and the two places most
 * people are looking for.
 */
export default function NotFound() {
  return (
    <main id="content" className="min-h-svh bg-veil pb-24 pt-page-top">
      <div className="site-wrap">
        <PageIntro
          label="Not found"
          title="Page not found"
          actions={
            <>
              <ButtonLink href={pages.home.path}>Open the video player</ButtonLink>
              <ButtonLink href={pages.docs.path} variant="ghost">
                Read the documentation
              </ButtonLink>
            </>
          }
        >
          This address does not lead to a page.
        </PageIntro>
      </div>
    </main>
  );
}
