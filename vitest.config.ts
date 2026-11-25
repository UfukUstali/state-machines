import { defineConfig } from "vitest/config";

// Every suite, from the root: the library and its component in the edge
// runtime convex-test needs, the lint rules in Node, and each example app
// with its own config.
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
      "site/vitest.config.ts",
      "examples/*/vitest.config.ts",
    ],
  },
});
