"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { pages, REPOSITORY_URL } from "@/lib/site";

const links = [
  { href: pages.home.path, label: "Player" },
  { href: pages.playground.path, label: "Playground" },
  { href: pages.docs.path, label: "Docs" },
];

export function SiteHeader() {
  const pathname = usePathname();
  const pageLinks = links.map(({ href, label }) => (
    <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
      {label}
    </Link>
  ));

  return (
    <header className="site-header relative z-30 flex items-center justify-between gap-3 border-b border-border bg-background">
      <Link
        href={pages.home.path}
        aria-label="LightBird home"
        className="inline-flex min-w-0 items-center gap-1.5 font-headline text-base font-black tracking-widest text-accent sm:text-xl"
      >
        <Image src="/lightbird-logo.png" alt="" width={40} height={40} unoptimized className="size-[2em] shrink-0" />
        <span className="truncate">LIGHTBIRD</span>
      </Link>
      <nav
        aria-label="Main navigation"
        className="hidden shrink-0 items-center gap-5 text-sm text-muted-foreground [@container_site-header_(min-width:37rem)]:flex [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:transition-colors [&_a:hover]:text-foreground [&_a[aria-current=page]]:text-foreground"
      >
        {pageLinks}
        <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" aria-label="GitHub repository">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 .5C5.37.5 0 5.78 0 12.29c0 5.21 3.44 9.63 8.21 11.19.6.11.82-.25.82-.56 0-.28-.01-1.02-.02-2-3.34.71-4.04-1.58-4.04-1.58-.55-1.36-1.33-1.73-1.33-1.73-1.09-.72.08-.71.08-.71 1.2.08 1.84 1.21 1.84 1.21 1.07 1.79 2.81 1.27 3.5.97.11-.76.42-1.27.76-1.56-2.67-.29-5.47-1.31-5.47-5.84 0-1.29.47-2.34 1.24-3.17-.12-.29-.54-1.48.12-3.09 0 0 1.01-.32 3.3 1.21a11.6 11.6 0 0 1 3-.39c1.02 0 2.05.13 3 .39 2.29-1.53 3.3-1.21 3.3-1.21.66 1.61.24 2.8.12 3.09.77.83 1.24 1.88 1.24 3.17 0 4.54-2.81 5.55-5.49 5.84.43.37.81 1.1.81 2.22 0 1.6-.01 2.89-.01 3.29 0 .31.22.68.83.56C20.56 21.91 24 17.5 24 12.29 24 5.78 18.63.5 12 .5z" />
          </svg>
        </a>
      </nav>
      <details key={pathname} className="relative shrink-0 [@container_site-header_(min-width:37rem)]:hidden">
        <summary className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border border-border px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
          Menu
        </summary>
        <nav
          aria-label="Mobile navigation"
          className="absolute right-0 top-full mt-2 w-48 max-w-[calc(100vw-var(--site-header-padding-left)-var(--site-header-padding-right))] rounded-lg border border-border bg-card p-2 shadow-xl [&_a]:flex [&_a]:min-h-11 [&_a]:items-center [&_a]:rounded [&_a]:px-3 [&_a:hover]:bg-muted [&_a[aria-current=page]]:bg-muted"
        >
          {pageLinks}
          <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
        </nav>
      </details>
    </header>
  );
}
