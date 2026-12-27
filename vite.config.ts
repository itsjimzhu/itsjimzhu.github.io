import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import app from "./package.json" with { type: "json" };

export default defineConfig({
  // A relative base works at any GitHub Pages path, whatever the repo is called.
  base: "./",
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(app.version) },
  build: {
    rolldownOptions: {
      input: ["index.html", "mollerz.html"],
      // What the solver of `cubing` shares with the app gets a file of its own. Otherwise it would be
      // in the app's, and the solver's worker would start the whole app, which fails without a page.
      output: { codeSplitting: { groups: [{ name: "cubing", test: /node_modules[\\/]cubing[\\/].*[\\/]chunk-|preload-helper/ }] } },
    },
    // The code that Vite adds to preload what an import needs uses `document`. The solver of
    // `cubing` imports its parts inside a worker, where there is none, so it would not start.
    modulePreload: { resolveDependencies: (_file, needs, { hostType }) => (hostType === "js" ? [] : needs) },
  },
  test: {
    // Node cannot load this library directly: it uses named imports from a CommonJS package.
    server: { deps: { inline: ["smartcube-web-bluetooth"] } },
  },
});
