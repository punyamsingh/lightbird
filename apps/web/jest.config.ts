import type { Config } from "jest";

/**
 * The web app's tests, compiled by ts-jest. They run in Node unless a file asks for jsdom
 * with a `@jest-environment jsdom` comment: pure modules are called directly, pages and
 * components are rendered to the markup the server sends, and interactive components are
 * run in a document. No Next.js runtime is involved, so a test stands in for `next/link`,
 * `next/image` or `next/navigation` where a component needs one. The helpers the tests
 * share are in test-utils/.
 */
const config: Config = {
  testEnvironment: "node",
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  roots: ["<rootDir>/__tests__"],
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: {
          jsx: "react-jsx",
          module: "commonjs",
          esModuleInterop: true,
          isolatedModules: true,
        },
      },
    ],
  },
};

export default config;
