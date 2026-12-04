import { defineConfig } from "vitest/config";

// The viewer's own tests, in Node: the layout's numbers, and that src/data holds the examples' rules as they are.
// `npm test` here, on its own.
export default defineConfig({ test: { include: ["src/**/*.test.ts", "scripts/**/*.test.ts"], environment: "node" } });
