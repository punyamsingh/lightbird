import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startWorker } from '../embed/start-worker';

const root = join(__dirname, '..');

describe('startWorker', () => {
  const started = jest.fn();
  const blobs: Blob[] = [];
  beforeAll(() => {
    Object.assign(globalThis, {
      Worker: class { constructor(url: URL | string, options: WorkerOptions) { started(String(url), options); } },
    });
    URL.createObjectURL = blob => `blob:${blobs.push(blob as Blob)}`;
  });
  beforeEach(() => { started.mockClear(); blobs.length = 0; });

  it('starts a worker of the page itself directly', () => {
    startWorker(new URL('/player/engine-worker.js', location.href));
    expect(started).toHaveBeenCalledWith(`${location.origin}/player/engine-worker.js`, { type: 'module' });
    expect(blobs).toHaveLength(0);
  });

  it('starts one from another origin through a script that imports it, made once', async () => {
    const url = new URL('https://cdn.example.com/engine-worker.js');
    startWorker(url);
    startWorker(url);
    expect(started.mock.calls).toEqual([['blob:1', { type: 'module' }], ['blob:1', { type: 'module' }]]);
    const text = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blobs[0]);
    });
    expect(text).toBe('import "https://cdn.example.com/engine-worker.js";');
  });
});

describe('the custom elements manifest', () => {
  // An ES module that loads TypeScript, so it runs in Node itself.
  const manifest = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    "const { describeElement } = await import('./element-metadata.mjs'); console.log(JSON.stringify(describeElement()))"],
  { cwd: root, encoding: 'utf8' }));
  const [element] = manifest.modules[0].declarations;

  it('describes the element as it is in the code', () => {
    expect(element).toMatchObject({ kind: 'class', customElement: true, tagName: 'lightbird-player', name: 'LightBirdPlayerElement' });
    const field = (name: string) => element.members.find((member: { name: string }) => member.name === name);
    expect(field('mediaId')).toMatchObject({ kind: 'field', type: { text: 'string' }, attribute: 'media-id' });
    expect(field('duration')).toMatchObject({ readonly: true, type: { text: 'number' } });
    expect(field('play')).toMatchObject({ kind: 'method', return: { type: { text: 'Promise<void>' } } });
    expect(field('shadow')).toBeUndefined();
    expect(element.attributes.find(({ name }: { name: string }) => name === 'asset-base')).toMatchObject({ fieldName: 'assetBase' });
    expect(element.cssParts.map(({ name }: { name: string }) => name)).toEqual([
      'video', 'controls', 'button', 'previous-button', 'play-button', 'next-button', 'volume-button', 'live-button', 'audio-button', 'quality-button',
      'subtitles-button', 'pip-button', 'settings-button', 'playlist-button', 'fullscreen-button', 'timeline', 'volume', 'time', 'menu',
      'loading', 'spinner', 'cancel', 'error', 'retry', 'notice',
    ]);
    expect(element.slots.map(({ name }: { name: string }) => name)).toEqual(expect.arrayContaining(['loading', 'error', 'icon-play', 'icon-exit-fullscreen']));
    expect(element.events.map(({ name }: { name: string }) => name)).toEqual(expect.arrayContaining(['loadstatechange', 'fullscreenrequest']));
  });

  it('has every attribute that the README lists', () => {
    const readme = readFileSync(join(root, 'README.md'), 'utf8').split('\n## ').find(section => section.startsWith('Attributes'))!;
    const listed = [...readme.matchAll(/^\| `([a-z-]+)`([^|]*)\| /gm)]
      .filter(([, , note]) => !note.includes('property only')).map(([, name]) => name);
    expect(element.attributes.map(({ name }: { name: string }) => name).sort()).toEqual(listed.sort());
  });

  it('has every part, property and slot that the README lists', () => {
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    const styling = readme.slice(readme.indexOf('## Styling'), readme.indexOf('## Framework examples'));
    for (const kind of ['cssParts', 'cssProperties', 'slots'] as const)
      for (const { name } of element[kind]) expect(styling).toContain(`\`${name}\``);
  });
});

it('names one exact version in the CDN addresses of the docs, which the release updates', () => {
  // Not compared with the package: another release can land while a branch is open.
  const repository = join(root, '../..');
  const script = readFileSync(join(repository, 'scripts/update-versions.sh'), 'utf8');
  const { plugins } = JSON.parse(readFileSync(join(repository, '.releaserc.json'), 'utf8'));
  const committed = plugins.flatMap((plugin: [string, { assets?: string[] }] | string) => Array.isArray(plugin) ? plugin[1].assets ?? [] : []);
  const versions = ['README.md', 'examples/script-tag.html', 'examples/custom-ui.html'].flatMap(file => {
    const path = `packages/web-component/${file}`;
    expect(script).toContain(`'${path}'`);
    expect(committed).toContain(path);
    const found = [...readFileSync(join(root, file), 'utf8').matchAll(/npm\/@lightbird\/player@([^/]+)\//g)].map(([, version]) => version);
    expect(found).not.toHaveLength(0);
    return found;
  });
  expect(new Set(versions).size).toBe(1);
  expect(versions[0]).toMatch(/^\d+\.\d+\.\d+$/);
});
