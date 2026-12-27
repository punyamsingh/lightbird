import { About } from "@/components/home/about";
import { FeatureGrid } from "@/components/home/feature-grid";
import { GettingStarted } from "@/components/home/getting-started";
import { HomeStage } from "@/components/home/home-stage";
import { Introduction } from "@/components/home/introduction";
import "@/components/home/home.css";

export default function Home() {
  return (
    <main id="content" className="home-page">
      <HomeStage />
      {/* A veil rather than a solid ground, so the background scene shimmers through the page. */}
      <div className="bg-veil pb-4">
        <Introduction />
        <FeatureGrid />
        <GettingStarted />
        <About />
      </div>
    </main>
  );
}
