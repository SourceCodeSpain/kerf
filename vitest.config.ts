import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // As in the build (tsup.config.ts): Kerf knows its own version.
  define: { __KERF_VERSION__: JSON.stringify(JSON.parse(readFileSync("package.json", "utf8")).version) },
});
