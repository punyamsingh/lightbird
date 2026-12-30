/**
 * The built files may only point at files that are published with them. The
 * package once shipped without its FFmpeg worker, which broke the build of
 * every app that imported it.
 *
 * Reads the built `dist/`, like bundle-budget.test.ts.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { resolveWorkerUrls } from '../worker-url';

const { auditPackageFiles, findRelativeReferences } = require('../../../scripts/check-package-files.js') as {
  auditPackageFiles: (packageDir: string) => string[];
  findRelativeReferences: (source: string) => string[];
};

const packageDir = join(__dirname, '..');
const readDist = (file: string) => readFileSync(join(packageDir, 'dist', file), 'utf8');

describe('findRelativeReferences', () => {
  it.each([
    [`new URL("../workers/a.ts", import.meta.url)`, ['../workers/a.ts']],
    [`new URL(\n  './a.js',\n  import.meta.url,\n)`, ['./a.js']],
    [`new URL('a.js?v=1#x', import.meta.url)`, ['a.js']],
    [`new URL("./a.js", document.baseURI)`, ['./a.js']],
    [`import { a } from './a.js'; import './b.js';`, ['./a.js', './b.js']],
    [`await import("./a.js"); require('../b.cjs')`, ['./a.js', '../b.cjs']],
  ])('finds the files in %s', (source, expected) => {
    expect(findRelativeReferences(source)).toEqual(expected);
  });

  it.each([
    `new URL("https://example.com/a.js", import.meta.url)`,
    `new URL("/ffmpeg/a.js", import.meta.url)`,
    `new URL(source, window.location.href)`,
    `import { FFmpeg } from '@ffmpeg/ffmpeg';`,
  ])('ignores %s', (source) => {
    expect(findRelativeReferences(source)).toEqual([]);
  });
});

describe('auditPackageFiles', () => {
  let dir: string;
  const write = (file: string, content: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'package-files-'));
    write('package.json', JSON.stringify({ files: ['dist'] }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('accepts a URL to a published file', () => {
    write('dist/index.js', `new URL('./workers/a.js', import.meta.url)`);
    write('dist/workers/a.js', '');
    expect(auditPackageFiles(dir)).toEqual([]);
  });

  it('reports a URL to a missing file', () => {
    write('dist/react/index.js', `new URL('./workers/a.js', import.meta.url)`);
    write('dist/workers/a.js', '');
    expect(auditPackageFiles(dir)).toEqual([expect.stringContaining('dist/react/index.js points at ./workers/a.js')]);
  });

  it('reports a URL to a file that exists but is not published', () => {
    write('dist/index.js', `new URL('../src/a.ts', import.meta.url)`);
    write('src/a.ts', '');
    expect(auditPackageFiles(dir)).toHaveLength(1);
  });
});

describe('resolveWorkerUrls', () => {
  const source = `new Worker(new URL("./ffmpeg-worker.ts", import.meta.url), { type: "module" })`;

  it.each([
    ['index.js', './workers/ffmpeg-worker.js'],
    ['react/index.js', '../workers/ffmpeg-worker.js'],
    ['workers/create-ffmpeg-worker.js', './ffmpeg-worker.js'],
  ])('points %s at the shipped worker', (file, url) => {
    expect(resolveWorkerUrls(source, file, 'esm'))
      .toBe(`new Worker(new URL("${url}", import.meta.url), { type: "module" })`);
  });

  it.each([
    ['index.cjs', './workers/create-ffmpeg-worker.js'],
    ['react/index.cjs', '../workers/create-ffmpeg-worker.js'],
  ])('starts the worker of %s through the ES module', (file, path) => {
    expect(resolveWorkerUrls(source, file, 'cjs')).toBe(`require("${path}").createFFmpegWorker()`);
  });
});

describe('built @lightbird/core', () => {
  it('only points at files in the package', () => {
    expect(auditPackageFiles(packageDir)).toEqual([]);
  });

  it('holds the media engine and its license', () => {
    expect(readdirSync(join(packageDir, 'dist/engine')).sort())
      .toEqual(['COPYING.LGPLv2.1', 'engine.mjs', 'engine.wasm', 'manifest.json']);
  });

  it('starts the FFmpeg worker from both formats', () => {
    expect(findRelativeReferences(readDist('index.js'))).toContain('./workers/ffmpeg-worker.js');
    expect(findRelativeReferences(readDist('index.cjs'))).toContain('./workers/create-ffmpeg-worker.js');
    expect(readDist('workers/ffmpeg-worker.js')).toMatch(/from ['"]@ffmpeg\/ffmpeg['"]/);
  });
});
