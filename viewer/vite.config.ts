import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The dev entry (src/main.tsx) reads the kyc manifests from the prototypes'
// data folder for its rules-only route, so the server may read one level up.
export default defineConfig({ plugins: [react()], server: { port: 5191, strictPort: true, fs: { allow: [".."] } } });
