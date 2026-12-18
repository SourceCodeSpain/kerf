import { rgbToOklch, type Oklch } from "../color/index.js";
import type { Diagnostic } from "../diagnostics.js";
import { nearestInScale, type System } from "./system.js";

/**
 * Your own CSS, checked against the system: spacing on the space scale,
 * font sizes on the text scale, colours as roles. Only values are checked,
 * never selectors, and contrast isn't: which elements a rule reaches can't
 * be known from the stylesheet alone.
 *
 * Parts written with var(), calc() and the like are left alone, as are
 * 0, auto, percentages, em and the CSS-wide keywords. A line with
 * `/* kerf-ignore *\/` on it, or on the line above, is skipped.
 */

const SPACE = /^(padding|margin)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^(gap|row-gap|column-gap)$/;
const COLOUR = /^(color|background|background-color|border(-(top|right|bottom|left|inline|block)(-(start|end))?)?(-color)?|outline|outline-color|fill|stroke|text-decoration|text-decoration-color|caret-color|accent-color|column-rule|column-rule-color)$/;
const LENGTH = /^(-?)(\d*\.?\d+)(px|rem)$/i;
/** Common named colours, as hex for finding the nearest role; a hex or function is the usual way in. */
const NAMED: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", gray: "#808080",
  grey: "#808080", silver: "#c0c0c0", orange: "#ffa500", yellow: "#ffff00", purple: "#800080", pink: "#ffc0cb",
  brown: "#a52a2a", navy: "#000080", teal: "#008080", maroon: "#800000", olive: "#808000", lime: "#00ff00",
  aqua: "#00ffff", fuchsia: "#ff00ff", gold: "#ffd700", indigo: "#4b0082", violet: "#ee82ee",
};
const COLOUR_FN = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;

interface Declaration {
  prop: string;
  value: string;
  line: number;
}

/** Declarations with their line, comments blanked out (newlines kept). */
function declarations(source: string): { decls: Declaration[]; ignored: Set<number>; text: string } {
  const ignored = new Set<number>();
  const lineAt = (i: number) => source.slice(0, i).split("\n").length;
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (c, i: number) => {
    if (/kerf-ignore/.test(c)) {
      const line = lineAt(i);
      // On its own line it covers the next one; at the end of a line, that line.
      const own = /^\s*$/.test(source.slice(source.lastIndexOf("\n", i - 1) + 1, i));
      ignored.add(own ? line + c.split("\n").length : line);
    }
    return c.replace(/[^\n]/g, " ");
  });
  const decls: Declaration[] = [];
  // A declaration follows { or ; and ends at ; or }. Selectors (a:hover {)
  // and at-rule conditions (@media (min-width: 40em)) don't.
  const re = /(?<=[{;]\s*)([a-zA-Z-]+)\s*:\s*([^;{}]*?)\s*(?=[;}])/g;
  for (const m of text.matchAll(re)) {
    decls.push({ prop: m[1]!.toLowerCase(), value: m[2]!.replace(/\s*!important$/i, ""), line: lineAt(m.index!) });
  }
  return { decls, ignored, text };
}

/**
 * The size in a font shorthand: the first part that is a length or a
 * function, without its /line-height. "600 var(--k-text-ui)/2rem serif"
 * gives the var(), which passes; a keyword-only font gives nothing.
 */
function fontSize(value: string): string | undefined {
  let depth = 0;
  let cur = "";
  const words: string[] = [];
  for (const ch of value) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) words.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) words.push(cur);
  for (const w of words) {
    let d = 0;
    let i = 0;
    for (; i < w.length; i++) {
      if (w[i] === "(") d++;
      if (w[i] === ")") d--;
      if (w[i] === "/" && d === 0) break;
    }
    const size = w.slice(0, i);
    if (LENGTH.test(size) || /^[a-z-]+\(/i.test(size) || /^\d*\.?\d+(%|em|ex|ch|vw|vh|cqi)$/i.test(size)) return size;
  }
  return undefined;
}

/** Top-level space-separated parts of a value: "1px solid rgb(0 0 0)" -> 3 parts. */
function parts(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of value) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (/[\s,/]/.test(ch) && depth === 0) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function hexToRgb(hex: string): [number, number, number] | undefined {
  let h = hex.slice(1);
  if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map((c) => c + c).join("");
  if (h.length !== 6 && h.length !== 8) return undefined;
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return [n(0), n(2), n(4)];
}

function rgbFnToRgb(fn: string): [number, number, number] | undefined {
  const m = /^rgba?\(([^)]*)\)$/i.exec(fn);
  if (!m) return undefined;
  const nums = m[1]!.split(/[\s,/]+/).filter(Boolean).slice(0, 3);
  if (nums.length < 3) return undefined;
  const v = nums.map((x) => (x.endsWith("%") ? parseFloat(x) / 100 : parseFloat(x) / 255));
  return v.some((x) => !Number.isFinite(x)) ? undefined : (v as [number, number, number]);
}

function oklabDistance(a: Oklch, b: Oklch): number {
  const ab = (c: Oklch) => [c.l, c.c * Math.cos((c.h * Math.PI) / 180), c.c * Math.sin((c.h * Math.PI) / 180)] as const;
  const [l1, a1, b1] = ab(a);
  const [l2, a2, b2] = ab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/**
 * Which roles fit a property: backgrounds take surfaces and accents, text
 * takes text roles, borders and outlines take border roles. Kerf's default
 * role names follow this; any role fits when a theme's names don't.
 */
function fits(prop: string, role: string): boolean {
  if (prop.startsWith("background")) return /^(surface|accent)/.test(role);
  if (prop.startsWith("border") || prop.startsWith("outline") || prop.startsWith("column-rule")) return role.startsWith("border");
  return /^(text|on-)/.test(role);
}

/** The role closest to a raw colour, in light mode (where most raw colours were picked). */
function nearestRole(raw: string, prop: string, sys: System): string | undefined {
  const hex = raw.startsWith("#") ? raw : NAMED[raw.toLowerCase()];
  const rgb = hex ? hexToRgb(hex) : rgbFnToRgb(raw);
  if (!rgb) return undefined;
  const target = rgbToOklch(rgb);
  let best: [string, number] | undefined;
  const all = Object.entries(sys.theme.roles);
  const suitable = all.filter(([name]) => fits(prop, name));
  for (const [name, c] of suitable.length ? suitable : all) {
    const d = oklabDistance(target, c.light.oklch);
    if (!best || d < best[1]) best = [name, d];
  }
  return best?.[0];
}

const isRawColour = (p: string) => /^#[0-9a-f]{3,8}$/i.test(p) || COLOUR_FN.test(p) || Object.hasOwn(NAMED, p.toLowerCase());
const px = (m: RegExpExecArray) => Number(m[2]) * (m[3]!.toLowerCase() === "rem" ? 16 : 1);
const fmt = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Rules whose selector reaches focus (:focus, :focus-visible, :focus-within)
 * or the controls themselves (a, button, input, *…) and that take the
 * outline away. Fine when something else shows focus: a box-shadow or border
 * in the same rule, or an outline set in a :focus-visible rule anywhere in
 * the file.
 */
const FOCUSABLE = /(^|[\s>+~,(])(\*|a|button|input|select|textarea|summary|\[tabindex[^\]]*\])(?=$|[\s>+~,.:#[)])/i;
const NO_OUTLINE = /^(outline:\s*(none|0(px)?)(\s|$)|outline-style:\s*none$|outline-width:\s*0(px)?$)/i;

function focusRings(text: string, source: string, ignored: Set<number>): Array<{ line: number; selector: string; decl: string }> {
  const lineAt = (i: number) => source.slice(0, i).split("\n").length;
  const blocks = [...text.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1]!.replace(/^[\s\S]*;/, "").trim(),
    body: m[2]!,
    index: m.index! + m[1]!.length,
  }));
  const decls = (body: string) => body.split(";").map((d) => d.trim().replace(/\s*!important$/i, "").replace(/\s+/g, " ")).filter(Boolean);
  const ringSomewhere = blocks.some(
    (b) => /:focus-visible/.test(b.selector) && decls(b.body).some((d) => (/^outline(-style|-width)?:/i.test(d) && !NO_OUTLINE.test(d)) || /^box-shadow:\s*(?!none)/i.test(d)),
  );
  const out: Array<{ line: number; selector: string; decl: string }> = [];
  for (const b of blocks) {
    if (b.selector.startsWith("@")) continue;
    const reaches = /:focus/.test(b.selector) || FOCUSABLE.test(b.selector);
    if (!reaches) continue;
    const ds = decls(b.body);
    const removed = ds.find((d) => NO_OUTLINE.test(d));
    if (!removed) continue;
    const replaced = ds.some((d) => /^(box-shadow:\s*(?!none)|border(-[a-z-]+)?:|text-decoration:\s*underline|background(-color)?:)/i.test(d));
    // Removed only where focus isn't shown anyway (:focus:not(:focus-visible)).
    const mouseOnly = /:not\(:focus-visible\)/.test(b.selector);
    if (replaced || mouseOnly || (ringSomewhere && !/:focus-visible/.test(b.selector))) continue;
    const line = lineAt(b.index + b.body.search(/outline/i));
    if (ignored.has(line)) continue;
    out.push({ line, selector: b.selector.replace(/\s+/g, " "), decl: removed });
  }
  return out;
}

/**
 * Widths that can't shrink below 320px: min-width, or a width with no
 * max-width beside it, outside any @media or @container for wider screens.
 * Zoomed in to 400%, a desktop window is 320px wide, and people scroll
 * sideways for every line (WCAG 1.4.10).
 */
function tooWide(text: string, source: string, ignored: Set<number>): Array<{ line: number; decl: string; px: number }> {
  const lineAt = (i: number) => source.slice(0, i).split("\n").length;
  const out: Array<{ line: number; decl: string; px: number }> = [];
  const open: Array<{ at: number; head: string }> = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      const from = Math.max(text.lastIndexOf("{", i - 1), text.lastIndexOf("}", i - 1), text.lastIndexOf(";", i - 1)) + 1;
      open.push({ at: i, head: text.slice(from, i).trim() });
    } else if (text[i] === "}") {
      const b = open.pop();
      if (!b || b.head.startsWith("@")) continue;
      const body = text.slice(b.at + 1, i);
      if (/[{}]/.test(body)) continue;
      if (open.some((o) => /^@(media|container)\b[^{]*(min-width|width\s*>)/i.test(o.head))) continue;
      const ds = [...body.matchAll(/([a-zA-Z-]+)\s*:\s*([^;]*)/g)].map((m) => ({ prop: m[1]!.toLowerCase(), value: m[2]!.replace(/\s*!important\s*$/i, "").trim(), at: b.at + 1 + m.index! }));
      const capped = ds.some((d) => d.prop === "max-width" || d.prop === "max-inline-size");
      for (const d of ds) {
        const min = d.prop === "min-width" || d.prop === "min-inline-size";
        if (!min && !((d.prop === "width" || d.prop === "inline-size") && !capped)) continue;
        const m = LENGTH.exec(d.value);
        if (!m || m[0].length !== d.value.length) continue;
        const n = px(m);
        const line = lineAt(d.at);
        if (n > 320 && !ignored.has(line)) out.push({ line, decl: `${d.prop}: ${d.value}`, px: n });
      }
    }
  }
  return out;
}

export function checkStylesheet(source: string, file: string, sys: System, severity: Diagnostic["severity"] = "warning"): Diagnostic[] {
  const { decls, ignored, text } = declarations(source);
  const out: Diagnostic[] = [];
  for (const f of focusRings(text, source, ignored)) {
    out.push({
      rule: "focus",
      severity: "error",
      file,
      line: f.line,
      message: `${f.decl} on ${f.selector} with nothing in its place: keyboard users can't see where they are`,
      suggestion: `deleting it (Kerf draws a focus ring), or a :focus-visible rule with an outline`,
    });
  }
  for (const w of tooWide(text, source, ignored)) {
    out.push({
      rule: "zoom",
      severity: "warning",
      file,
      line: w.line,
      message: `${w.decl} is wider than a 320px screen: zoomed in to 400%, people scroll sideways to read`,
      suggestion: w.decl.startsWith("min") ? `min-width: min(${fmt(w.px)}px, 100%)` : `max-width: 100% beside it`,
    });
  }
  const report = (d: Declaration, message: string, suggestion?: string) =>
    out.push({ rule: "css", severity, file, line: d.line, message: `${d.prop}: ${d.value} — ${message}`, suggestion });

  for (const d of decls) {
    // Each part on its own: in "var(--k-space-48) 20px" the 20px is still checked.
    // A function's result (var, calc…) isn't a part Kerf can judge, so it passes.
    if (ignored.has(d.line)) continue;

    if (SPACE.test(d.prop)) {
      const off = parts(d.value).flatMap((p) => {
        const m = LENGTH.exec(p);
        if (!m) return [];
        const n = px(m);
        return n === 0 || sys.space.includes(n) ? [] : [n];
      });
      if (off.length) {
        const near = nearestInScale(off[0]!, sys.space).replace("nearest: ", "").split(" or ").map((v) => `var(--k-space-${v})`).join(" or ");
        report(d, `${off.map((n) => `${fmt(n)}px`).join(", ")} not in space scale`, near);
      }
      continue;
    }

    if (d.prop === "font-size" || d.prop === "font") {
      // In the shorthand (font: 600 1.1rem/1.3 serif) the size is the first length.
      const size = d.prop === "font" ? fontSize(d.value) : d.value.trim();
      const m = size ? LENGTH.exec(size) : null;
      if (!m) continue;
      const n = px(m);
      const steps = [...sys.text.values()];
      if (steps.some((s) => s.px === n || s.minPx === n)) continue;
      const near = steps.reduce((a, b) => (Math.abs(b.px - n) < Math.abs(a.px - n) ? b : a));
      report(d, d.prop === "font" ? `${size} is not a text step` : "not a text step", `var(--k-text-${near.name})`);
      continue;
    }

    if (COLOUR.test(d.prop)) {
      const raw = parts(d.value).find(isRawColour);
      if (!raw) continue;
      const role = nearestRole(raw, d.prop, sys);
      report(d, `${raw} is not a colour role (it won't follow dark mode or the contrast checks)`, `var(--k-${role ?? "text"})`);
    }
  }
  return out;
}
