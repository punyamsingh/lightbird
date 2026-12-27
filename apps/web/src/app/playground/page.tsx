import { PageIntro } from "@/components/page-intro";
import { TargetProvider } from "@/components/playground/target";
import { TargetSwitch } from "@/components/playground/target-switch";
import { Workbench } from "@/components/playground/workbench";
import { pageMetadata, pages } from "@/lib/site";

export const metadata = pageMetadata(pages.playground);

export default function PlaygroundPage() {
  return (
    // The veil, not a solid ground: the background scene stays faintly visible behind the page.
    <main id="content" className="min-h-svh bg-veil pb-24 pt-page-top">
      <div className="site-wrap">
        <TargetProvider>
          <PageIntro
            label={pages.playground.label}
            title="Video player integration playground"
            aside={<TargetSwitch />}
          >
            Load a video, change the options, and copy a snippet that reproduces exactly what you see.
            Everything runs client-side — your files never leave the browser.
          </PageIntro>
          <Workbench />
        </TargetProvider>
      </div>
    </main>
  );
}
