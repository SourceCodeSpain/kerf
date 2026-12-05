import { emptyUsage } from "./compiler/css.js";
import { formatOfSource } from "./compiler/formats.js";
import { compileHtml } from "./compiler/html.js";
import { formatDiagnostics } from "./diagnostics.js";
import { display } from "./node/project.js";
import { kerfStylesheet, session } from "./node/session.js";

/**
 * The webpack and Turbopack loader `withKerf()` adds to Next.js. In JSX/TSX
 * (and .js/.mjs files that use `s=` in JSX) it rewrites `s=` to `className`; in your CSS it checks your own rules and
 * replaces `@kerf;` with the stylesheet for what the project uses. Errors
 * fail the module (the build stops; in dev, Next shows its error overlay),
 * warnings are passed on.
 */

export interface KerfLoaderOptions {
  /** The project folder, where kerf.config.js is (default: the folder Next runs in). */
  root?: string;
  /** Config file, relative to the root (default: kerf.config.js). */
  config?: string;
}

/** The parts of webpack's loader context that Turbopack has too. */
interface LoaderContext {
  resourcePath: string;
  rootContext?: string;
  async(): (err: Error | null, result?: string) => void;
  getOptions?(): KerfLoaderOptions;
  addDependency(file: string): void;
  addContextDependency?(dir: string): void;
  emitWarning(warning: Error): void;
}

export default function kerfLoader(this: LoaderContext, source: string): void {
  const done = this.async();
  const file = this.resourcePath;
  const css = file.toLowerCase().endsWith(".css");
  // .js and .mjs only when they use s= in JSX; everything else passes through untouched.
  if (inModules(file) || (!css && formatOfSource(file, source) !== "jsx")) return done(null, source);
  const options = this.getOptions?.() ?? {};
  const root = options.root ?? process.cwd();
  session(root, options.config).then(
    async (s) => {
      this.addDependency(s.loaded.path);
      if (!s.system) return done(kerfError(formatDiagnostics(s.configDiagnostics)));
      let out: string;
      let diagnostics;
      if (css) {
        const r = await kerfStylesheet(s, source, file, inModules);
        // Rebuilt when a component changes, or one is added.
        for (const f of r.read) this.addDependency(f);
        if (r.read.length) this.addContextDependency?.(root);
        ({ css: out, diagnostics } = r);
      } else {
        const r = compileHtml(source, display(root, file), s.system, emptyUsage(), "jsx");
        ({ html: out, diagnostics } = r);
      }
      const errors = diagnostics.filter((d) => d.severity === "error");
      for (const d of diagnostics.filter((d) => d.severity !== "error")) this.emitWarning(kerfError(formatDiagnostics([d])));
      if (errors.length) return done(kerfError(formatDiagnostics(errors)));
      done(null, out);
    },
    (e: unknown) => done(e instanceof Error ? kerfError(e.message) : kerfError(String(e))),
  );
}

const inModules = (f: string) => /[\\/]node_modules[\\/]/.test(f);

/**
 * No stack: the message says where, and a stack into Kerf would bury it.
 * A plain Error, not a subclass: webpack's cache can only store built-in errors.
 */
function kerfError(message: string): Error {
  const e = new Error(`\n${message}`);
  e.name = "Kerf";
  e.stack = "";
  return e;
}
