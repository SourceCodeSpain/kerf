import type { KerfConfig } from "../config/index.js";
import type { Diagnostic } from "../diagnostics.js";
import { buildCss, cssVars, emptyUsage } from "./css.js";
import { formatOf, formatOfSource } from "./formats.js";
import { DRIFT_UNPAUSED, compileHtml, type CompileOptions, type Locate } from "./html.js";
import { buildSystem } from "./system.js";
import { checkStylesheet } from "./stylesheet.js";

export * from "./system.js";
export * from "./items.js";
export * from "./css.js";
export * from "./html.js";
export * from "./formats.js";
export * from "./layouts.js";
export * from "./stylesheet.js";

export interface SourceFile {
  path: string;
  source: string;
  /** For a page put together from layouts and includes: where each offset came from. */
  locate?: Locate;
  /** Problems found putting it together. */
  diagnostics?: Diagnostic[];
}

export interface CompileResult {
  /** Rewritten markup, same order as the input. Empty if the config is unusable. */
  files: Array<{ path: string; html: string }>;
  /** Stylesheet for exactly the classes used across all files. */
  css: string;
  diagnostics: Diagnostic[];
  /** True when there are no errors (warnings allowed). A build should fail otherwise. */
  ok: boolean;
}

/**
 * Compile markup, and check your own stylesheets (`stylesheets`: .css files,
 * which are checked but not changed).
 */
export function compile(
  config: KerfConfig,
  files: SourceFile[],
  configFile = "kerf.config.js",
  stylesheets: SourceFile[] = [],
  options: CompileOptions = {},
): CompileResult {
  const { system, diagnostics } = buildSystem(config, configFile);
  if (!system) return { files: [], css: "", diagnostics, ok: false };

  const usage = emptyUsage();
  const out = files.map((f) => {
    const r = compileHtml(f.source, f.path, system, usage, formatOfSource(f.path, f.source) ?? "html", f.locate, options);
    diagnostics.push(...(f.diagnostics ?? []), ...r.diagnostics);
    return { path: f.path, html: r.html };
  });
  for (const s of stylesheets) {
    diagnostics.push(...checkStylesheet(s.source, s.path, system, config.rules?.css ?? "warning"));
    cssVars(s.source).forEach((v) => usage.vars.add(v));
  }
  // The pause for a page's drifting strips can be in its layout or another component.
  const paused = usage.atoms.has("k-drift-pause");
  return {
    files: out,
    css: buildCss(usage, system),
    diagnostics: unique(paused ? diagnostics.filter((d) => d.message !== DRIFT_UNPAUSED) : diagnostics),
    ok: !diagnostics.some((d) => d.severity === "error"),
  };
}

/** A layout used by many pages would report the same problem once per page. */
function unique(diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((d) => {
    const key = `${d.file}:${d.line}:${d.severity}:${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
