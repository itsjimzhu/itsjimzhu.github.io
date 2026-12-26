// Builds the Lab screens with made-up data, for screenshots. Never deployed.
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("src/ui/lab/preview", import.meta.url)),
  base: "./",
  plugins: [react()],
  // Goes to src/ui/lab/preview/dist, which .gitignore covers.
  build: { outDir: "dist", emptyOutDir: true },
});
