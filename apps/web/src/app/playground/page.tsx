import { pageMetadata, pages } from "@/lib/site";
import { DiscoveryLinks } from "@/components/discovery-links";
import { Playground } from "./playground";

export const metadata = pageMetadata(pages.playground);

export default function PlaygroundPage() {
  return (
    <main className="bg-background text-foreground">
      <div className="container mx-auto px-4 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight">Video player integration playground</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Load a video, change the options, and copy a snippet that reproduces exactly what you
            see. Everything runs client-side — your files never leave the browser.
          </p>
        </div>
        <Playground />
        <div className="mt-12 border-t border-border pt-8"><DiscoveryLinks /></div>
      </div>
    </main>
  );
}
