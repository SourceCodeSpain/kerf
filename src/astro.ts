import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import kerf, { VIRTUAL_ID, type KerfPluginOptions } from "./vite.js";

/**
 * The parts of Astro's integration API Kerf uses, written out so Kerf
 * doesn't depend on Astro's types.
 */
interface AstroSetup {
  config: { root: URL; srcDir: URL };
  updateConfig(config: { vite: { plugins: unknown[] } }): unknown;
  injectScript(stage: "page-ssr", content: string): void;
}

export interface KerfAstroOptions {
  /** Config file, relative to the project root (default: kerf.config.js). */
  config?: string;
}

/**
 * Kerf for Astro:
 *
 * ```js
 * // astro.config.mjs
 * import kerf from "@kerfcss/kerf/astro";
 * export default defineConfig({ integrations: [kerf()] });
 * ```
 *
 * Compiles `s=` in .astro, JSX, Vue and Svelte components under srcDir,
 * checks them and your CSS when the build starts (errors fail it), and adds
 * the stylesheet to every page. Astro builds pages from components, not from
 * an index.html, so the stylesheet goes in as an import on each page rather
 * than a <link> the Vite plugin would add.
 */
export default function kerfAstro(options: KerfAstroOptions = {}) {
  return {
    name: "@kerfcss/kerf",
    hooks: {
      "astro:config:setup": ({ config, updateConfig, injectScript }: AstroSetup) => {
        const src = relative(fileURLToPath(config.root), fileURLToPath(config.srcDir)) || ".";
        const plugin: KerfPluginOptions = { config: options.config, include: [src], inject: false };
        updateConfig({ vite: { plugins: [kerf(plugin)] } });
        injectScript("page-ssr", `import "${VIRTUAL_ID}";`);
      },
    },
  };
}
