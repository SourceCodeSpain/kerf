import { toHex } from "../color/index.js";
import { compile } from "../compiler/index.js";
import {
  ALIGN,
  COLOUR_PROPS,
  FLAGS,
  GRID_PROPS,
  JUSTIFY,
  KEYWORD_PROPS,
  MAX_COLUMNS,
  NUMBER_PROPS,
  NO_BREAKPOINT,
  SHADOWS,
  SPACE_PROPS,
  WEIGHTS,
  TEXT_ALIGN,
  isKeywordProp,
  type System,
  fontNames,
} from "../compiler/system.js";
import type { KerfConfig } from "../config/index.js";
import { has } from "../util.js";

/**
 * What the editor needs from s=: where the value under the cursor is, which
 * words fit at the cursor, and what CSS a word turns into. Plain functions
 * over text and the system, so they're tested without an editor.
 */

export interface SValue {
  /** The attribute value, without quotes. */
  value: string;
  /** Offset of the value's first character in the document. */
  start: number;
}

/** The s="…" value the offset is inside, if any (the offset may sit just before the closing quote). */
export function sValueAt(text: string, offset: number): SValue | undefined {
  // An attribute value is short: look back a little, not through the whole file.
  const from = Math.max(0, offset - 2000);
  const before = text.slice(from, offset);
  let last: RegExpExecArray | undefined;
  for (const m of before.matchAll(/(?<=[\s<])s\s*=\s*(["'])/g)) last = m as RegExpExecArray;
  if (!last) return undefined;
  const quote = last[1]!;
  const start = from + last.index! + last[0].length;
  if (text.slice(start, offset).includes(quote)) return undefined;
  const end = text.indexOf(quote, offset);
  if (end === -1) return undefined;
  const value = text.slice(start, end);
  // Template code ({{ }}, <?= ?>) isn't s= words.
  if (/[<>{}]/.test(value)) return undefined;
  return { value, start };
}

/** Every s= value in a line of text, with its offset in that line. */
export function sValuesIn(line: string): SValue[] {
  return [...line.matchAll(/(?:^|(?<=[\s<]))s\s*=\s*(["'])([^"']*)\1/g)].map((m) => ({
    value: m[2]!,
    start: m.index! + m[0].indexOf(m[1]!) + 1,
  }));
}

export interface Token {
  text: string;
  start: number;
  end: number;
}

export const tokens = (value: string): Token[] =>
  [...value.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length }));

/** "md:pad" -> ["md", "pad"]; "hover:bg-accent" -> ["hover", "bg-accent"]; "pad" -> [undefined, "pad"]. */
function split(t: string): [string | undefined, string] {
  const i = t.indexOf(":");
  return i === -1 || /^\d/.test(t) ? [undefined, t] : [t.slice(0, i), t.slice(i + 1)];
}

const isNumberProp = (p: string) => (NUMBER_PROPS as readonly string[]).includes(p);
const isNumber = (t: string) => /^\d+$/.test(t);

/** The values a prop takes, for the word after it. */
function valuesFor(prop: string, sys: System): string[] | undefined {
  if ((SPACE_PROPS as readonly string[]).includes(prop) || prop === "size") return sys.space.map(String);
  if (prop === "fit") return sys.widths.map(String);
  if (prop === "delay") return ["100", "200", "300", "500"];
  if (prop === "duration") return ["600", "1200", "1600", "2000"];
  if (prop === "cols") return ["1:1", "2:1", "1:2", "3:2", "2:3", "1:auto", "auto:1"];
  if (prop === "font") return fontNames(sys);
  if (prop === "max" || prop === "height" || prop === "min-height") return sys.widths.map(String);
  if ((GRID_PROPS as readonly string[]).includes(prop)) return Array.from({ length: MAX_COLUMNS }, (_, i) => String(i + 1));
  if (prop === "shadow") return SHADOWS.map(String);
  if (isKeywordProp(prop)) return [...KEYWORD_PROPS[prop]];
  if (prop === "ratio") return ["16:9", "4:3", "3:2", "1:1", "21:9", "9:16"];
  if (prop === "round") return ["lg", "full", "none"];
  if (prop === "parallax") return ["8", "12", "16"];
  return undefined;
}

/**
 * Items: a prop with its value ("pad 16", "md:align start"), a component
 * with its variants ("button primary"), or one word. Same grouping as the
 * compiler's parser, with offsets.
 */
export function groups(value: string, sys: System): Token[][] {
  const ts = tokens(value);
  const out: Token[][] = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!;
    const [prefix, bare] = split(t.text);
    const next = ts[i + 1];
    if (!prefix && has(sys.components, bare)) {
      const group = [t];
      const variants = sys.components[bare]!.variants ?? {};
      while (ts[i + 1] && has(variants, ts[i + 1]!.text)) group.push(ts[++i]!);
      out.push(group);
    } else if (next && isNumberProp(bare) && isNumber(next.text)) {
      out.push([t, ts[++i]!]);
    } else if (next && isKeywordProp(bare) && (KEYWORD_PROPS[bare] as readonly string[]).includes(next.text)) {
      out.push([t, ts[++i]!]);
    } else if (next && bare === "ratio" && /^\d/.test(next.text)) {
      out.push([t, ts[++i]!]);
    } else if (next && bare === "cols" && /^(\d|auto)/.test(next.text)) {
      out.push([t, ts[++i]!]);
    } else if (next && bare === "font" && fontNames(sys).includes(next.text)) {
      out.push([t, ts[++i]!]);
    } else if (next && bare === "reveal" && (next.text === "open" || next.text === "line")) {
      out.push([t, ts[++i]!]);
    } else if (next && bare === "round" && (next.text === "full" || next.text === "lg" || next.text === "none")) {
      out.push([t, ts[++i]!]);
    } else if (next && bare === "parallax" && isNumber(next.text)) {
      out.push([t, ts[++i]!]);
    } else {
      out.push([t]);
    }
  }
  return out;
}

export type Kind = "word" | "value" | "component" | "variant" | "colour" | "prefix";

export interface Completion {
  label: string;
  kind: Kind;
  detail?: string;
  /** A colour as #rrggbb (light mode), so the editor can show a swatch. */
  colour?: string;
  /** Open the list again after inserting (a prop waiting for its value, a prefix). */
  again?: boolean;
  /** Ordering: lower first. */
  rank: number;
}

const FLAG_DETAIL: Record<string, string> = {
  menu: "a popover panel of links; a row from a breakpoint",
  prose: "styles Markdown or CMS content inside",
  tabs: "a row of buttons, then a panel for each (needs kerf.js)",
  screen: "at least as tall as the viewport",
  center: "centre the content both ways",
  measure: "a readable line length",
  scroll: "scroll sideways inside, not the page",
  sticky: "stays in view while the page scrolls",
  mono: "the monospace font",
  grow: "take the free space in a row",
  "no-shrink": "keep its size in a row short of space",
  italic: "italic text",
  uppercase: "capital letters",
  truncate: "one line, cut off with …",
  "no-underline": "no underline (not for links in a sentence)",
  cover: "fill the shape, cropping",
  contain: "show all of it inside the shape",
  show: "show again (after hide)",
  hide: "display: none",
  "visually-hidden": "for screen readers only; shown on focus",
  relative: "a place for absolute children to sit in",
  absolute: "placed over the nearest relative parent (top, end…)",
  wrap: "long lines wrap instead of scrolling",
  clip: "cut off what's past the edges (a rounded frame)",
  "scroll-y": "scroll up and down inside, not the page",
  nowrap: "text on one line",
  balance: "lines of about the same length (headings and buttons have it already)",
  pretty: "no last line of one lonely word (paragraphs and lists have it already)",
  tabular: "figures of equal width",
  strike: "struck through",
  lift: "rises on hover and focus, with a deeper shadow",
  reveal: "arrives as it scrolls into view",
  "until-target": "shown only when the URL's #fragment names it",
  fixed: "pinned to the screen (top, bottom, start, end)",
  upright: "not italic",
  drift: "a strip that drifts sideways in a loop (put its content in twice)",
  "drift-pause": "on a checkbox: checked, every drifting strip on the page stops",
  "reveal-open": "a picture that opens as it scrolls into view (written reveal open)",
  "reveal-line": "a ruled row: the rule draws across, then its text (written reveal line)",
  parallax: "a picture in a clip frame moves slower than the page; parallax 12 moves it further (% of its height, 2 to 16, default 6)",
};

const PROP_DETAIL: Record<string, string> = {
  pad: "padding",
  "pad-x": "padding left and right",
  "pad-y": "padding top and bottom",
  "pad-t": "padding top",
  "pad-b": "padding bottom",
  gap: "space between children",
  "gap-x": "space between columns",
  "gap-y": "space between wrapped lines",
  top: "offset from the top (relative, absolute or sticky)",
  bottom: "offset from the bottom (relative, absolute or sticky)",
  start: "offset from the start side (relative, absolute or sticky)",
  end: "offset from the end side (relative, absolute or sticky)",
  "scroll-pad-t": "room kept above what the page scrolls to, for a sticky header (on <html>)",
  height: "this tall, from the width scale",
  stack: "children in a column",
  row: "children in a row that wraps",
  grid: "equal columns",
  span: "across columns",
  max: "at most this wide, centred (self start: against the start edge)",
  shadow: "a shadow: 1, 2 or 3",
  clamp: "at most this many lines, cut off with …",
  "text-align": "text alignment: start, center, end",
  align: "line children up across the layout",
  justify: "spread children along the layout",
  ratio: "a fixed shape (aspect ratio)",
  round: "corners: the brand radius, lg, full, or none",
  size: "width and height, from the space scale",
  fit: "as many columns as fit, each at least this wide",
  delay: "milliseconds before enter starts",
  duration: "milliseconds enter or reveal plays for",
  cols: "grid columns: shares, auto or widths (cols 3:2)",
  font: "one of your fonts (fonts in the config)",
  self: "this child's own alignment across the layout",
  order: "first or last in its layout",
  enter: "arrives when the page loads: rise, fade, open, words or draw",
  width: "a share of the parent's width",
  "min-height": "at least this tall, from the width scale",
  "col-start": "the grid column it starts at",
  "row-span": "across grid rows",
  tracking: "space between letters: tight, normal, wide, wider",
};

/** Words allowed after a breakpoint prefix: layout, spacing, type and borders; not text or background colours, components, prose or menu. */
const atBreakpoint = (c: Completion) =>
  (c.kind !== "colour" || c.label.startsWith("border")) && c.kind !== "component" && c.kind !== "prefix" && c.label !== "prose" && c.label !== "menu" && c.label !== "tabs" &&
  !(NO_BREAKPOINT as readonly string[]).includes(c.label);
/** Words allowed after hover: colours, round and shadow. */
const onHover = (c: Completion) => c.kind === "colour" || c.label === "round" || c.label === "shadow";

function roleHex(sys: System, role: string): { light: string; dark: string } | undefined {
  const c = sys.theme.roles[role];
  return c && { light: toHex(c.light.oklch), dark: toHex(c.dark.oklch) };
}

/** Every word that can start an item. */
function words(sys: System): Completion[] {
  const out: Completion[] = [];
  for (const name of Object.keys(sys.components)) out.push({ label: name, kind: "component", detail: "component", rank: 1 });
  for (const f of FLAGS) out.push({ label: f, kind: "word", detail: FLAG_DETAIL[f], rank: 2 });
  for (const p of [...NUMBER_PROPS, ...Object.keys(KEYWORD_PROPS), "ratio", "cols", ...(fontNames(sys).length ? ["font"] : [])]) {
    out.push({ label: p, kind: "word", detail: PROP_DETAIL[p], again: true, rank: 2 });
  }
  out.push({ label: "round", kind: "word", detail: PROP_DETAIL.round, rank: 2 });
  for (const [name, step] of sys.text) out.push({ label: name, kind: "word", detail: `text size, ${step.px}px`, rank: 3 });
  for (const [name, w] of Object.entries(WEIGHTS)) out.push({ label: name, kind: "word", detail: `weight ${w}`, rank: 3 });
  for (const a of TEXT_ALIGN) out.push({ label: `text-${a}`, kind: "word", detail: `text-align: ${a}`, rank: 3 });
  const roles = Object.keys(sys.theme.roles);
  const colour = (label: string, role: string, what: string) => {
    const hex = roleHex(sys, role);
    out.push({ label, kind: "colour", detail: `${what} · light ${hex?.light} · dark ${hex?.dark}`, colour: hex?.light, rank: 4 });
  };
  for (const r of roles) colour(r, r, "text colour");
  for (const r of roles) colour(`bg-${r}`, r, "background");
  for (const r of roles) colour(`fill-${r}`, r, "SVG fill");
  for (const r of roles) colour(`stroke-${r}`, r, "SVG stroke");
  for (const side of COLOUR_PROPS.filter((p) => p.startsWith("border"))) {
    for (const r of roles) colour(`${side}-${r}`, r, side === "border" ? "1px border" : side === "border-s" ? "2px rule, start side" : `1px border, ${side === "border-t" ? "top" : "bottom"}`);
  }
  for (const b of sys.breakpoints) out.push({ label: `${b.name}:`, kind: "prefix", detail: `from ${b.px}px up`, again: true, rank: 5 });
  out.push({ label: "hover:", kind: "prefix", detail: "on hover and keyboard focus", again: true, rank: 5 });
  out.push({ label: "current:", kind: "prefix", detail: "on the element with aria-current (the page you're on)", again: true, rank: 5 });
  return out;
}

/**
 * The words that fit at `cursor` (an offset in `value`). Each completion is
 * the whole token, prefix included, so it replaces what's typed so far.
 */
export function completionsAt(value: string, cursor: number, sys: System): { items: Completion[]; from: number } {
  const from = value.slice(0, cursor).search(/\S*$/);
  const typed = value.slice(from, cursor);
  const before = tokens(value.slice(0, from));
  const prev = before.at(-1);
  const prevBare = prev ? split(prev.text)[1] : "";

  // A prop waiting for its value: only its values. The value already given
  // (pad 16|) means the prop is done.
  const pending = prev && valuesFor(prevBare, sys);
  const done = before.length >= 2 && valuesFor(split(before.at(-2)!.text)[1], sys)?.includes(prev!.text);
  if (pending && !done && (prevBare !== "round" || !typed || "full".startsWith(typed) || "none".startsWith(typed))) {
    const items: Completion[] = pending.map((v, i) => ({
      label: v,
      kind: "value",
      detail: valueDetail(prevBare, v),
      rank: i,
    }));
    // round's value is optional: everything else can follow it.
    if (prevBare !== "round") return { items, from };
    return { items: [...items, ...words(sys)], from };
  }

  // After a component (or one of its variants): its variants first.
  const variants: Completion[] = [];
  for (let i = before.length - 1; i >= 0; i--) {
    const t = before[i]!.text;
    if (has(sys.components, t)) {
      const used = new Set(before.slice(i + 1).map((x) => x.text));
      for (const v of Object.keys(sys.components[t]!.variants ?? {})) {
        if (!used.has(v)) variants.push({ label: v, kind: "variant", detail: `${t} variant`, rank: 0 });
      }
      break;
    }
    if (!Object.values(sys.components).some((c) => has(c.variants ?? {}, t))) break;
  }

  const [prefix] = split(typed);
  if (prefix !== undefined && typed.includes(":")) {
    const isHover = prefix === "hover" || prefix === "current";
    const fits = words(sys).filter(isHover ? onHover : atBreakpoint);
    return { items: fits.map((c) => ({ ...c, label: `${prefix}:${c.label}` })), from };
  }
  return { items: [...variants, ...words(sys)], from };
}

function valueDetail(prop: string, v: string): string | undefined {
  if ((SPACE_PROPS as readonly string[]).includes(prop)) return `${Number(v) / 16}rem (${v}px)`;
  if (prop === "max" || prop === "height" || prop === "min-height") return `${v}px`;
  if (prop === "grid") return `${v} column${v === "1" ? "" : "s"}`;
  if (prop === "align" && (ALIGN as readonly string[]).includes(v)) return `align-items: ${v === "start" || v === "end" ? `flex-${v}` : v}`;
  if (prop === "justify" && (JUSTIFY as readonly string[]).includes(v)) return `justify-content: ${v === "between" ? "space-between" : v}`;
  if (prop === "shadow") return `var(--k-shadow-${v})`;
  return undefined;
}

export interface HoverInfo {
  /** Markdown. */
  contents: string;
  /** Offsets in the value. */
  start: number;
  end: number;
}

/**
 * What the item under the cursor turns into: its CSS, or the problem with it.
 * Compiled on its own, so the CSS is exactly what a build writes for it.
 */
export function hoverAt(value: string, cursor: number, config: KerfConfig, sys: System): HoverInfo | undefined {
  const group = groups(value, sys).find((g) => cursor >= g[0]!.start && cursor <= g.at(-1)!.end);
  if (!group) return undefined;
  const item = group.map((t) => t.text).join(" ");
  const r = compile(config, [{ path: "hover.html", source: `<div s="${item}"></div>` }]);
  const start = group[0]!.start;
  const end = group.at(-1)!.end;
  const problem = r.diagnostics.find((d) => d.rule === "syntax");
  if (problem) {
    const fix = problem.suggestion ? ` → ${problem.suggestion.startsWith("nearest") ? "" : "try "}${problem.suggestion}` : "";
    return { contents: `**${problem.message}**${fix}`, start, end };
  }
  const classes = /class="([^"]*)"/.exec(r.files[0]?.html ?? "")?.[1]?.split(/\s+/) ?? [];
  const css = rulesFor(r.css, classes);
  const lines = [`\`\`\`css\n${css}\n\`\`\``];
  const [, bare] = split(group[0]!.text);
  const role = [bare, bare.replace(/^(bg|border-t|border-b|border)-/, "")].find((x) => has(sys.theme.roles, x));
  if (role) {
    const hex = roleHex(sys, role)!;
    lines.push(`\`${role}\`: light ${hex.light}, dark ${hex.dark}`);
  }
  return { contents: lines.join("\n\n"), start, end };
}

/** The rules (and @media blocks) of a stylesheet that use any of these classes. */
export function rulesFor(css: string, classes: string[]): string {
  const uses = (sel: string) =>
    classes.some((c) => new RegExp(`\\.${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(sel));
  const out: string[] = [];
  for (const block of topLevel(css)) {
    if (block.startsWith("@media") || block.startsWith("@supports")) {
      const open = block.indexOf("{");
      const inner = topLevel(block.slice(open + 1, block.lastIndexOf("}"))).filter((b) => uses(b.slice(0, b.indexOf("{"))));
      if (inner.length) out.push(`${block.slice(0, open).trim()} {\n${inner.map((b) => b.replace(/^/gm, "  ")).join("\n")}\n}`);
    } else if (uses(block.slice(0, block.indexOf("{")))) {
      out.push(block);
    }
  }
  return out.join("\n");
}

/** Top-level rules and at-rule blocks of a stylesheet, as text. */
function topLevel(css: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) {
      out.push(css.slice(start, i + 1).trim());
      start = i + 1;
    }
  }
  return out.filter(Boolean);
}
