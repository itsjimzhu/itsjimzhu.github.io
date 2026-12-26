import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import app from "./package.json" with { type: "json" };

export default defineConfig({
  // A relative base works at any GitHub Pages path, whatever the repo is called.
  base: "./",
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(app.version) },
  build: { rolldownOptions: { input: ["index.html", "mollerz.html"] } },
  test: {
    // Node cannot load this library directly: it uses named imports from a CommonJS package.
    server: { deps: { inline: ["smartcube-web-bluetooth"] } },
  },
});
