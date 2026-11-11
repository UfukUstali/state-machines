import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The viewer as the library ships it: `@convex-dev/state-machines/viewer`, built from
// src/viewer (the same files the dev app imports) into the package's dist/viewer.
// React and convex stay the app's own (peer dependencies), so they're left out. The CSS
// comes out as dist/viewer/viewer.css, which the app imports once
// (`@convex-dev/state-machines/viewer.css`), so the JS never injects styles of its own.
// `npm run build:viewer` at the repo root runs this and the declarations (tsconfig.lib.json).
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: "../dist/viewer",
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
    cssCodeSplit: false,
    lib: { entry: "src/viewer/index.tsx", formats: ["es"], fileName: () => "index.js", cssFileName: "viewer" },
    rollupOptions: { external: (id) => /^(react|react-dom|convex)(\/|$)/.test(id) },
  },
});
