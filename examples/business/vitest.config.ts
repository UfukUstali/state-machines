import { defineConfig } from "vitest/config";

// The five scenarios' Convex functions, in the edge runtime convex-test
// needs. The package is the repo root, so Vite may read up to it.
export default defineConfig({
  test: {
    name: "business",
    include: ["convex/**/*.test.ts"],
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
  },
  server: { fs: { allow: ["../.."] } },
});
