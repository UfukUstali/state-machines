import { defineConfig } from "vitest/config";

// Let's Build It's functions, in the edge runtime convex-test needs.
export default defineConfig({
  test: {
    name: "lets-build-it",
    include: ["convex/**/*.test.ts"],
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
  },
});
