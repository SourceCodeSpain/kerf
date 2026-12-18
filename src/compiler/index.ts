import type { KerfUserConfig } from "../config/index.js";
import type { Diagnostic } from "../diagnostics.js";
import { buildCss, cssVars, emptyUsage, type CssOptions } from "./css.js";
import { formatOf, formatOfSource } from "./formats.js";
import { DRIFT_UNPAUSED, compileHtml, useClassName, type CompileOptions, type Ignored, type Locate } from "./html.js";
import { buildSystem, fontFiles } from "./system.js";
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
  /** kerf-ignore attributes in the markup, and how many problems each left out. */
  ignored: Ignored[];
  /** True when there are no errors (warnings allowed). A build should fail otherwise. */
  ok: boolean;
  /** Font files the config gives as files: where each is, and its name under kerf-fonts/. */
  fonts: { path: string; name: string }[];
}

/**
 * Compile markup, and check your own stylesheets (`stylesheets`: .css files,
 * which are checked but not changed).
 */
export function compile(
  config: KerfUserConfig,
  files: SourceFile[],
  configFile = "kerf.config.js",
  stylesheets: SourceFile[] = [],
  options: CompileOptions & CssOptions = {},
): CompileResult {
  const { system, diagnostics } = buildSystem(config, configFile);
  if (!system) return { files: [], css: "", diagnostics, ignored: [], ok: false, fonts: [] };

  const usage = emptyUsage();
  const ignored: Ignored[] = [];
  const out = files.map((f) => {
    const r = compileHtml(f.source, f.path, system, usage, formatOfSource(f.path, f.source) ?? "html", f.locate, options);
    diagnostics.push(...(f.diagnostics ?? []), ...r.diagnostics);
    ignored.push(...r.ignored);
    return { path: f.path, html: r.html };
  });
  // Names code makes at runtime, or a CMS supplies.
  for (const name of Array.isArray(config.keep) ? config.keep : []) {
    const cls = String(name).trim().replace(/^(k-)?/, "k-");
    const problems = /^k-[a-z0-9:-]+$/.test(cls) ? useClassName(cls, system, usage) : [{ message: `"${name}" isn't a class name`, suggestion: undefined }];
    for (const p of problems) {
      diagnostics.push({ rule: "config", severity: "error", file: configFile, message: `keep — ${p.message}`, suggestion: p.suggestion });
    }
  }
  for (const s of stylesheets) {
    diagnostics.push(...checkStylesheet(s.source, s.path, system, config.rules?.css ?? "warning"));
    cssVars(s.source).forEach((v) => usage.vars.add(v));
  }
  // A layout's kerf-ignore that left something out on any page isn't unused.
  const merged = uniqueIgnores(ignored);
  const used = new Set(merged.filter((i) => i.count).map((i) => `${i.file}:${i.line}`));
  const checked = diagnostics.filter((d) => !(d.message.startsWith("kerf-ignore=") && d.message.includes("ignores nothing here") && used.has(`${d.file}:${d.line}`)));
  diagnostics.length = 0;
  diagnostics.push(...checked);
  // The pause for a page's drifting strips can be in its layout or another component.
  const paused = usage.atoms.has("k-drift-pause");
  return {
    files: out,
    css: buildCss(usage, system, options),
    fonts: fontFiles(system).map(({ path, name }) => ({ path, name })),
    diagnostics: unique(paused ? diagnostics.filter((d) => d.message !== DRIFT_UNPAUSED) : diagnostics),
    ignored: merged,
    ok: !diagnostics.some((d) => d.severity === "error"),
  };
}

/** A layout's kerf-ignore is met once per page: one entry, its counts added up. */
function uniqueIgnores(list: Ignored[]): Ignored[] {
  const byPlace = new Map<string, Ignored>();
  for (const i of list) {
    const key = `${i.file}:${i.line}`;
    const seen = byPlace.get(key);
    if (seen) seen.count += i.count;
    else byPlace.set(key, { ...i });
  }
  return [...byPlace.values()];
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
