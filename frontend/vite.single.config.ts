import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Single-file build for quick demo sharing (one self-contained HTML).
// Normal multi-file build stays in vite.config.ts for real hosting.
export default defineConfig({
  root: "frontend",
  plugins: [viteSingleFile()],
  build: { outDir: "../dist-single", emptyOutDir: true, assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 100_000 },
});
