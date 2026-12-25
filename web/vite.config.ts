import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The BFF serves /api; in development Vite forwards it there.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8080" },
  },
  build: { outDir: "dist", sourcemap: true },
  test: {
    name: "web",
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    css: false,
    // Transforming Strato takes most of a run; keep the result between runs.
    fsModuleCache: true,
    // Strato's ESM imports its own .css files; let Vite transform them instead of Node loading them.
    server: { deps: { inline: [/@dynatrace\/strato-/] } },
  },
});
