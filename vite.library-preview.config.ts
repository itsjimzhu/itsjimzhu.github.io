// Builds the algorithm screens as a page of their own, for development and browser checks. Never deployed.
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("src/app/library/preview", import.meta.url)),
  base: "./",
  plugins: [react()],
  // Goes to src/app/library/preview/dist, which .gitignore covers.
  build: { outDir: "dist", emptyOutDir: true, target: "esnext" },
});
