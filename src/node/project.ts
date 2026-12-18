import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { FONT_DIR } from "../compiler/css.js";
import { compile, expandIncludes, formatOf, hasIncludes, isPartial, type CompileResult, type SourceFile } from "../compiler/index.js";
import { isJs, jsxInJs } from "../compiler/formats.js";
import { applyTheme, type KerfConfig, type KerfUserConfig } from "../config/index.js";
import type { Diagnostic } from "../diagnostics.js";
import { injectLiveScript } from "./live.js";
import { KERF_JS } from "../runtime/script.js";

/** kerf.js changes only with Kerf, so its links carry a hash of the script. */
const JS_VERSION = createHash("sha1").update(KERF_JS).digest("hex").slice(0, 10);

export const CONFIG_FILES = ["kerf.config.js", "kerf.config.mjs"];
export const DEFAULTS = { input: "src", outDir: "dist", css: "kerf.css" } as const;

/** Forward-slash path relative to cwd, for messages. */
export function display(cwd: string, path: string): string {
  const r = relative(cwd, path) || ".";
  return r.split(sep).join("/");
}

export class ProjectError extends Error {}

export interface LoadedConfig {
  config: KerfConfig;
  path: string;
}

export function findConfig(cwd: string, explicit?: string): string | undefined {
  if (explicit) return resolve(cwd, explicit);
  return CONFIG_FILES.map((f) => join(cwd, f)).find((p) => existsSync(p));
}

/** Import kerf.config.js and check its shape before anything uses it. */
export async function loadConfig(cwd: string, explicit?: string): Promise<LoadedConfig> {
  const path = findConfig(cwd, explicit);
  if (!path || !existsSync(path)) {
    throw new ProjectError(
      explicit ? `config not found: ${explicit}` : `no kerf.config.js or kerf.config.mjs in ${display(process.cwd(), cwd)} — run "kerf init"`,
    );
  }
  let mod: { default?: unknown };
  try {
    // Node caches imports by URL. A content hash in the query re-imports an
    // edited config in long-running processes (watch mode, the Vite plugin).
    const hash = createHash("sha1").update(await readFile(path)).digest("hex").slice(0, 12);
    mod = await import(`${pathToFileURL(path).href}?v=${hash}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = /Cannot find (package|module) '@kerfcss\/kerf'/.test(msg) ? ` (is Kerf installed? npm i -D @kerfcss/kerf)` : "";
    throw new ProjectError(`could not load ${display(cwd, path)}: ${msg}${hint}`);
  }
  const raw = mod.default as KerfUserConfig | undefined;
  const name = display(cwd, path);
  if (!raw || typeof raw !== "object") {
    throw new ProjectError(`${name} must export default defineConfig({ ... })`);
  }
  if (raw.theme !== undefined && (typeof raw.theme !== "object" || raw.theme === null)) {
    throw new ProjectError(`${name}: theme must be a theme made with defineTheme, imported from its package or file`);
  }
  const config: KerfConfig = applyTheme(raw);
  if (!config.brand || typeof config.brand.hue !== "number" || !Number.isFinite(config.brand.hue)) {
    throw new ProjectError(`${name}: brand.hue must be a number (0–360), e.g. brand: { hue: 250 }, or come from a theme`);
  }
  if (config.brand.chroma !== undefined && !(config.brand.chroma >= 0)) {
    throw new ProjectError(`${name}: brand.chroma must be a number ≥ 0 (default 0.16)`);
  }
  for (const key of ["input", "outDir", "css"] as const) {
    if (config[key] !== undefined && (typeof config[key] !== "string" || !config[key])) {
      throw new ProjectError(`${name}: ${key} must be a non-empty string`);
    }
  }
  return { config, path };
}

const SKIP_DIRS = new Set(["node_modules"]);

/** Every file under `dir`, skipping node_modules and dot-folders. Sorted for stable output. */
export async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) out.push(...(await walk(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out.sort();
}

const isInside = (child: string, parent: string) => {
  const r = relative(parent, child);
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
};

export interface Paths {
  input: string;
  outDir: string;
  css: string;
}

export function projectPaths(cwd: string, config: KerfConfig): Paths {
  const input = resolve(cwd, config.input ?? DEFAULTS.input);
  const outDir = resolve(cwd, config.outDir ?? DEFAULTS.outDir);
  return { input, outDir, css: join(outDir, config.css ?? DEFAULTS.css) };
}

export interface ProjectResult {
  result: CompileResult;
  paths: Paths;
  /** Files read from input: compiled (HTML and templates) and copied. */
  counts: { html: number; templates: number; other: number };
  /** Every output path of the build (written now, or unchanged since the last write). */
  written: string[];
  /** Output paths actually written this time (all of them without a cache). */
  changed: string[];
  /**
   * With a cache: whether anything other than stylesheets changed since the
   * last build. Pages whose only change is the stylesheet's ?v= hash don't
   * count, so live reload can swap the CSS instead of reloading the page.
   */
  markupChanged: boolean;
  /** Each compiled file and where its output goes (Studio maps pages to their source). */
  outputs: Array<{ source: string; output: string }>;
}

/**
 * What was last written to each output path, so watch mode only rewrites
 * files whose content changed: compiled output by content, copied files by
 * their source's size and modification time.
 */
export type WriteCache = Map<string, string>;

/** Cache key prefix for a page's markup without the stylesheet hash (live reload). */
const MARKUP = "\0markup:";

/** Forget what was written (so everything is rewritten), but keep the markup live reload compares against. */
export function resetWriteCache(cache: WriteCache): void {
  for (const key of cache.keys()) if (!key.startsWith(MARKUP)) cache.delete(key);
}

/**
 * Compile every HTML file and template (PHP, Blade, Twig, JSX…) in the input
 * folder. With `write`, and only if there are no errors, write them rewritten,
 * copy everything else, and write the stylesheet.
 */
export async function runProject(
  cwd: string,
  loaded: LoadedConfig,
  { write, cache, read = (f) => readFile(f, "utf8"), live, sourceAttrs }: {
    write: boolean;
    cache?: WriteCache;
    /** How to read a source file: the editor passes its unsaved buffers through this. */
    read?: (file: string) => Promise<string>;
    /** A script tag to add to every page (live reload), before </body>. */
    live?: string;
    /** Kerf Studio: data-kerf-src on each element of a page. */
    sourceAttrs?: boolean;
  },
): Promise<ProjectResult> {
  const { config } = loaded;
  const paths = projectPaths(cwd, config);
  if (!existsSync(paths.input)) {
    throw new ProjectError(`input folder not found: ${display(cwd, paths.input)} (set "input" in the config)`);
  }

  if (write) {
    if (isInside(paths.outDir, paths.input) || isInside(paths.input, paths.outDir)) {
      throw new ProjectError(
        `outDir (${display(cwd, paths.outDir)}) and input (${display(cwd, paths.input)}) must be separate folders`,
      );
    }
    if (isInside(cwd, paths.outDir)) {
      throw new ProjectError(`outDir (${display(cwd, paths.outDir)}) can't be the project folder or above it`);
    }
  }

  const files = await walk(paths.input);
  const rel = (f: string) => relative(paths.input, f).split(sep).join("/");
  // .js and .mjs that use s= in JSX (a Next.js app's components) are
  // compiled; other JavaScript is copied as it is.
  const jsx = new Set<string>();
  for (const f of files) if (isJs(f) && jsxInJs(await read(f))) jsx.add(f);
  const format = (f: string) => formatOf(f) ?? (jsx.has(f) ? "jsx" : undefined);
  // HTML in folders starting with "_" is layouts and partials: used by
  // pages, not built on its own.
  const partial = (f: string) => format(f) === "html" && isPartial(rel(f));
  const compiled = files.filter((f) => format(f) !== undefined && !partial(f));
  const other = files.filter((f) => format(f) === undefined);
  const html = compiled.filter((f) => format(f) === "html").length;
  const partials = new Map<string, { source: string; file: string }>();
  for (const f of files.filter(partial)) partials.set(rel(f), { source: await read(f), file: display(cwd, f) });

  const sources: Array<SourceFile & { abs: string }> = await Promise.all(
    compiled.map(async (f) => ({ path: display(cwd, f), source: await read(f), abs: f })),
  );
  const all = new Map([...partials, ...sources.map((s) => [rel(s.abs), { source: s.source, file: s.path }] as const)]);
  for (const s of sources) {
    if (!hasIncludes(s.source)) continue;
    if (formatOf(s.abs) !== "html") {
      // Kerf only puts .html pages together; anywhere else the tag would reach the browser as is.
      const at = s.source.search(/<kerf-(include|layout)[\s>/]/i);
      s.diagnostics = [
        {
          rule: "syntax",
          severity: "warning",
          file: s.path,
          line: s.source.slice(0, at).split("\n").length,
          message: "<kerf-include> and <kerf-layout> only work in .html files: here they're left as they are",
          suggestion: "your template language's own include or layout",
        },
      ];
      continue;
    }
    const e = expandIncludes(rel(s.abs), s.path, s.source, { read: (p) => all.get(p) });
    Object.assign(s, { source: e.text, locate: e.locate, diagnostics: e.diagnostics });
  }

  // Your own stylesheets: checked against the system, copied as written.
  const stylesheets = await Promise.all(
    other.filter((f) => f.toLowerCase().endsWith(".css")).map(async (f) => ({ path: display(cwd, f), source: await read(f) })),
  );
  const result = compile(config, sources, display(cwd, loaded.path), stylesheets, { sourceAttrs });
  // Fonts that come as files (a theme's): there, or the page would fall back without a word.
  for (const f of result.fonts) {
    if (existsSync(f.path)) continue;
    result.diagnostics.push({ rule: "config", severity: "error", file: display(cwd, loaded.path), message: `fonts — a font file isn't there: ${f.path}` });
    result.ok = false;
  }
  const outputs = sources.map((s) => ({ source: s.path, output: join(paths.outDir, relative(paths.input, s.abs)) }));
  const written: string[] = [];
  const changed: string[] = [];
  let markupChanged = false;

  if (write && result.ok) {
    const target = (f: string) => join(paths.outDir, relative(paths.input, f));
    const put = async (to: string, run: () => Promise<void>, signature?: string) => {
      written.push(to);
      if (cache && signature !== undefined && cache.get(to) === signature && existsSync(to)) return;
      await mkdir(dirname(to), { recursive: true });
      await run();
      changed.push(to);
      if (cache && signature !== undefined) cache.set(to, signature);
    };
    const version = createHash("sha1").update(result.css).digest("hex").slice(0, 10);
    const cssName = basename(paths.css);
    for (const [i, file] of result.files.entries()) {
      const to = target(sources[i]!.abs);
      const html = live ? injectLiveScript(file.html, format(sources[i]!.abs), live) : file.html;
      const out = versionStylesheetLinks(versionStylesheetLinks(html, cssName, version), "kerf.js", JS_VERSION, "src");
      // The page without the stylesheet's hash: did its markup change?
      if (cache && cache.get(MARKUP + to) !== html) {
        markupChanged = true;
        cache.set(MARKUP + to, html);
      }
      await put(to, () => writeFile(to, out), out);
    }
    for (const f of other) {
      const to = target(f);
      const st = cache ? await stat(f) : undefined;
      const before = changed.length;
      await put(to, () => copyFile(f, to), st && `${st.size}:${st.mtimeMs}`);
      if (changed.length > before && !f.toLowerCase().endsWith(".css")) markupChanged = true;
    }
    await put(paths.css, () => writeFile(paths.css, result.css), result.css);
    // Font files next to the stylesheet, where its @font-face rules point.
    for (const f of result.fonts) {
      const to = join(dirname(paths.css), FONT_DIR, f.name);
      const st = cache ? await stat(f.path) : undefined;
      await put(to, () => copyFile(f.path, to), st && `${st.size}:${st.mtimeMs}`);
    }
    // What tabs need in the browser, next to the stylesheet, when a page uses them.
    if (/\.k-tabs\b/.test(result.css)) {
      const js = join(dirname(paths.css), "kerf.js");
      await put(js, () => writeFile(js, KERF_JS), KERF_JS);
    }
  }

  return { result, paths, counts: { html, templates: compiled.length - html, other: other.length }, written, changed, markupChanged, outputs };
}

/**
 * Add `?v=<content hash>` to links pointing at the generated stylesheet, so
 * browsers fetch the new file after every change instead of a cached one.
 * Matches href="kerf.css", "/kerf.css", "../kerf.css", "./css/../kerf.css"…
 * Links that already carry a query or hash are left as written.
 */
export function versionStylesheetLinks(html: string, cssName: string, version: string, attr: "href" | "src" = "href"): string {
  const name = cssName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(\\b${attr}\\s*=\\s*)(["'])((?:[^"'?#]*/)?${name})\\2`, "gi");
  return html.replace(re, (_, attr: string, q: string, url: string) => `${attr}${q}${url}?v=${version}${q}`);
}

export function countBySeverity(diagnostics: Diagnostic[]) {
  return {
    errors: diagnostics.filter((d) => d.severity === "error").length,
    warnings: diagnostics.filter((d) => d.severity === "warning").length,
  };
}
