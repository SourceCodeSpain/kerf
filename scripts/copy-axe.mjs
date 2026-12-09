// Copies axe-core's axe.min.js (MPL-2.0, unchanged) and its licence into
// dist/studio, for Kerf Studio. Run by "npm run build" after tsup.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const root = join(import.meta.dirname, "..");
const axe = dirname(require.resolve("axe-core/package.json"));
const out = join(root, "dist", "studio");
mkdirSync(out, { recursive: true });
copyFileSync(join(axe, "axe.min.js"), join(out, "axe.min.js"));
copyFileSync(join(axe, "LICENSE"), join(out, "axe-core-LICENSE.txt"));
copyFileSync(join(axe, "LICENSE-3RD-PARTY.txt"), join(out, "axe-core-LICENSE-3RD-PARTY.txt"));
console.log(`✓ dist/studio/axe.min.js (axe-core ${require("axe-core/package.json").version})`);
