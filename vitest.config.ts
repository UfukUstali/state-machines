import { defineConfig } from "vitest/config";

// Every suite that runs on the root's packages: the library and its component
// in the edge runtime convex-test needs, the lint rules in Node, and each
// example app with its own config. The viewer and the docs site keep their own
// packages, so their tests run from their folders: `npm run test:viewer` and
// `npm run test:site`.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "library",
          include: ["src/client/**/*.test.ts", "src/component/**/*.test.ts"],
          environment: "edge-runtime",
          server: { deps: { inline: ["convex-test"] } },
        },
      },
      "src/eslint/vitest.config.ts",
      "examples/*/vitest.config.ts",
    ],
  },
});
