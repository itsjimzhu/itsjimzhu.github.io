import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import app from "./package.json" with { type: "json" };

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("base64");

/** Starts `sw.js` from both pages, and gives it the list of built files. Only in a build. */
const offline: Plugin = {
  name: "offline",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "script",
      // After loading, so that storing the files does not slow down the first visit.
      children: 'navigator.serviceWorker && addEventListener("load", () => navigator.serviceWorker.register("./sw.js"));',
      injectTo: "body",
    },
  ],
  writeBundle({ dir }) {
    const paths = readdirSync(dir!, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile() && file.name !== "sw.js")
      .map((file) => `${file.parentPath}/${file.name}`.slice(dir!.length + 1))
      .sort();
    const files = JSON.stringify(Object.fromEntries(paths.map((path) => [path, `sha256-${sha256(readFileSync(`${dir}/${path}`))}`])));
    const worker = readFileSync(`${dir}/sw.js`, "utf8").replace('"__FILES__"', files).replace("__VERSION__", sha256(files));
    writeFileSync(`${dir}/sw.js`, worker);
  },
};

export default defineConfig({
  // A relative base works at any GitHub Pages path, whatever the repo is called.
  base: "./",
  plugins: [react(), offline],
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
