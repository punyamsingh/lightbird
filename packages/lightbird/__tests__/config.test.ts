import { configureLightBird, getAssetBase, getConfig } from '../src/config';

afterEach(() => configureLightBird({ assetBase: undefined, ffmpegCDN: undefined }));

it.each([
  [undefined, 'http://localhost/ffmpeg'],
  ['/player/1.2.3/', 'http://localhost/player/1.2.3'],
  ['player', 'http://localhost/player'],
  ['https://cdn.example/player', 'https://cdn.example/player'],
])('resolves the asset folder %s to %s', (assetBase, expected) => {
  configureLightBird({ assetBase });
  expect(getAssetBase()).toBe(expected);
});

it('keeps the options that a later call leaves out', () => {
  configureLightBird({ assetBase: '/player' });
  configureLightBird({ ffmpegCDN: '/core' });
  expect(getConfig()).toEqual({ assetBase: '/player', ffmpegCDN: '/core' });
});

// The package is built once for each entry point, so the React hooks have a module of their own.
it('is shared by every copy of the module', () => {
  configureLightBird({ assetBase: '/player' });
  jest.isolateModules(() => {
    const copy = require('../src/config') as typeof import('../src/config');
    expect(copy.getConfig).not.toBe(getConfig);
    expect(copy.getAssetBase()).toBe('http://localhost/player');
  });
});
