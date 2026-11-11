import { defineConfig } from "vitest/config";

// The viewer's own tests: the layout's numbers, in Node. `npm test` here, on its own.
export default defineConfig({ test: { include: ["src/**/*.test.ts"], environment: "node" } });
