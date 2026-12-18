export type Rule = "contrast" | "aria" | "lists" | "timing" | "tap-target" | "color-ref" | "config" | "theme" | "syntax" | "forms" | "names" | "headings" | "lang" | "media" | "links" | "menus" | "dialogs" | "css" | "ids" | "zoom" | "focus" | "landmarks" | "keyboard" | "tables" | "commands" | "tabs" | "html" | "classes";

export interface Diagnostic {
  rule: Rule;
  severity: "error" | "warning";
  /** What is wrong, without location or fix, e.g. "fg:text-muted on bg:accent — contrast 2.9:1, needs 4.5:1". */
  message: string;
  /** The fix, without the arrow, e.g. "fg:on-accent". */
  suggestion?: string;
  file?: string;
  line?: number;
  /**
   * A check new in this release reports a warning first: the version in
   * which it becomes an error, so nobody's build fails the day they update.
   */
  becomesError?: string;
}

/** " (an error from 0.13)", for a warning that will become an error. */
export function laterError(d: Diagnostic): string {
  return d.becomesError && d.severity === "warning" ? ` (an error from ${d.becomesError})` : "";
}

function location(d: Diagnostic): string {
  if (!d.file) return "";
  return d.line ? `${d.file}:${d.line}` : d.file;
}

/**
 * One line per diagnostic, locations padded to a common width:
 *
 *   ✗ card.html:12  fg:text-muted on bg:accent — contrast 2.9:1, needs 4.5:1 → try fg:on-accent
 *   ✗ hero.html:4   pad 13 — not in space scale → nearest: 12 or 16
 */
export function formatDiagnostics(diagnostics: Diagnostic[]): string {
  const width = Math.max(0, ...diagnostics.map((d) => location(d).length));
  return diagnostics
    .map((d) => {
      const mark = d.severity === "error" ? "✗" : "!";
      const loc = width ? location(d).padEnd(width) + "  " : "";
      const fix = d.suggestion ? ` → ${d.suggestion.startsWith("nearest") ? "" : "try "}${d.suggestion}` : "";
      return `${mark} ${loc}${d.message}${laterError(d)}${fix}`;
    })
    .join("\n");
}

/** Ratio for display, rounded down so a failing 4.48 never prints as 4.5. */
export function formatRatio(ratio: number): string {
  return `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;
}
