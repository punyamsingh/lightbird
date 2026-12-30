import { readFileSync } from 'fs';
import { join } from 'path';
import { resolveWorkerUrls } from '../../worker-url';

const source = readFileSync(join(__dirname, '../../src/workers/create-engine-worker.ts'), 'utf8');

describe('the media engine worker', () => {
  it('starts from its own file in ES modules', () => {
    expect(resolveWorkerUrls(source, 'react/index.js', 'esm'))
      .toContain('new Worker(new URL("../workers/engine-worker.js", import.meta.url), { type: "module" })');
  });

  it('starts from its own module in CommonJS', () => {
    expect(resolveWorkerUrls(source, 'index.cjs', 'cjs'))
      .toContain('require("./workers/create-engine-worker.js").createEngineWorker()');
  });
});
