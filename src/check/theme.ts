import { THEME_FORMAT, THEME_KEYS, type KerfTheme } from "../config/index.js";
import type { Diagnostic } from "../diagnostics.js";
import { KERF_VERSION, satisfies } from "../version.js";

const LICENSES = ["free", "personal", "commercial", "extended"];

/** Keys a theme can't set, and why: they're the names templates are written in. */
const SITE_KEYS: Record<string, string> = {
  space: "space values are what templates write after pad and gap",
  widths: "widths are what templates write after max",
  breakpoints: "breakpoints are the md: and lg: prefixes templates use",
  keep: "keep is about the site's own code",
  layer: "cascade layers are the site's choice",
  input: "folders are the site's",
  outDir: "folders are the site's",
  css: "the stylesheet name is the site's",
  theme: "a theme can't take another theme",
};

/**
 * What's wrong with a theme as a theme: its format, its meta, and keys a
 * theme may not set (those would make templates written for Kerf break on
 * it). Its colours, fonts and components are checked with the config.
 */
export function checkTheme(theme: KerfTheme, file = "kerf.config.js"): Diagnostic[] {
  const out: Diagnostic[] = [];
  const t = theme as unknown as Record<string, unknown>;
  const meta = (t.meta ?? {}) as Partial<KerfTheme["meta"]>;
  const name = typeof meta.id === "string" && meta.id ? meta.id : "the theme";
  const err = (message: string, suggestion?: string) => out.push({ rule: "theme", severity: "error", file, message: `theme ${name} — ${message}`, suggestion });
  const json = (v: unknown) => JSON.stringify(v);

  if (t.kerf !== THEME_FORMAT) {
    err(
      t.kerf === undefined
        ? `no kerf: the theme format it's made for`
        : `made for theme format ${json(t.kerf)}; this Kerf reads format "${THEME_FORMAT}"`,
      t.kerf === undefined ? `kerf: "${THEME_FORMAT}"` : undefined,
    );
  }
  if (typeof t.requires !== "string" || !t.requires.trim()) {
    err(`no requires: the Kerf versions it's made for`, KERF_VERSION ? `requires: ">=${KERF_VERSION}"` : `requires: ">=0.17.0"`);
  } else {
    const d = checkRequires(t.requires, `theme ${name}`, file);
    if (d) out.push(d);
  }
  if (!t.meta || typeof t.meta !== "object") err(`no meta: id, name, version, author and license`);
  else {
    if (typeof meta.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(meta.id)) err(`meta.id — lowercase letters, digits and hyphens, starting with a letter, got ${json(meta.id)}`);
    if (typeof meta.name !== "string" || !meta.name.trim()) err(`meta.name — the name people see, e.g. "Warm Local"`);
    if (typeof meta.version !== "string" || !/^\d+\.\d+\.\d+(-[0-9a-z.-]+)?$/i.test(meta.version)) err(`meta.version — a semver version like "1.0.0", got ${json(meta.version)}`);
    if (!meta.author || typeof meta.author.name !== "string" || !meta.author.name.trim()) err(`meta.author.name — who made it`);
    if (!LICENSES.includes(meta.license as string)) err(`meta.license — ${LICENSES.join(", ")}, got ${json(meta.license)}`);
    if (meta.tags !== undefined && !(Array.isArray(meta.tags) && meta.tags.every((x) => typeof x === "string"))) err(`meta.tags — a list of words`);
  }
  if (!t.brand || typeof (t.brand as { hue?: unknown }).hue !== "number") err(`brand.hue — a theme sets the brand hue (0–360)`);

  for (const key of Object.keys(t)) {
    if (THEME_KEYS.has(key)) continue;
    err(SITE_KEYS[key] ? `can't set ${key}: ${SITE_KEYS[key]}, so they stay Kerf's for every theme` : `unknown key ${key}`);
  }
  const text = (t.text ?? {}) as Record<string, unknown>;
  if ("steps" in text) err(`can't set text.steps: step names are what templates write after text, so they stay Kerf's; text.sizes adds a size under a new name`);
  const rules = (t.rules ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(rules)) {
    if (key !== "contrast") err(`can't set rules.${key}: only rules.contrast, the level its colours are made for`);
  }
  return out;
}

/**
 * A range of Kerf versions (a theme's or a template's requires) against this
 * Kerf. Nothing when it fits, or when this Kerf doesn't know its version.
 */
export function checkRequires(range: unknown, who: string, file = "kerf.config.js", version = KERF_VERSION, rule: "theme" | "config" = "theme"): Diagnostic | undefined {
  const at = (message: string, suggestion?: string): Diagnostic => ({ rule, severity: "error", file, message: `${who} — ${message}`, suggestion });
  if (typeof range !== "string" || satisfies("0.0.0", range) === undefined) {
    return at(`requires ${JSON.stringify(range)} isn't a range of versions; write it like ">=0.17.0" or "^0.17.0"`);
  }
  if (!version || satisfies(version, range)) return undefined;
  return at(`made for Kerf ${range}; this is Kerf ${version}`, `npm i -D @kerfcss/kerf@"${range}" (or the kerf binary of such a version)`);
}
