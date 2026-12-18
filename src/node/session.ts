import { readFile, stat } from "node:fs/promises";
import { dirname, relative, sep } from "node:path";
import { buildCss, cssVars, emptyUsage, mergeUsage, type Usage } from "../compiler/css.js";
import { checkStylesheet } from "../compiler/stylesheet.js";
import { formatOf, formatOfSource, isJs } from "../compiler/formats.js";
import { compileHtml } from "../compiler/html.js";
import { buildSystem, type System } from "../compiler/system.js";
import type { Diagnostic } from "../diagnostics.js";
import { display, findConfig, loadConfig, walk, type LoadedConfig } from "./project.js";

/**
 * A project as bundler plugins see it: the config, loaded again only when it
 * changes, and what each file uses, compiled again only when it changes.
 * Shared by the Next.js loader and the PostCSS plugin.
 */
export interface Session {
  root: string;
  loaded: LoadedConfig;
  system?: System;
  configDiagnostics: Diagnostic[];
}

const sessions = new Map<string, { mtime: number; session: Session }>();

export async function session(root: string, config?: string): Promise<Session> {
  const path = findConfig(root, config);
  const mtime = path ? (await stat(path).catch(() => undefined))?.mtimeMs ?? 0 : 0;
  const key = `${root}\0${config ?? ""}`;
  const hit = sessions.get(key);
  if (hit && hit.mtime === mtime) return hit.session;
  const loaded = await loadConfig(root, config);
  const r = buildSystem(loaded.config, display(root, loaded.path));
  const s: Session = { root, loaded, system: r.system, configDiagnostics: r.diagnostics };
  sessions.set(key, { mtime, session: s });
  files.clear();
  return s;
}

/** What markup Kerf reads in a bundler project, and the stylesheets that may read its variables. */
const MARKUP = new Set(["jsx", "html"]);
const files = new Map<string, { mtime: number; usage: Usage }>();

/**
 * What every component and page under the root uses (outside node_modules
 * and dot-folders such as .next), plus the `--k-*` variables your own CSS
 * reads. Returns the files read, for the bundler to watch.
 */
export async function projectUsage(s: Session, skip: (file: string) => boolean = () => false): Promise<{ usage: Usage; read: string[] }> {
  const all = (await walk(s.root)).filter((f) => !skip(f));
  const read: string[] = [];
  const seen = new Set<string>();
  for (const f of all) {
    const format = formatOf(f);
    const css = f.toLowerCase().endsWith(".css");
    // .js and .mjs are read too: they count when they use s= in JSX.
    if (!(format && MARKUP.has(format)) && !css && !isJs(f)) continue;
    const mtime = (await stat(f)).mtimeMs;
    seen.add(f);
    read.push(f);
    if (files.get(f)?.mtime === mtime) continue;
    const source = await readFile(f, "utf8");
    const usage = emptyUsage();
    const markup = format ?? formatOfSource(f, source);
    if (css) usage.vars = cssVars(source);
    else if (s.system && markup) compileHtml(source, display(s.root, f), s.system, usage, markup);
    files.set(f, { mtime, usage });
  }
  for (const f of files.keys()) if (!seen.has(f)) files.delete(f);
  return { usage: mergeUsage([...files.values()].map((f) => f.usage)), read };
}

/** `@kerf;` in a stylesheet: where Kerf's stylesheet goes. */
export const DIRECTIVE = /@kerf\s*;/g;

/**
 * One of your stylesheets through Kerf: checked against the design system,
 * and `@kerf;` replaced with the stylesheet for what the project uses.
 */
export async function kerfStylesheet(
  s: Session,
  source: string,
  file: string,
  skip?: (file: string) => boolean,
): Promise<{ css: string; diagnostics: Diagnostic[]; read: string[]; generated?: string }> {
  if (!s.system) return { css: source, diagnostics: s.configDiagnostics, read: [] };
  const diagnostics = checkStylesheet(source.replace(DIRECTIVE, ""), display(s.root, file), s.system, s.loaded.config.rules?.css ?? "warning");
  if (!source.match(DIRECTIVE)) return { css: source, diagnostics, read: [] };
  const { usage, read } = await projectUsage(s, skip);
  // A font that comes as a file: a path from this stylesheet, which the bundler
  // (webpack, Turbopack, PostCSS's) copies and hashes like any url() in it.
  const generated = buildCss(usage, s.system, {
    fontUrl: (f) => {
      const r = relative(dirname(file), f.path).split(sep).join("/");
      return r.startsWith(".") ? r : `./${r}`;
    },
  });
  let first = true;
  const css = source.replace(DIRECTIVE, () => (first ? ((first = false), generated) : ""));
  return { css, diagnostics, read, generated };
}
