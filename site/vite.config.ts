import mdx from "@mdx-js/rollup";
import rehypeShiki from "@shikijs/rehype";
import react from "@vitejs/plugin-react";
import remarkGfm from "remark-gfm";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import chalk from "./chalk-theme.json";
import { rehypeCodeFileName } from "./src/codeFileName";

// The docs site. Its diagrams are the real viewer, imported from ../viewer's
// source, so React and Convex are pinned to this folder's copies (one React).
export default defineConfig({
  plugins: [
    { enforce: "pre", ...mdx({ remarkPlugins: [remarkGfm], rehypePlugins: [[rehypeShiki, { theme: chalk as never }], rehypeCodeFileName] }) },
    react({ include: /\.(mdx|tsx?)$/ }),
  ],
  resolve: {
    alias: { "@viewer": fileURLToPath(new URL("../viewer/src/viewer", import.meta.url)), "@lib": fileURLToPath(new URL("../src/client", import.meta.url)) },
    dedupe: ["react", "react-dom", "convex"],
  },
  server: { port: 5193, strictPort: true, fs: { allow: [".."] } },
});
