import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import app from "./package.json" with { type: "json" };

export default defineConfig({
  // A relative base works at any GitHub Pages path, whatever the repo is called.
  base: "./",
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(app.version) },
  build: {
    rolldownOptions: { input: ["index.html", "mollerz.html"] },
    // The code that Vite adds to preload what an import needs uses `document`. The solver of
    // `cubing` imports its parts inside a worker, where there is none, so it would not start.
    modulePreload: { resolveDependencies: (_file, needs, { hostType }) => (hostType === "js" ? [] : needs) },
  },
  test: {
    // Node cannot load this library directly: it uses named imports from a CommonJS package.
    server: { deps: { inline: ["smartcube-web-bluetooth"] } },
  },
});
