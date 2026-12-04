import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: { name: "site", include: ["src/**/*.test.ts", "scripts/**/*.test.ts"], environment: "node" },
});
