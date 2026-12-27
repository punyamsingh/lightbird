import { notFound } from "next/navigation";
import { CodeBlock } from "@/components/code-block";
import { GuideHero } from "@/components/guide/guide-hero";
import { GuideQuestions } from "@/components/guide/guide-questions";
import { GuideSection } from "@/components/guide/guide-section";
import { GuideSteps } from "@/components/guide/guide-steps";
import { MoreGuides } from "@/components/guide/more-guides";
import { StructuredData } from "@/components/structured-data";
import { guides } from "@/content/guides";
import { pageMetadata, SITE_URL } from "@/lib/site";
import "./guide.css";

export const dynamicParams = false;
type Props = { params: Promise<{ guide: string }> };

export function generateStaticParams() {
  return guides.map(({ page }) => ({ guide: page.path.slice(1) }));
}
async function getGuide(params: Props["params"]) {
  const { guide: slug } = await params;
  const guide = guides.find(({ page }) => page.path === `/${slug}`);
  if (!guide) notFound();
  return guide;
}
export async function generateMetadata({ params }: Props) {
  return pageMetadata((await getGuide(params)).page);
}

export default async function GuidePage({ params }: Props) {
  const guide = await getGuide(params);
  return (
    <main id="content" className="guide-page">
      <StructuredData data={{
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "LightBird", item: SITE_URL },
          { "@type": "ListItem", position: 2, name: guide.heading, item: new URL(guide.page.path, SITE_URL).toString() },
        ],
      }} />
      <article>
        <GuideHero guide={guide} />
        <div className="bg-veil">
          <div className="site-wrap max-w-[62.5rem]">
            {guide.sections.map(({ heading, steps, paragraphs, sample }) => (
              <GuideSection key={heading} heading={heading}>
                {steps && <GuideSteps steps={steps} />}
                {paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                {sample && (
                  <CodeBlock label={sample.label} copyLabel={`Copy the example from “${heading}”`}>
                    {sample.code}
                  </CodeBlock>
                )}
              </GuideSection>
            ))}
            <GuideSection heading="Common questions">
              <GuideQuestions questions={guide.questions} />
            </GuideSection>
          </div>
        </div>
      </article>
      <div className="bg-veil pb-24">
        <MoreGuides current={guide} />
      </div>
    </main>
  );
}
