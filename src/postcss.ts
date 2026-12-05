import { formatDiagnostics } from "./diagnostics.js";
import { kerfStylesheet, session } from "./node/session.js";

/**
 * Kerf for PostCSS (Next.js, or any bundler that runs PostCSS): `@kerf;` in
 * your stylesheet becomes the stylesheet for exactly what your markup uses,
 * and your own CSS is checked against the design system.
 *
 *   // postcss.config.mjs
 *   export default { plugins: { "@kerfcss/kerf/postcss": {} } };
 *
 *   /* app/globals.css *\/
 *   @kerf;
 */

export interface KerfPostcssOptions {
  /** The project folder, where kerf.config.js is (default: the folder the build runs in). */
  root?: string;
  /** Config file, relative to the root (default: kerf.config.js). */
  config?: string;
}

/* Structural types for what the plugin touches, so PostCSS isn't a dependency. */
interface Node {
  replaceWith(...nodes: unknown[]): void;
  error(message: string): Error;
}
interface Root {
  source?: { input: { file?: string; css: string } };
  walkAtRules(name: string, fn: (rule: Node & { params: string }) => void): void;
}
interface Helpers {
  result: { messages: Array<Record<string, unknown>>; warn(text: string, opts?: object): void };
  postcss: { parse(css: string, opts?: object): { nodes: unknown[] } };
}

const inModules = (f: string) => /[\\/]node_modules[\\/]/.test(f);

function kerf(options: KerfPostcssOptions = {}) {
  return {
    postcssPlugin: "kerf",
    async Once(root: Root, { result, postcss }: Helpers) {
      const from = root.source?.input.file;
      if (from && inModules(from)) return;
      const dir = options.root ?? process.cwd();
      const at: Array<Node & { params: string }> = [];
      root.walkAtRules("kerf", (r) => void at.push(r));

      const s = await session(dir, options.config);
      result.messages.push({ type: "dependency", plugin: "kerf", file: s.loaded.path, parent: from });
      if (!s.system) throw new Error(`[kerf]\n${formatDiagnostics(s.configDiagnostics)}`);

      if (!from || !root.source) return;
      const r = await kerfStylesheet(s, root.source.input.css, from, inModules);
      const errors = r.diagnostics.filter((d) => d.severity === "error");
      if (errors.length) throw new Error(`[kerf]\n${formatDiagnostics(errors)}`);
      for (const d of r.diagnostics) result.warn(formatDiagnostics([d]), { plugin: "kerf" });
      if (!at.length) return;

      // Watch what the stylesheet is made from, so an edit to a component updates it.
      for (const file of r.read) result.messages.push({ type: "dependency", plugin: "kerf", file, parent: from });
      result.messages.push({ type: "dir-dependency", plugin: "kerf", dir, glob: "**/*.{jsx,tsx,js,mjs,html,css}", parent: from });
      at[0]!.replaceWith(...postcss.parse(r.generated ?? "", { from: undefined }).nodes);
      for (const extra of at.slice(1)) extra.replaceWith();
    },
  };
}
kerf.postcss = true as const;

export default kerf;
