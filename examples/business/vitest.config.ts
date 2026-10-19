import { defineConfig } from "vitest/config";

// The five scenarios' Convex functions, in the edge runtime convex-test
// needs. The library and its machineHistory component are the root's, so
// Vite may read up to the repo root.
export default defineConfig({
  test: {
    include: ["convex/**/*.test.ts"],
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
  },
  server: { fs: { allow: ["../.."] } },
});
