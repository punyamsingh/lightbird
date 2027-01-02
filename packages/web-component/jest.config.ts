import type { Config } from 'jest';

const config: Config = {
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/__tests__'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: 'tsconfig.json',
      diagnostics: { ignoreDiagnostics: [1343] },
      astTransformers: {
        before: [{
          path: 'ts-jest-mock-import-meta',
          options: { metaObjectReplacement: { url: 'file:///test' } },
        }],
      },
    }],
  },
  moduleNameMapper: {
    // The element lazy-imports core; tests run against an isolated mock.
    '^@lightbird/core$': '<rootDir>/__mocks__/lightbird-core.ts',
    // From source: Jest cannot run the chunks that the built file loads on demand.
    '^@lightbird/core/captions$': '<rootDir>/../lightbird/src/captions.ts',
    '^@lightbird/core/source$': '<rootDir>/../lightbird/src/source.ts',
    '^@lightbird/core/diagnostics$': '<rootDir>/../lightbird/src/diagnostics.ts',
    '^@lightbird/core/fullscreen$': '<rootDir>/../lightbird/src/fullscreen.ts',
    '^@lightbird/core/load-state$': '<rootDir>/../lightbird/src/load-state.ts',
  },
  setupFilesAfterEnv: ['../../jest.setup.ts'],
};

export default config;
