import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

// Kerf knows its own version, for themes and templates that say which Kerf they need.
const define = { __KERF_VERSION__: JSON.stringify(JSON.parse(readFileSync("package.json", "utf8")).version) };

export default defineConfig([
  {
    entry: { index: "src/index.ts", vite: "src/vite.ts", astro: "src/astro.ts", "cli/index": "src/cli/index.ts" },
    format: ["esm"],
    dts: true,
    target: "node20",
    define,
  },
  // In the browser: import "@kerfcss/kerf/tabs" in a bundled app.
  {
    entry: { tabs: "src/runtime/auto.ts" },
    format: ["esm"],
    dts: true,
    target: "es2020",
    platform: "browser",
  },
  // Next.js and PostCSS load plugins with require() as well as import.
  {
    entry: { next: "src/next.ts", postcss: "src/postcss.ts", loader: "src/loader.ts" },
    format: ["esm", "cjs"],
    dts: true,
    target: "node20",
    define,
    splitting: false,
    // parse5 and entities ship ESM only: bundle them so require() works on every Node 20.
    noExternal: ["parse5", "entities"],
    // require() gives the function itself, as Next.js and PostCSS expect.
    footer: ({ format }) =>
      format === "cjs" ? { js: "module.exports = Object.assign(module.exports.default, module.exports);" } : {},
  },
]);
