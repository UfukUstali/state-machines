import { defineConfig } from "vitest/config";

// The tea shop's functions, in the edge runtime convex-test needs.
export default defineConfig({
  test: {
    name: "tea",
    include: ["convex/**/*.test.ts"],
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
  },
});
