import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", vite: "src/vite.ts", "cli/index": "src/cli/index.ts" },
  format: ["esm"],
  dts: true,
  clean: true,
  target: "node20",
});
