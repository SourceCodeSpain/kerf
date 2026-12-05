import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { KerfLoaderOptions } from "./loader.js";

/**
 * Kerf for Next.js: `s=` in your components, with webpack or Turbopack.
 *
 *   // next.config.mjs
 *   import withKerf from "@kerfcss/kerf/next";
 *   export default withKerf({ ... });
 *
 * and `@kerf;` in app/globals.css, where the stylesheet goes. No PostCSS
 * config needed (the PostCSS plugin is for other tools).
 */

/** The loader, next to this file in dist (ESM or CommonJS build alike). */
const here = typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
const LOADER = join(here, "loader.cjs");

// Only the parts of NextConfig Kerf touches, so Next isn't a dependency.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Webpack = (config: any, context: any) => any;
interface NextConfigLike {
  webpack?: Webpack | null;
  turbopack?: { rules?: Record<string, unknown> };
}

export default function withKerf<T extends object>(config: T = {} as T, options: KerfLoaderOptions = {}): T {
  const nextConfig = config as NextConfigLike;
  const loader = { loader: LOADER, options };
  const own = nextConfig.webpack;
  return {
    ...config,
    webpack(config: { module: { rules: unknown[] } }, context: unknown) {
      // "pre": before SWC compiles the JSX away.
      // Matched by `resource`, not `test`: Next turns its own CSS handling off
      // when a rule's test matches .css.
      config.module.rules.unshift({
        resource: { and: [/\.(jsx|tsx|js|mjs|css)$/], not: [/[\\/]node_modules[\\/]/] },
        enforce: "pre",
        use: [loader],
      });
      return typeof own === "function" ? own(config, context) : config;
    },
    turbopack: {
      ...nextConfig.turbopack,
      rules: {
        ...nextConfig.turbopack?.rules,
        // Not on node_modules or Next's own code ("foreign"); still TSX/JSX afterwards.
        "*.tsx": { loaders: [loader], as: "*.tsx", condition: { not: "foreign" } },
        "*.jsx": { loaders: [loader], as: "*.jsx", condition: { not: "foreign" } },
        // JSX in .js and .mjs: compiled only when it uses s=, otherwise passed through.
        "*.js": { loaders: [loader], as: "*.js", condition: { not: "foreign" } },
        "*.mjs": { loaders: [loader], as: "*.mjs", condition: { not: "foreign" } },
        // Your CSS: checked, and @kerf; becomes the stylesheet.
        "*.css": { loaders: [loader], as: "*.css", condition: { not: "foreign" } },
      },
    },
  } as T;
}
