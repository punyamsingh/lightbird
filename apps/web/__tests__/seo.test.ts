import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { guides } from '../src/content/guides';
import { isPreviewDeployment, NPM_URL, packageNames, packageUrl, pageMetadata, pages, projectStructuredData, publicPages, REPOSITORY_URL, serializeStructuredData, SITE_SUMMARY, SITE_URL } from '../src/lib/site';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';

describe('search discovery configuration', () => {
  it('publishes a canonical sitemap with no duplicate or invented modification dates', () => {
    const entries = sitemap();
    expect(entries.map(entry => entry.url)).toEqual([
      `${SITE_URL}/`, `${SITE_URL}/docs`, `${SITE_URL}/playground`,
      `${SITE_URL}/mkv-player`, `${SITE_URL}/hls-player`,
      `${SITE_URL}/react-video-player`, `${SITE_URL}/web-component-video-player`,
    ]);
    expect(entries.every(entry => !entry.lastModified)).toBe(true);
  });
  it('gives the docs their own canonical and social URL rather than inheriting the home page', () => {
    const metadata = pageMetadata(pages.docs);
    expect(metadata.alternates?.canonical).toBe(`${SITE_URL}/docs`);
    expect(metadata.openGraph).toMatchObject({ url: `${SITE_URL}/docs`, title: pages.docs.title });
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', title: pages.docs.title });
  });
  it('keeps every focused guide discoverable with distinct page metadata', () => {
    const guidePaths = guides.map(guide => guide.page.path);
    expect(new Set(guidePaths).size).toBe(4);
    expect(publicPages.filter(page => !['/', '/docs', '/playground'].includes(page.path)).map(page => page.path)).toEqual(guidePaths);
    expect(new Set(publicPages.map(page => page.title)).size).toBe(publicPages.length);
    expect(new Set(publicPages.map(page => page.description)).size).toBe(publicPages.length);
  });
  it('gives every page a distinct short name and files it under watching or building', () => {
    expect(new Set(publicPages.map(page => page.label)).size).toBe(publicPages.length);
    expect(publicPages.every(page => page.label.length > 0 && page.label.length < page.title.length)).toBe(true);
    expect(publicPages.filter(page => page.section === 'watch').map(page => page.path)).toEqual(['/', '/mkv-player', '/hls-player']);
    expect(publicPages.filter(page => page.section === 'build').map(page => page.path)).toEqual(['/docs', '/playground', '/react-video-player', '/web-component-video-player']);
  });
  it('describes the project to search engines with the summary and profiles the site links to', () => {
    const [website, application] = projectStructuredData['@graph'];
    expect(website).toMatchObject({ '@type': 'WebSite', description: SITE_SUMMARY });
    expect(application).toMatchObject({ '@type': 'SoftwareApplication', sameAs: expect.arrayContaining([REPOSITORY_URL, NPM_URL]) });
    expect(NPM_URL).toBe('https://www.npmjs.com/package/@lightbird/core');
    expect(application.sameAs).toEqual([
      REPOSITORY_URL,
      'https://www.npmjs.com/package/@lightbird/core',
      'https://www.npmjs.com/package/@lightbird/player-react',
      'https://www.npmjs.com/package/@lightbird/player',
    ]);
  });
  it('links to no npm package other than the ones this repository publishes', () => {
    const packages = join(__dirname, '../../../packages');
    const published = readdirSync(packages).map(directory => (JSON.parse(readFileSync(join(packages, directory, 'package.json'), 'utf8')) as { name: string }).name);
    // An npm address is made from one of these names and from nothing else.
    expect([...packageNames].sort()).toEqual([...published].sort());
    expect(packageNames.map(name => packageUrl(name))).toEqual(packageNames.map(name => `https://www.npmjs.com/package/${name}`));
    // No other file writes an address of its own.
    const source = join(__dirname, '../src');
    const writers = readdirSync(source, { recursive: true, encoding: 'utf8' })
      .filter(file => /\.tsx?$/.test(file))
      .filter(file => readFileSync(join(source, file), 'utf8').includes('npmjs.com'));
    expect(writers.map(file => file.replace(/\\/g, '/'))).toEqual(['lib/site.ts']);
  });
  it.each(['preview', 'development'])('blocks the %s deployment from crawling', environment => {
    const previous = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = environment;
    try {
      expect(isPreviewDeployment()).toBe(true);
      expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
    } finally {
      if (previous === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = previous;
    }
  });
  it('allows production crawling and advertises the production sitemap', () => {
    expect(isPreviewDeployment('production')).toBe(false);
    expect(isPreviewDeployment('')).toBe(false);
    const previous = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = 'production';
    try { expect(robots()).toMatchObject({ rules: { allow: '/', disallow: '/api/' }, sitemap: `${SITE_URL}/sitemap.xml` }); }
    finally {
      if (previous === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = previous;
    }
  });
  it('prevents structured data from terminating its containing script', () => {
    const data = { text: '</script><script>alert(1)</script>' };
    const serialized = serializeStructuredData(data);
    expect(serialized).not.toContain('<');
    expect(JSON.parse(serialized)).toEqual(data);
  });
});
