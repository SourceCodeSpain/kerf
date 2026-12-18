import type { Diagnostic, Rule } from "../diagnostics.js";
import { parseIgnore, type Ignored } from "../compiler/html.js";

/** One element axe found a problem on, as the page sends it. */
export interface AxeNode {
  /** CSS selector(s) to the element; nested arrays go into iframes and shadow roots. */
  target: unknown[];
  /** The element's start tag (and some of what's in it), shortened. */
  html: string;
  /** axe's "Fix any of the following" text. */
  summary?: string;
  /** data-kerf-src of the element, or of the nearest element above it that has one: "src/index.html:12". */
  src?: string;
  /** Whether `src` is the element's own (false: the element came from code or a CMS, inside the one at src). */
  exact?: boolean;
  /** kerf-ignore values on the element and the elements it is in. */
  ignore?: string[];
}

export interface AxeResult {
  id: string;
  impact?: string | null;
  help: string;
  helpUrl?: string;
  tags?: string[];
  nodes: AxeNode[];
}

/** What a page's Studio script sends after each audit. */
export interface PageReport {
  url: string;
  title?: string;
  /** Problems axe is sure of. */
  violations: AxeResult[];
  /** What axe couldn't decide: a person has to look. */
  incomplete: AxeResult[];
  /** Source files the page's elements came from (layouts and partials too). */
  files: string[];
  /** Viewport width when it ran, in CSS px. */
  width?: number;
  /** axe-core's version. */
  axe?: string;
  /** When the server received it (ms since epoch). */
  at?: number;
}

/** A problem as Studio lists it: from the build (kerf) or from the browser (axe). */
export interface Finding {
  source: "kerf" | "axe";
  /** kerf: an error or warning. axe: a warning ("problem"), or "review" for what a person has to check. */
  severity: "error" | "warning" | "review";
  /** Kerf's rule, or axe's rule id. */
  rule: string;
  message: string;
  suggestion?: string;
  file?: string;
  line?: number;
  /** axe: whether file:line is the element itself or something it sits in. */
  exact?: boolean;
  /** axe: how to find the element in the page. */
  target?: unknown[];
  html?: string;
  impact?: string;
  helpUrl?: string;
  becomesError?: string;
}

/**
 * axe rules that check what a Kerf rule already checked in the source. When
 * both report the same element (same file and line), only Kerf's is listed:
 * it says how to fix it in Kerf's words. Elements Kerf couldn't see (added
 * by code, or from a CMS) keep axe's.
 */
export const AXE_TO_KERF: Readonly<Record<string, Rule>> = {
  "image-alt": "names",
  "input-image-alt": "names",
  "area-alt": "names",
  "link-name": "names",
  "button-name": "names",
  "document-title": "names",
  "frame-title": "names",
  "html-has-lang": "lang",
  "html-lang-valid": "lang",
  "valid-lang": "lang",
  label: "forms",
  "select-name": "forms",
  "autocomplete-valid": "forms",
  "heading-order": "headings",
  "empty-heading": "headings",
  "page-has-heading-one": "headings",
  list: "lists",
  listitem: "lists",
  "aria-valid-attr": "aria",
  "aria-roles": "aria",
  "aria-valid-attr-value": "ids",
  "duplicate-id-aria": "ids",
  "nested-interactive": "keyboard",
  "landmark-unique": "landmarks",
  "video-caption": "media",
  "meta-refresh": "timing",
  "meta-viewport": "zoom",
  "aria-dialog-name": "dialogs",
  "link-in-text-block": "links",
  "color-contrast": "contrast",
  "target-size": "tap-target",
  "td-headers-attr": "tables",
  "th-has-data-cells": "tables",
};

/** "src/index.html:12" → file and line. */
export function parseSrc(src: string | undefined): { file?: string; line?: number } {
  const m = src ? /^(.*):(\d+)$/.exec(src) : null;
  return m ? { file: m[1], line: Number(m[2]) } : {};
}

/** The diagnostics of the build that belong to a page: its own file, and the layouts and partials it was made from. */
export function kerfFindings(diagnostics: Diagnostic[], files: Iterable<string>): Finding[] {
  const set = new Set(files);
  return diagnostics.filter((d) => d.file && set.has(d.file)).map(toFinding);
}

export function toFinding(d: Diagnostic): Finding {
  return {
    source: "kerf",
    severity: d.severity,
    rule: d.rule,
    message: d.message,
    suggestion: d.suggestion,
    file: d.file,
    line: d.line,
    becomesError: d.becomesError,
  };
}

/** The kerf-ignores in a page's files, as findings a person should look at: what is left out, and why. */
export function ignoredFindings(ignored: Ignored[], files: Iterable<string>): Finding[] {
  const set = new Set(files);
  return ignored
    .filter((i) => i.file && set.has(i.file))
    .map((i) => ({
      source: "kerf" as const,
      severity: "review" as const,
      rule: "ignored",
      message: `kerf-ignore leaves out ${i.rules.join(", ")} here${i.count ? ` (${i.count} problem${i.count === 1 ? "" : "s"} in the build)` : ""}: ${i.reason}`,
      suggestion: "still right? Browser checks of these rules are left out inside it too",
      file: i.file,
      line: i.line,
    }));
}

/** Each element axe reported, as a finding, without the ones Kerf already reported on the same line. */
export function axeFindings(report: PageReport, kerf: Finding[]): Finding[] {
  const said = new Set(kerf.map((f) => `${f.rule} ${f.file}:${f.line}`));
  const out: Finding[] = [];
  const add = (list: AxeResult[], severity: Finding["severity"]) => {
    for (const r of list) {
      for (const n of r.nodes) {
        const { file, line } = parseSrc(n.src);
        const rule = AXE_TO_KERF[r.id];
        if (rule && n.exact && said.has(`${rule} ${file}:${line}`)) continue;
        // Inside an element whose kerf-ignore names this check.
        if (rule && n.ignore?.some((v) => { const p = parseIgnore(v); return "rules" in p && p.rules.includes(rule); })) continue;
        out.push({
          source: "axe",
          severity,
          rule: r.id,
          message: r.help,
          suggestion: n.summary,
          file,
          line,
          exact: n.exact,
          target: n.target,
          html: n.html,
          impact: r.impact ?? undefined,
          helpUrl: r.helpUrl,
        });
      }
    }
  };
  add(report.violations, "warning");
  add(report.incomplete, "review");
  return out;
}

const ORDER = { error: 0, warning: 1, review: 2 } as const;

/** Errors first, then warnings, then what to check by hand; in each, by file and line. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      ORDER[a.severity] - ORDER[b.severity] ||
      (a.file ?? "￿").localeCompare(b.file ?? "￿") ||
      (a.line ?? 0) - (b.line ?? 0),
  );
}

/** A page's address, the same however it was written: "/", "/index.html" and "/?x" are one page. */
export function pageKey(url: string): string {
  let path: string;
  try {
    path = new URL(url, "http://localhost").pathname;
  } catch {
    path = url;
  }
  path = decodeURIComponent(path).replace(/\/index\.html?$/i, "/");
  return path || "/";
}
