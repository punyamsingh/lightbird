import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Orbitron } from "next/font/google";
import "./globals.css";
import "../../../../packages/ui/src/styles/responsive.css";
// The pages' own stylesheets load here too. Each scopes its rules to its page, and a stylesheet
// that belongs to a route is preloaded with every prefetch of that route and then goes unused.
import "@/components/home/home.css";
import "./docs/docs.css";
import { BackgroundScene } from "@/components/background-scene";
import { CardSpotlight } from "@/components/card-spotlight";
import { FileDropGuard } from "@/components/file-drop-guard";
import { HistorySync } from "@/components/history-sync";
import { PlayerAssets } from "@/components/player-assets";
import { SiteFooter } from "@/components/site-footer";
import { SiteNav } from "@/components/site-nav";
import { StructuredData } from "@/components/structured-data";
import { isPreviewDeployment, pageMetadata, pages, projectStructuredData, SITE_URL } from "@/lib/site";
import { Toaster, FeatureFlagsProvider } from "@lightbird/player-react";

// Self-hosted at build time, so the cross-origin isolation headers never meet a font request.
const geist = Geist({ subsets: ["latin"], display: "swap", variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], display: "swap", variable: "--font-geist-mono" });
// Only the wordmark is set in Orbitron, always at its heaviest weight.
const orbitron = Orbitron({ subsets: ["latin"], weight: "900", display: "swap", variable: "--font-orbitron" });

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  colorScheme: "dark",
  themeColor: "#07090C",
};

export const metadata: Metadata = {
  ...pageMetadata(pages.home),
  metadataBase: new URL(SITE_URL),
  applicationName: "LightBird",
  robots: isPreviewDeployment() ? { index: false, follow: false } : { index: true, follow: true },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // data-scroll-behavior lets the router skip the smooth scroll when the page changes.
    <html
      lang="en"
      className={`${geist.variable} ${geistMono.variable} ${orbitron.variable} dark`}
      data-scroll-behavior="smooth"
    >
      <body className="min-h-dvh font-sans antialiased">
        <StructuredData data={projectStructuredData} />
        <FeatureFlagsProvider>
          <a href="#content" className="skip-link">
            Skip to content
          </a>
          <BackgroundScene />
          <SiteNav />
          {/* Lifts the pages and the footer above the background scene. */}
          <div className="relative z-[1]">
            {children}
            <SiteFooter />
          </div>
          <CardSpotlight />
          <FileDropGuard />
          <HistorySync />
          <PlayerAssets />
          <Toaster />
        </FeatureFlagsProvider>
      </body>
    </html>
  );
}
