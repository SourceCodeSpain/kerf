import { ON_DEMAND_ROLES, canShade, resolveColor, stateRef, type Mode, type ResolvedColor } from "../theme/index.js";
import { contrastRatio } from "../color/index.js";
import type { ComponentProps, FontDef, ShadowLayer } from "../config/index.js";
import { has } from "../util.js";
import { atomClass } from "./items.js";
import {
  FLUID_MAX_VIEWPORT,
  FLUID_MIN_VIEWPORT,
  KEYWORD_PROPS,
  PROPS,
  WEIGHTS,
  SHADOWS,
  WIDTH_PERCENT,
  TRACKING_EM,
  MAX_WORDS,
  propsToAtoms,
  fontFiles,
  shadeVar,
  shadeRef,
  validateAtom,
  isProblem,
  type Atom,
  type System,
  type TextStep,
  DEFAULT_PARALLAX,
} from "./system.js";

/** Everything markup asked for: the CSS covers exactly this. */
const LAYOUTS = new Set(["stack", "row", "grid", "cols", "fit"]);

export interface Usage {
  /** Component name -> variants used. */
  components: Map<string, Set<string>>;
  /** Atom class name -> atom. */
  atoms: Map<string, Atom>;
  /** Breakpoint name -> (atom class name -> atom), for md:pad 32 and the like. */
  responsive: Map<string, Map<string, Atom>>;
  /** Atom class name -> atom, for hover:bg-accent and the like. */
  hover: Map<string, Atom>;
  /** current: utilities, for the element with aria-current. */
  current: Map<string, Atom>;
  /** Breakpoint -> layout classes of menus that become an ordinary layout there. */
  menuInline: Map<string, Set<string>>;
  /** Markup has form fields, so the stylesheet includes their base styles. */
  fields: boolean;
  /** Markup has code (pre, code, kbd, samp). */
  code: boolean;
  /** Markup has tables. */
  tables: boolean;
  /** Markup has <summary> (in <details>). */
  disclosures: boolean;
  dialogs: boolean;
  /** Layout classes (stack, row, grid) that are, or may be, on a <ul> or <ol>. */
  listLayouts: Set<string>;
  /** Custom properties your own stylesheets use (`var(--k-surface-info)`: "surface-info"). */
  vars: Set<string>;
}

export function emptyUsage(): Usage {
  return { components: new Map(), atoms: new Map(), responsive: new Map(), hover: new Map(), current: new Map(), menuInline: new Map(), fields: false, code: false, tables: false, disclosures: false, dialogs: false, listLayouts: new Set(), vars: new Set() };
}

/** Record a utility: at a breakpoint, on hover or the current item, or everywhere. */
export function useAtom(usage: Usage, atom: Atom, bp?: string, state?: "hover" | "current"): void {
  if (state) {
    usage[state].set(atomClass(atom, state), atom);
    return;
  }
  if (!bp) {
    usage.atoms.set(atomClass(atom), atom);
    return;
  }
  const map = usage.responsive.get(bp) ?? new Map<string, Atom>();
  map.set(atomClass(atom, bp), atom);
  usage.responsive.set(bp, map);
}

/**
 * Note a stack, row or grid that may lay out a list, so the list loses its
 * bullets: on a <ul> or <ol>, or where Kerf can't see the element (a
 * component, a custom element, a class in template code).
 */
export function useListLayout(usage: Usage, atom: Atom, bp?: string, state?: "hover" | "current"): void {
  if (!state && LAYOUTS.has(atom.prop)) usage.listLayouts.add(atomClass(atom, bp));
}

/** Union of several files' usage (the dev server keeps one per page). */
export function mergeUsage(usages: Iterable<Usage>): Usage {
  const out = emptyUsage();
  for (const u of usages) {
    for (const [k, a] of u.atoms) out.atoms.set(k, a);
    for (const [k, a] of u.hover) out.hover.set(k, a);
    for (const [k, a] of u.current) out.current.set(k, a);
    for (const [bp, classes] of u.menuInline) {
      const set = out.menuInline.get(bp) ?? new Set<string>();
      classes.forEach((c) => set.add(c));
      out.menuInline.set(bp, set);
    }
    out.fields ||= u.fields;
    out.code ||= u.code;
    out.tables ||= u.tables;
    out.disclosures ||= u.disclosures;
    out.dialogs ||= u.dialogs;
    u.vars.forEach((v) => out.vars.add(v));
    u.listLayouts.forEach((c) => out.listLayouts.add(c));
    for (const [bp, atoms] of u.responsive) {
      const map = out.responsive.get(bp) ?? new Map<string, Atom>();
      for (const [k, a] of atoms) map.set(k, a);
      out.responsive.set(bp, map);
    }
    for (const [name, variants] of u.components) {
      const set = out.components.get(name) ?? new Set<string>();
      variants.forEach((v) => set.add(v));
      out.components.set(name, set);
    }
  }
  return out;
}

/** px -> rem, so sizes follow the reader's font-size setting. */
export function rem(px: number): string {
  if (px === 0) return "0";
  return `${Number((px / 16).toFixed(4))}rem`;
}

const role = (r: string) => `var(--k-${r})`;

/**
 * A text step's font-size: fixed, or fluid between minPx (at the narrow
 * viewport) and px (at the wide one). The middle term mixes rem and vw so
 * the text still grows when the reader zooms (WCAG 1.4.4).
 */
export function fontSize(s: TextStep): string {
  if (s.minPx >= s.px) return rem(s.px);
  const slope = (s.px - s.minPx) / (FLUID_MAX_VIEWPORT - FLUID_MIN_VIEWPORT);
  const intercept = s.minPx - slope * FLUID_MIN_VIEWPORT;
  const vw = Number((slope * 100).toFixed(4));
  return `clamp(${rem(s.minPx)}, ${rem(intercept)} + ${vw}vw, ${rem(s.px)})`;
}

export function atomDeclarations(a: Atom, sys: System): string[] {
  switch (a.prop) {
    case "pad":
      return [`padding: ${rem(a.value)}`];
    case "pad-x":
      return [`padding-inline: ${rem(a.value)}`];
    case "pad-y":
      return [`padding-block: ${rem(a.value)}`];
    case "pad-t":
      return [`padding-block-start: ${rem(a.value)}`];
    case "pad-b":
      return [`padding-block-end: ${rem(a.value)}`];
    case "gap":
      return [`gap: ${rem(a.value)}`];
    case "gap-x":
      return [`column-gap: ${rem(a.value)}`];
    case "gap-y":
      return [`row-gap: ${rem(a.value)}`];
    case "top":
      return [`inset-block-start: ${rem(a.value)}`];
    case "scroll-pad-t":
      return [`scroll-padding-block-start: ${rem(a.value)}`];
    case "bottom":
      return [`inset-block-end: ${rem(a.value)}`];
    case "start":
      return [`inset-inline-start: ${rem(a.value)}`];
    case "end":
      return [`inset-inline-end: ${rem(a.value)}`];
    case "relative":
      return ["position: relative"];
    case "absolute":
      return ["position: absolute"];
    case "fixed":
      // Pinned to the screen (a cookie bar, a chat button), above sticky
      // headers (2) and other sticky things (1).
      return ["position: fixed", "z-index: 3"];
    case "height":
      return [`height: ${rem(a.value)}`];
    case "min-height":
      return [`min-height: ${rem(a.value)}`];
    case "col-start":
      return [`grid-column-start: ${a.value}`];
    case "row-span":
      return [`grid-row: span ${a.value} / span ${a.value}`];
    case "size":
      // A square that keeps its size in a row: icons, avatars, number badges.
      return [`width: ${rem(a.value)}`, `height: ${rem(a.value)}`, "flex-shrink: 0"];
    case "width":
      return [`width: ${WIDTH_PERCENT[a.value]}`];
    case "cols":
      return ["display: grid", `grid-template-columns: ${colsTracks(a.value, sys)}`, "align-items: var(--k-align, stretch)"];
    case "fit":
      // As many columns as fit, none narrower than the width (or the screen, if that's narrower).
      return ["display: grid", `grid-template-columns: repeat(auto-fill, minmax(min(100%, ${rem(a.value)}), 1fr))`, "align-items: var(--k-align, stretch)"];
    case "self":
      // Start or end also undoes max's centring: "max 640 self start" is a
      // capped width against the start edge.
      return [
        `align-self: ${a.value}`,
        ...(a.value === "start" ? ["margin-inline-start: 0"] : a.value === "end" ? ["margin-inline-end: 0"] : []),
      ];
    case "order":
      return [`order: ${a.value === "first" ? -1 : 1}`];
    case "clip":
      // clip, not hidden: a hidden box is a scroll box, and a parallax or
      // reveal inside it would follow that box instead of the page.
      return ["overflow: clip"];
    case "scroll-y":
      return ["overflow-x: hidden", "overflow-y: auto"];
    case "nowrap":
      return ["white-space: nowrap"];
    case "balance":
      return ["text-wrap-style: balance"];
    case "pretty":
      return ["text-wrap-style: pretty"];
    case "tabular":
      return ["font-variant-numeric: tabular-nums"];
    case "strike":
      return ["text-decoration-line: line-through"];
    case "font":
      return [`font-family: var(--k-font-${a.value})`];
    case "fill":
      return [`fill: ${role(a.value)}`];
    case "stroke":
      return [`stroke: ${role(a.value)}`];
    // Motion and #target: their rules are written apart (motionRules), inside
    // prefers-reduced-motion where they move.
    case "lift":
    case "enter":
    case "reveal":
    case "reveal-open":
    case "reveal-line":
    case "parallax":
    case "drift":
    case "drift-pause":
    case "until-target":
      return [];
    case "delay":
      return [`--k-delay: ${a.value}ms`];
    case "duration":
      return [`--k-duration: ${a.value}ms`];
    case "wrap":
      // Long lines wrap at spaces, and a long word or URL breaks rather
      // than widening the page.
      return ["white-space: pre-wrap", "overflow-wrap: anywhere"];
    // stack, row and grid set every property the others do, so
    // "stack 16 md:row 24 lg:grid 3" switches cleanly at each breakpoint.
    // Their default alignment yields to an explicit "align" via --k-align,
    // which a breakpoint's later rule would otherwise override.
    case "stack":
      return [
        "display: flex",
        "flex-direction: column",
        "flex-wrap: nowrap",
        "align-items: var(--k-align, stretch)",
        `gap: ${rem(a.value)}`,
      ];
    case "row":
      return [
        "display: flex",
        "flex-direction: row",
        "flex-wrap: wrap",
        "align-items: var(--k-align, center)",
        `gap: ${rem(a.value)}`,
      ];
    case "grid":
      return [
        "display: grid",
        `grid-template-columns: repeat(${a.value}, minmax(0, 1fr))`,
        "align-items: var(--k-align, stretch)",
      ];
    case "span":
      return [`grid-column: span ${a.value} / span ${a.value}`];
    case "align":
      return [`--k-align: ${a.value}`, `align-items: ${a.value}`];
    case "justify":
      return [`justify-content: ${a.value === "between" ? "space-between" : a.value}`];
    case "max":
      return [`max-width: ${rem(a.value)}`, "width: 100%", "margin-inline: auto"];
    case "measure":
      return ["max-width: 65ch"];
    case "scroll":
      return ["overflow-x: auto", "max-width: 100%"];
    case "hide":
      return ["display: none"];
    case "show":
      // Back to the element's own display (block for div, inline for span…).
      return ["display: revert"];
    case "visually-hidden":
      // Off screen but read aloud; the rule only applies while it has no
      // keyboard focus (see utilityRules), so a skip link appears when tabbed to.
      return [
        "position: absolute",
        "width: 1px",
        "height: 1px",
        "margin: -1px",
        "padding: 0",
        "overflow: hidden",
        "clip-path: inset(50%)",
        "white-space: nowrap",
        "border: 0",
      ];
    case "text": {
      const s = sys.text.get(a.value)!;
      const decls = [`font-size: ${fontSize(s)}`, `line-height: ${s.lineHeight}`];
      if (s.tracking) decls.push(`letter-spacing: ${s.tracking}em`);
      return decls;
    }
    case "prose":
      // The container itself; what's inside is styled by proseRules.
      return ["overflow-wrap: break-word"];
    case "tabs":
      // The container; its tab list and panels are styled by tabsRules.
      return ["display: block"];
    case "menu":
      // The open panel: full width across the top of the screen, above the
      // page (popover's top layer), scrolling if the links don't fit. Its
      // background is set in markup to what the menu sits on (see html.ts).
      return [
        "position: fixed",
        "inset: 0 0 auto 0",
        "width: auto",
        "height: auto",
        "max-height: 100dvh",
        "margin: 0",
        `padding: ${rem(8)} ${rem(24)} ${rem(16)}`,
        "border: 0",
        `border-bottom: 1px solid ${has(sys.theme.roles, "border") ? role("border") : "currentColor"}`,
        // popover sets CanvasText; the theme's text colour comes from the page.
        "color: inherit",
        "overflow-y: auto",
        "list-style: none",
      ];
    case "screen":
      // dvh tracks mobile browser bars; vh is the fallback for older browsers.
      return ["min-height: 100vh", "min-height: 100dvh"];
    case "center":
      return ["display: grid", "place-items: center"];
    case "weight":
      return [`font-weight: ${WEIGHTS[a.value]}`];
    case "fg":
      return [`color: ${role(a.value)}`];
    case "bg":
      return [`background-color: ${role(a.value)}`];
    case "border":
      return [`border: 1px solid ${role(a.value)}`];
    case "border-t":
      return [`border-top: 1px solid ${role(a.value)}`];
    case "border-b":
      return [`border-bottom: 1px solid ${role(a.value)}`];
    case "border-s":
      // The start side (left in English): a quote's or a callout's rule.
      return [`border-inline-start: 2px solid ${role(a.value)}`];
    case "sticky":
      // align-self: in a grid or flex row the item would otherwise stretch
      // to the row's height and have nowhere to stick.
      // z-index: it stays above what scrolls under it, positioned or not.
      // A sticky <header> is 2 (see :where(header)), so a sticky sidebar
      // scrolling away under it never paints over it.
      return ["position: sticky", "top: 0", "align-self: start", "z-index: var(--k-z, 1)"];
    case "mono":
      return ["font-family: var(--k-font-mono)"];
    case "grow":
      // From zero, so in a wrapping row it stays on the line and takes the
      // space left, instead of wrapping onto a line of its own first.
      return ["flex: 1 1 0"];
    case "no-shrink":
      return ["flex-shrink: 0"];
    case "italic":
      return ["font-style: italic"];
    case "upright":
      return ["font-style: normal"];
    case "tracking":
      return [`letter-spacing: ${TRACKING_EM[a.value]}`];
    case "uppercase":
      // Capitals read tighter: a little space between them helps.
      return ["text-transform: uppercase", "letter-spacing: 0.04em"];
    case "text-align":
      return [`text-align: ${a.value}`];
    case "truncate":
      // min-width: 0 lets it shrink inside a row or grid instead of widening it.
      return ["overflow: hidden", "text-overflow: ellipsis", "white-space: nowrap", "min-width: 0"];
    case "clamp":
      return [
        "display: -webkit-box",
        "-webkit-box-orient: vertical",
        `-webkit-line-clamp: ${a.value}`,
        `line-clamp: ${a.value}`,
        "overflow: hidden",
      ];
    case "no-underline":
      return ["text-decoration: none"];
    case "shadow":
      return [`box-shadow: var(--k-shadow-${a.value})`];
    case "ratio":
      return [`aspect-ratio: ${a.value.replace(":", " / ")}`];
    case "cover":
      return ["object-fit: cover"];
    case "contain":
      return ["object-fit: contain"];
    case "round":
      return [`border-radius: ${a.value === "full" ? "9999px" : a.value === "lg" ? "calc(var(--k-radius) * 3)" : a.value === "none" ? "0" : "var(--k-radius)"}`];
  }
}

/** `cols 3:2` -> minmax(0, 3fr) minmax(0, 2fr); auto stays auto; a width is that wide. */
export function colsTracks(value: string, sys: System): string {
  return value
    .split(":")
    .map((t) => (t === "auto" ? "auto" : Number(t) > 12 && sys.widths.includes(Number(t)) ? rem(Number(t)) : `minmax(0, ${t}fr)`))
    .join(" ");
}

const GENERIC: Record<NonNullable<FontDef["generic"]>, string> = {
  "sans-serif": 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  monospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
};

const quoteFamily = (f: string) => `"${f.replace(/"/g, "")}"`;

/** A font's stack: the family, its resized fallback, then the generic fonts. */
export function ownFontStack(def: FontDef): string {
  const fam = [quoteFamily(def.family)];
  if (def.fallback?.local.length) fam.push(quoteFamily(`${def.family} fallback`));
  return `${fam.join(", ")}, ${GENERIC[def.generic ?? "sans-serif"]}`;
}

const fontFormat = (src: string) =>
  /\.woff2(\?|#|$)/.test(src) ? "woff2" : /\.woff(\?|#|$)/.test(src) ? "woff" : /\.otf(\?|#|$)/.test(src) ? "opentype" : "truetype";
const face = (decls: string[]) => `@font-face {\n${decls.map((d) => `  ${d};`).join("\n")}\n}`;

/** @font-face for each file, and the fallback resized to the font's metrics. */
export function fontFaceRules(sys: System, options: CssOptions = {}): string[] {
  const out: string[] = [];
  const files = new Map(fontFiles(sys).map((f) => [f.font, f]));
  for (const def of Object.values(sys.fonts)) {
    for (const f of def.files ?? []) {
      const own = files.get(f);
      const src = own ? (options.fontUrl ?? defaultFontUrl)(own) : f.src;
      if (!src) continue;
      const decls = [`font-family: ${quoteFamily(def.family)}`, `src: url("${src}") format("${fontFormat(own?.path ?? src)}")`];
      if (f.style) decls.push(`font-style: ${f.style}`);
      if (f.weight !== undefined) decls.push(`font-weight: ${f.weight}`);
      if (f.stretch) decls.push(`font-stretch: ${f.stretch}`);
      // The fallback shows at once and the font swaps in when it arrives.
      decls.push(`font-display: ${f.display === "optional" ? "optional" : "swap"}`);
      if (f.unicodeRange) decls.push(`unicode-range: ${f.unicodeRange}`);
      out.push(face(decls));
    }
    const fb = def.fallback;
    if (fb?.local.length) {
      const decls = [`font-family: ${quoteFamily(`${def.family} fallback`)}`, `src: ${fb.local.map((l) => `local(${quoteFamily(l)})`).join(", ")}`];
      if (fb.style) decls.push(`font-style: ${fb.style}`);
      if (fb.weight !== undefined) decls.push(`font-weight: ${fb.weight}`);
      if (fb.sizeAdjust !== undefined) decls.push(`size-adjust: ${fb.sizeAdjust}%`);
      if (fb.ascent !== undefined) decls.push(`ascent-override: ${fb.ascent}%`);
      if (fb.descent !== undefined) decls.push(`descent-override: ${fb.descent}%`);
      if (fb.lineGap !== undefined) decls.push(`line-gap-override: ${fb.lineGap}%`);
      out.push(face(decls));
    }
  }
  return out;
}

/** brand.font or brand.mono: one of your fonts by name, one family, or a full stack. */
function brandStack(font: string | undefined, sys: System, system: string): string {
  if (font && has(sys.fonts, font)) return ownFontStack(sys.fonts[font]!);
  return fontStack(font, system);
}

function propsDeclarations(props: ComponentProps, sys: System): string[] {
  const decls: string[] = [];
  for (const [prop, value] of propsToAtoms(props)) {
    const a = validateAtom(prop, value, sys);
    if (!isProblem(a)) decls.push(...atomDeclarations(a, sys));
  }
  if (props.radius) decls.push("border-radius: var(--k-radius)");
  return decls;
}

const rule = (selector: string, decls: string[]) =>
  decls.length ? `${selector} {\n${decls.map((d) => `  ${d};`).join("\n")}\n}` : "";

/** A monospace stack that avoids the browser's shrunken default monospace size. */
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
const SYSTEM = "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif";

/**
 * brand.font (and brand.mono) is either one family ("Inter", "IBM Plex
 * Mono"), which gets a system stack as fallback, or a full stack with
 * commas, used as written.
 */
export function fontStack(font?: string, system = SYSTEM): string {
  if (!font?.trim()) return system;
  if (font.includes(",")) return font.trim();
  const name = font.trim().replace(/^["']|["']$/g, "");
  const quoted = /^[\w-]+$/.test(name) ? name : `"${name.replace(/"/g, "")}"`;
  return `${quoted}, ${system}`;
}

/**
 * Background shades used by interactive components: role -> shade counts
 * (hover = n, active = n + 1).
 */
function usedShades(usage: Usage, sys: System): Map<string, Set<number>> {
  const shades = new Map<string, Set<number>>();
  for (const [name, variants] of usage.components) {
    const def = sys.components[name]!;
    if (!def.interactive) continue;
    const n = def.hover ?? 1;
    for (const props of [def.base ?? {}, ...[...variants].map((v) => def.variants?.[v] ?? {})]) {
      if (!props.bg) continue;
      const set = shades.get(props.bg) ?? new Set();
      set.add(n).add(n + 1);
      shades.set(props.bg, set);
    }
  }
  return shades;
}

/**
 * Shadows, tinted with the darkest neutral (the brand hue, faintly) rather
 * than grey, and stronger in dark mode, where a faint one disappears.
 */
function shadowVariables(mode: Mode, sys: System): string[] {
  let tint = "rgb(0 0 0)";
  try {
    tint = resolveColor(sys.shadows.tint, sys.theme.palettes).css;
  } catch {
    // A bad shadows.tint is reported with the config; black until it's fixed.
  }
  // Rounded: 0.1 * 3 is 0.30000000000000004 in floating point.
  const c = (alpha: number) => tint.replace(/\)$/, ` / ${mode === "dark" ? Math.min(1, Math.round(alpha * 300) / 100) : alpha})`);
  const px = (n = 0) => (n === 0 ? "0" : `${n}px`);
  const layer = (l: ShadowLayer) => [px(l.x), px(l.y), px(l.blur), ...(l.spread ? [px(l.spread)] : []), c(l.alpha)].join(" ");
  return SHADOWS.map((n) => `--k-shadow-${n}: ${sys.shadows.levels[n].map(layer).join(", ")}`);
}

function rootVariables(mode: Mode, sys: System, shades: Map<string, Set<number>>): string[] {
  const vars = Object.entries(sys.theme.roles).map(([name, c]) => `--k-${name}: ${c[mode].css}`);
  vars.push(...shadowVariables(mode, sys));
  for (const [r, counts] of shades) {
    for (const n of [...counts].sort((a, b) => a - b)) {
      const ref = shadeRef(sys, r, mode, n);
      if (ref) vars.push(`${shadeVar(r, n)}: ${resolveColor(ref, sys.theme.palettes).css}`);
    }
  }
  return vars;
}

/**
 * For people who ask their system for more contrast (prefers-contrast: more):
 * text roles move to 7:1 on the page's surfaces (AAA) and the border role to
 * 3:1, each to the nearest shade further from the page that gets there.
 * Roles that already do are left as they are.
 */
function moreContrastVariables(mode: Mode, sys: System): string[] {
  const roles = sys.theme.roles;
  const surfaces = ["surface", "surface-raised"].filter((r) => has(roles, r)).map((r) => roles[r]![mode].oklch);
  if (!surfaces.length) return [];
  const ratio = (c: ResolvedColor) => Math.min(...surfaces.map((s) => contrastRatio(c.oklch, s)));
  const out: string[] = [];
  for (const [name, c] of Object.entries(roles)) {
    const target = /^text(-|$)/.test(name) ? 7 : name === "border" ? 3 : 0;
    if (!target || ratio(c[mode]) >= target) continue;
    let best: ResolvedColor | undefined;
    for (let n = 1; n < 11; n++) {
      const ref = stateRef(c[mode].ref, mode, n);
      if (!ref) break;
      best = resolveColor(ref, sys.theme.palettes);
      if (ratio(best) >= target) break;
    }
    if (best && best.css !== c[mode].css) out.push(`--k-${name}: ${best.css}`);
  }
  return out;
}

function componentRules(name: string, variant: string | undefined, sys: System): string[] {
  const def = sys.components[name]!;
  const props = (variant ? def.variants?.[variant] : def.base) ?? {};
  const selector = variant ? `.k-${name}--${variant}` : `.k-${name}`;
  // Interactive components work on <a> and <button> alike: a box whose padding
  // counts toward its height (the tap target), no underline, the page font.
  const reset =
    def.interactive && !variant
      ? [
          "display: inline-flex",
          "align-items: center",
          "justify-content: center",
          "text-decoration: none",
          // A <button>'s own font, colour, box and background are the
          // browser's (13px, grey): start from the page's and the recipe's.
          "font: inherit",
          "color: inherit",
          "background-color: transparent",
          "border: 0",
          "cursor: pointer",
          // The tap target whatever is inside: an icon-only button has no line of text to make it tall.
          `min-height: ${rem(sys.tapTarget)}`,
          `min-width: ${rem(sys.tapTarget)}`,
          // A label breaks between words, never inside one, even under an
          // ancestor's "wrap" (overflow-wrap: anywhere is inherited, and in a
          // table cell it lets the column shrink to one letter).
          "overflow-wrap: break-word",
          "text-wrap-style: balance",
        ]
      : [];
  const out = [rule(selector, [...reset, ...propsDeclarations(props, sys)])];
  // In forced colours (Windows contrast themes) backgrounds go: a recipe
  // drawn by its background alone would be bare text. A border shows its
  // edge there, and only there (WCAG 1.4.11).
  if (def.interactive && !variant && !props.border) {
    out.push(`@media (forced-colors: active) {\n${rule(selector, ["border: 1px solid ButtonText"]).replace(/^/gm, "  ")}\n}`);
  }
  if (def.interactive) {
    const n = def.hover ?? 1;
    if (props.bg && canShade(sys.theme.roles[props.bg]!.light.ref)) {
      out.push(rule(`${selector}:hover`, [`background-color: var(${shadeVar(props.bg, n)})`]));
      out.push(rule(`${selector}:active`, [`background-color: var(${shadeVar(props.bg, n + 1)})`]));
    }
    if (!variant) {
      const ring = has(sys.theme.roles, "focus") ? "focus" : has(sys.theme.roles, "accent") ? "accent" : "text";
      out.push(
        rule(`${selector}:focus-visible`, [`outline: 2px solid ${role(ring)}`, "outline-offset: 2px"]),
      );
    }
  }
  return out.filter(Boolean);
}

/**
 * A disabled interactive component: muted text on the raised surface (a
 * pair the config check covers), no hover change, a not-allowed cursor.
 * aria-disabled covers links, which have no disabled attribute.
 */
function disabledRule(name: string, sys: System): string {
  const r = (role: string, fallback: string) => (has(sys.theme.roles, role) ? `var(--k-${role})` : fallback);
  const sel = `.k-${name}:is(:disabled, [aria-disabled="true"])`;
  return rule(`${sel},\n${sel}:hover,\n${sel}:active`, [
    `background-color: ${r("surface-raised", "transparent")}`,
    `color: ${r("text-muted", "inherit")}`,
    `border-color: ${r("border", "currentColor")}`,
    "cursor: not-allowed",
  ]);
}

/** Inputs that are text boxes (not checkboxes, buttons, pickers…). */
const TEXT_FIELD =
  "input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], " +
  "[type=submit], [type=button], [type=reset], [type=image], [type=hidden]), select, textarea";

/**
 * Base styles for form fields, from the theme: themed in dark mode, at least
 * the tap target tall, edges in border-field (3:1, checked in config),
 * placeholders in text-muted (4.5:1), a focus ring like buttons, and an
 * invalid state that changes thickness as well as colour. All in :where(),
 * so any class wins.
 */
function fieldRules(sys: System): string[] {
  const role = (r: string, fallback: string) => (has(sys.theme.roles, r) ? `var(--k-${r})` : fallback);
  const ring = has(sys.theme.roles, "focus") ? "var(--k-focus)" : has(sys.theme.roles, "accent") ? "var(--k-accent)" : "var(--k-text)";
  return [
    rule(":where(input, select, textarea, button)", ["font: inherit", "color: inherit"]),
    rule(`:where(${TEXT_FIELD})`, [
      `min-height: ${rem(sys.tapTarget)}`,
      `padding: ${rem(8)} ${rem(12)}`,
      `border: 1px solid ${role("border-field", "currentColor")}`,
      "border-radius: var(--k-radius)",
      "background-color: var(--k-surface)",
      "color: var(--k-text)",
    ]),
    rule(":where(textarea)", ["resize: vertical"]),
    rule(":where(input, textarea)::placeholder", [`color: ${role("text-muted", "inherit")}`, "opacity: 1"]),
    rule(":where(input, select, textarea):focus-visible", [`outline: 2px solid ${ring}`, "outline-offset: 2px"]),
    rule(":where(input, select, textarea):disabled", [
      `background-color: ${role("surface-raised", "transparent")}`,
      "cursor: not-allowed",
    ]),
    rule(':where(input, select, textarea)[aria-invalid="true"]', [
      `border-color: ${role("text-danger", "currentColor")}`,
      // Twice as thick, without moving the layout: not colour alone (WCAG 1.4.1).
      `box-shadow: inset 0 0 0 1px ${role("text-danger", "currentColor")}`,
    ]),
    // Forced colours drop the shadow and the red: a thicker border is what's left to tell it apart.
    `@media (forced-colors: active) {\n${rule(':where(input, select, textarea)[aria-invalid="true"]', ["border-width: 3px"]).replace(/^/gm, "  ")}\n}`,
    rule(":where(input[type=checkbox], input[type=radio])", [
      `accent-color: ${ring}`,
      `width: ${rem(20)}`,
      `height: ${rem(20)}`,
      "margin: 0",
      // Beside a long label the box keeps its size instead of being squeezed.
      "flex-shrink: 0",
    ]),
    // The label around a checkbox or radio is its tap target: a whole row,
    // tall enough for a finger, the box centred against the first line.
    rule(":where(label:has(> input[type=checkbox], > input[type=radio]))", [
      "display: flex",
      "align-items: center",
      `gap: ${rem(8)}`,
      `min-height: ${rem(sys.tapTarget)}`,
      "cursor: pointer",
    ]),
    // A slider's thumb is small; its box is as tall as any other control.
    rule(":where(input[type=range])", [`accent-color: ${ring}`, `min-height: ${rem(sys.tapTarget)}`, "margin: 0"]),
  ];
}

/**
 * Code blocks: a raised panel that scrolls sideways inside itself, so a long
 * line never widens the page on a phone. Text on surface-raised is checked
 * in config. Inline code gets a light tint of the same.
 */
function codeRules(sys: System): string[] {
  const raised = has(sys.theme.roles, "surface-raised") ? "var(--k-surface-raised)" : "transparent";
  const edge = has(sys.theme.roles, "border") ? "1px solid var(--k-border)" : "0";
  return [
    rule(":where(code, kbd, samp, pre)", ["font-family: var(--k-font-mono)", "font-size: 1em"]),
    rule(":where(pre)", [
      "overflow-x: auto",
      "max-width: 100%",
      `padding: ${rem(16)}`,
      `background-color: ${raised}`,
      `border: ${edge}`,
      "border-radius: var(--k-radius)",
      "tab-size: 2",
      // A step smaller than the text around it: more of each line fits on a phone.
      "font-size: 0.875em",
    ]),
    rule(":where(:not(pre) > code)", [
      `background-color: ${raised}`,
      "padding: 0.1em 0.3em",
      "border-radius: var(--k-radius)",
    ]),
  ];
}

/** <details>: the summary is a control, so it gets a tap target, a pointer and a focus ring. */
function disclosureRules(sys: System, ring: string): string[] {
  return [
    // align-content centres the text in the tap height and, unlike flex,
    // keeps the summary a list-item, so its disclosure triangle stays.
    rule(":where(summary)", [`min-height: ${rem(sys.tapTarget)}`, "align-content: center", "cursor: pointer"]),
    rule(":where(summary):focus-visible", [`outline: 2px solid ${ring}`, "outline-offset: 2px"]),
  ];
}

/**
 * Tabs: the first child is the tab list, the rest are panels. Until kerf.js
 * gives the list role="tablist" it's hidden, so without JavaScript every
 * panel shows, one after another. The selected tab is underlined in the
 * text's own colour, so it reads on any background. Tabs stay on one line:
 * on a narrow screen the row scrolls sideways rather than wrapping, since a
 * wrapped row puts the underline in the middle of the group.
 */
function tabsRules(sys: System, ring: string): string[] {
  const t = ":where(.k-tabs > [role=\"tablist\"] > [role=\"tab\"])";
  return [
    rule(":where(.k-tabs > :first-child:not([role=\"tablist\"]))", ["display: none"]),
    rule(":where(.k-tabs > [role=\"tablist\"])", [
      "display: flex",
      "overflow-x: auto",
      "scrollbar-width: thin",
      `border-bottom: 1px solid ${has(sys.theme.roles, "border") ? "var(--k-border)" : "currentColor"}`,
      "margin-bottom: var(--k-space-16)",
    ]),
    rule(t, [
      "appearance: none",
      "background: none",
      "border: 0",
      "border-bottom: 3px solid transparent",
      "flex: none",
      "white-space: nowrap",
      "padding: var(--k-space-8) var(--k-space-16)",
      `min-height: ${rem(sys.tapTarget)}`,
      "color: inherit",
      "font: inherit",
      "cursor: pointer",
    ]),
    rule(`${t}[aria-selected="true"]`, ["border-bottom-color: currentColor"]),
    // Forced colours paint every border, the transparent ones too: only the
    // selected tab keeps its line.
    `@media (forced-colors: active) {\n${[
      rule(t, ["border-bottom-style: none", "padding-bottom: calc(var(--k-space-8) + 3px)"]),
      rule(`${t}[aria-selected="true"]`, ["border-bottom-style: solid", "border-bottom-color: CanvasText", "padding-bottom: var(--k-space-8)"]),
    ].join("\n").replace(/^/gm, "  ")}\n}`,
    // Inside the tab: the row scrolls, so a ring outside it would be cut off.
    rule(`${t}:focus-visible`, [`outline: 2px solid ${ring}`, "outline-offset: -2px"]),
    rule(`:where(.k-tabs > [role="tabpanel"]):focus-visible`, [`outline: 2px solid ${ring}`, "outline-offset: 2px"]),
  ];
}

/**
 * Dialogs: a raised panel on the page's surface, centred by the browser,
 * never wider than the screen, with a dimmed page behind it when modal.
 */
function dialogRules(sys: System): string[] {
  const r = (role: string, fallback: string) => (has(sys.theme.roles, role) ? `var(--k-${role})` : fallback);
  return [
    rule(":where(dialog)", [
      `background: ${r("surface", "Canvas")}`,
      `color: ${r("text", "CanvasText")}`,
      `border: 1px solid ${r("border", "transparent")}`,
      "border-radius: var(--k-radius)",
      "box-shadow: var(--k-shadow-3)",
      `padding: ${rem(24)}`,
      `max-width: min(${rem(560)}, 100% - ${rem(32)})`,
      `max-height: calc(100% - ${rem(32)})`,
      "overflow: auto",
    ]),
    rule(":where(dialog)::backdrop", ["background: rgb(0 0 0 / 0.5)"]),
    // A layout on the dialog (s="stack 16") would show it while it's closed.
    rule("dialog:not([open])", ["display: none !important"]),
    // Centred by the browser's margin: auto, which a parent's stack would zero.
    rule("dialog:modal", ["margin: auto"]),
  ];
}

/**
 * Everything inside a prose container, for content that can't carry s=
 * (Markdown, a CMS): headings on the text scale, spacing on the space scale,
 * colours from roles. All at zero specificity, so s= inside still wins.
 */
function proseRules(sys: System): string[] {
  const p = (sel: string) => `:where(.k-prose) ${sel}`;
  const steps = [...sys.text.values()];
  const base = steps.indexOf(sys.baseStep);
  const step = (up: number) => steps[Math.min(steps.length - 1, Math.max(0, base + up))]!;
  const heading = (s: TextStep, weight: number) => {
    const decls = [`font-size: ${fontSize(s)}`, `line-height: ${s.lineHeight}`, `font-weight: ${weight}`];
    if (s.tracking) decls.push(`letter-spacing: ${s.tracking}em`);
    return decls;
  };
  const r = (role: string, fallback: string) => (has(sys.theme.roles, role) ? `var(--k-${role})` : fallback);
  return [
    rule(p("> *"), ["margin-block: 0"]),
    rule(p("> * + *"), [`margin-block-start: ${rem(16)}`]),
    // More room above a heading than below it: it belongs to what follows.
    rule(p("> * + :where(h1, h2, h3, h4, h5, h6)"), [`margin-block-start: ${rem(40)}`]),
    rule(p("> :where(h1, h2, h3, h4, h5, h6) + *"), [`margin-block-start: ${rem(12)}`]),
    rule(p(":where(h1)"), heading(step(4), 700)),
    rule(p(":where(h2)"), heading(step(2), 700)),
    rule(p(":where(h3)"), heading(step(1), 600)),
    rule(p(":where(h4, h5, h6)"), heading(step(0), 600)),
    rule(p(":where(ul, ol)"), [`padding-inline-start: ${rem(24)}`]),
    rule(p(":where(li + li, li > ul, li > ol)"), [`margin-block-start: ${rem(4)}`]),
    rule(p(":where(blockquote)"), [
      "margin-inline: 0",
      `padding-inline-start: ${rem(16)}`,
      `border-inline-start: 3px solid ${r("border", "currentColor")}`,
      `color: ${r("text-muted", "inherit")}`,
    ]),
    rule(p(":where(hr)"), ["border: 0", `border-block-start: 1px solid ${r("border", "currentColor")}`, `margin-block: ${rem(32)}`]),
    rule(p(":where(img, video)"), ["border-radius: var(--k-radius)"]),
    rule(p(":where(figcaption)"), [`margin-block-start: ${rem(8)}`, `font-size: ${fontSize(step(-1))}`, `color: ${r("text-muted", "inherit")}`]),
    rule(p(":where(dt)"), ["font-weight: 600"]),
    rule(p(":where(dd)"), [`margin-inline-start: ${rem(16)}`]),
  ];
}

/** Tables: collapsed borders, start-aligned cells, a rule under each row. */
function tableRules(sys: System): string[] {
  // A button keeps its label on one line in a cell: the column takes the
  // button's width and a wide table scrolls (in "scroll") instead of turning
  // "Link for the phone" into four lines.
  const buttons = Object.entries(sys.components).filter(([, def]) => def.interactive).map(([name]) => `.k-${name}`);
  return [
    rule(`:where(th, td) :where(button${buttons.map((b) => `, ${b}`).join("")})`, ["white-space: nowrap"]),
    rule(":where(table)", ["border-collapse: collapse", "width: 100%"]),
    rule(":where(th, td)", [
      `padding: ${rem(8)} ${rem(12)}`,
      "text-align: start",
      "vertical-align: top",
      "border-bottom: 1px solid var(--k-border)",
      // A column is never narrower than its longest word: an inherited
      // overflow-wrap: anywhere would let it shrink to a letter, so a wide
      // table scrolls (in "scroll") instead of breaking every word.
      "overflow-wrap: break-word",
    ]),
    rule(":where(th)", ["font-weight: 600"]),
  ];
}

/** No bullets or indent on a list with a layout. Zero specificity, so pad still applies. */
function listLayoutRule(usage: Usage): string {
  // In the order the stylesheet has them: plain, then by breakpoint.
  const classes = [...usage.atoms.keys(), ...[...usage.responsive.values()].flatMap((m) => [...m.keys()])]
    .filter((name) => usage.listLayouts.has(name))
    .map((name) => `.${name}`);
  if (!classes.length) return "";
  return rule(`:where(ul, ol):where(${classes.join(", ")})`, ["list-style: none", "padding-inline-start: 0"]);
}

/**
 * On hover a border changes colour only: a whole new 1px border would move
 * everything after it.
 */
/**
 * reveal and reveal open: as the element scrolls into view, its animation
 * plays through once, in its own time (and after its delay), where the
 * browser has scroll-triggered animations. Where it only has scroll-driven
 * ones, the animation follows the scrolling instead. Elsewhere it shows as it
 * is. Longhands throughout: a minifier would fold them into the animation
 * shorthand, where view() isn't allowed, and drop the rule.
 */
/** The mask enter open and reveal open grow from one edge: all of it shows once grown. */
function openMask(edge: "top" | "bottom"): string[] {
  return ["mask-image: linear-gradient(#000 0 0)", "mask-repeat: no-repeat", `mask-position: ${edge}`, "mask-size: 100% 100%"];
}

function revealRules(
  name: string,
  duration: string,
  ease: string,
  scrubRange: string,
  keyframes = name,
  delay = "var(--k-delay, 0s)",
  // Children of a revealed element play on its trigger, not one of their own.
  ownTrigger = true,
): string[] {
  const triggered = "animation-trigger: --k-in play-forwards";
  return [
    `@supports (${triggered}) {\n${rule(`.${name}`, [
      ...(ownTrigger ? ["trigger-scope: --k-in", "timeline-trigger: --k-in view() entry 15% exit 100%"] : []),
      `animation-name: ${keyframes}`,
      `animation-duration: ${duration}`,
      `animation-timing-function: ${ease}`,
      `animation-delay: ${delay}`,
      "animation-fill-mode: both",
      triggered,
    ]).replace(/^(?=.)/gm, "  ")}\n}`,
    `@supports (animation-timeline: view()) and (not (${triggered})) {\n${rule(`.${name}`, [
      `animation-name: ${keyframes}`,
      "animation-timing-function: linear",
      "animation-fill-mode: both",
      "animation-timeline: view()",
      `animation-range: ${scrubRange}`,
    ]).replace(/^(?=.)/gm, "  ")}\n}`,
  ];
}

/**
 * Motion and #target. enter, reveal and lift move only for people who haven't
 * asked for less motion; translate and scale (not transform) leave an
 * element's own transform alone.
 */
function motionRules(usage: Usage): string[] {
  const used = (cls: string) => usage.atoms.has(cls);
  const out: string[] = [];
  const moving: string[] = [];
  const ease = "cubic-bezier(0.2, 0.7, 0.2, 1)";
  if (used("k-enter-rise")) {
    out.push("@keyframes k-rise {\n  from { opacity: 0; translate: 0 1.5rem; }\n}");
    moving.push(rule(".k-enter-rise", [`animation: k-rise var(--k-duration, 0.9s) ${ease} var(--k-delay, 0s) both`]));
  }
  if (used("k-enter-fade")) {
    out.push("@keyframes k-fade {\n  from { opacity: 0; }\n}");
    moving.push(rule(".k-enter-fade", ["animation: k-fade var(--k-duration, 0.6s) ease var(--k-delay, 0s) both"]));
  }
  if (used("k-enter-open")) {
    // A picture opens from the top down, settling from a little larger. A
    // mask, not clip-path: a browser doesn't lazy-load an image clipped to
    // nothing, so it would open on an empty box and the picture pop in after.
    out.push("@keyframes k-open {\n  from { mask-size: 100% 0%; scale: 1.06; }\n}");
    moving.push(rule(".k-enter-open", [...openMask("top"), `animation: k-open var(--k-duration, 1.2s) ${ease} var(--k-delay, 0s) both`]));
  }
  if (used("k-enter-words")) {
    // Kerf wraps each word in two spans when it compiles the page (html.ts):
    // the outer one is a window cut at its bottom edge, the inner word rises
    // into it, one word after another.
    out.push("@keyframes k-word {\n  from { translate: 0 120%; }\n}");
    moving.push(rule(".k-word", ["display: inline-block", "clip-path: inset(-1em -1em -0.15em -1em)"]));
    moving.push(rule(".k-word > span", [
      "display: inline-block",
      `animation: k-word var(--k-duration, 0.95s) ${ease} both`,
      "animation-delay: calc(var(--k-delay, 0s) + var(--k-wi, 0) * 45ms)",
    ]));
    for (let i = 1; i < MAX_WORDS; i++) out.push(rule(`.k-w${i}`, [`--k-wi: ${i}`]));
  }
  if (used("k-reveal-open")) {
    // A picture opens from its bottom edge up as it scrolls into view, under
    // a mask for the same reason as enter open: it loads before it arrives.
    out.push("@keyframes k-reveal-open {\n  from { mask-size: 100% 0%; }\n}");
    moving.push(rule(".k-reveal-open", openMask("bottom")));
    moving.push(...revealRules("k-reveal-open", "var(--k-duration, 1.2s)", ease, "entry 0% cover 40%"));
  }
  if (used("k-reveal-line")) {
    // A row under a rule: it wipes in from the start edge, so the rule draws
    // across, and what's in it rises in a moment later.
    out.push("@keyframes k-reveal-line {\n  from { clip-path: inset(-1em 100% -1em -1em); }\n  to { clip-path: inset(-1em -1em -1em -1em); }\n}");
    if (!used("k-reveal")) out.push("@keyframes k-reveal {\n  from { opacity: 0; translate: 0 1.5rem; }\n}");
    moving.push(...revealRules("k-reveal-line", "var(--k-duration, 1.1s)", ease, "entry 0% entry 80%"));
    moving.push(...revealRules("k-reveal-line > *", "0.7s", ease, "entry 30% entry 100%", "k-reveal", "calc(var(--k-delay, 0s) + 0.35s)", false));
  }
  // A picture in a clip frame moves a little slower than the page as it
  // scrolls past, enlarged just enough that its edges never show: by twice
  // how far it moves, and 2% more. "parallax" moves 6% of its height each
  // way, "parallax 12" 12%; each amount used gets its own keyframes.
  const parallax = [...usage.atoms]
    .filter(([, a]) => a.prop === "parallax")
    .map(([name, a]) => ({ name, n: typeof a.value === "number" ? a.value : DEFAULT_PARALLAX }))
    .sort((a, b) => a.n - b.n);
  const parallaxRules: string[] = [];
  for (const { n, name } of parallax) {
    out.push(`@keyframes ${name} {\n  from { translate: 0 -${n}%; }\n  to { translate: 0 ${n}%; }\n}`);
    parallaxRules.push(rule(`.${name}`, [
      `scale: ${+(1.02 + (2 * n) / 100).toFixed(2)}`,
      `animation-name: ${name}`,
      "animation-timing-function: linear",
      "animation-fill-mode: both",
      "animation-timeline: view()",
      "animation-range: cover 0% cover 100%",
    ]));
  }
  if (parallaxRules.length) {
    moving.push(`@supports (animation-timeline: view()) {\n${parallaxRules.join("\n").replace(/^(?=.)/gm, "  ")}\n}`);
  }
  if (used("k-drift")) {
    // A strip whose content is there twice drifts left by one copy, then
    // starts again: an endless line. Paused while pointed at or focused.
    out.push("@keyframes k-drift {\n  to { translate: -50% 0; }\n}");
    out.push(rule(".k-drift", ["width: max-content", "flex-wrap: nowrap"]));
    moving.push(rule(".k-drift", ["animation: k-drift 80s linear infinite"]));
    moving.push(rule(".k-drift:hover,\n.k-drift:focus-within", ["animation-play-state: paused"]));
    // Its scroll box clips while it drifts; with less motion it stands still,
    // and the box scrolls so the strip can be swiped through.
    moving.push(rule(".k-scroll:has(> .k-drift)", ["overflow-x: hidden"]));
    if (used("k-drift-pause")) {
      // A checkbox anyone can reach stops every strip on the page (WCAG 2.2.2),
      // and their boxes scroll, as they do with less motion.
      moving.push(rule(":root:has(.k-drift-pause:checked) .k-drift", ["animation-play-state: paused"]));
      moving.push(rule(":root:has(.k-drift-pause:checked) .k-scroll:has(> .k-drift)", ["overflow-x: auto"]));
    }
  }
  if (used("k-enter-draw")) {
    // An SVG line with pathLength="1": the dash is the whole line, and it slides in.
    out.push("@keyframes k-draw {\n  from { stroke-dashoffset: 1; }\n  to { stroke-dashoffset: 0; }\n}");
    moving.push(rule(".k-enter-draw", ["stroke-dasharray: 1", "animation: k-draw var(--k-duration, 2s) cubic-bezier(0.55, 0, 0.25, 1) var(--k-delay, 0s) both"]));
  }
  if (used("k-reveal")) {
    out.push("@keyframes k-reveal {\n  from { opacity: 0; translate: 0 1.5rem; }\n}");
    moving.push(...revealRules("k-reveal", "var(--k-duration, 0.9s)", ease, "entry 0% entry 60%"));
    // Shapes and text inside an SVG have no box of their own to watch, so the
    // SVG watches the page for them: its letters can rise in turn.
    const triggered = "animation-trigger: --k-in play-forwards";
    moving.push(
      `@supports (${triggered}) {\n${[
        rule(":where(svg:has(.k-reveal))", ["trigger-scope: --k-in", "timeline-trigger: --k-in view() entry 15% exit 100%"]),
        rule("svg .k-reveal", ["trigger-scope: none", "timeline-trigger: none"]),
      ].join("\n").replace(/^(?=.)/gm, "  ")}\n}`,
      `@supports (animation-timeline: view()) and (not (${triggered})) {\n${[
        rule(":where(svg:has(.k-reveal))", ["view-timeline: --k-svg"]),
        rule("svg .k-reveal", ["animation-timeline: --k-svg"]),
      ].join("\n").replace(/^(?=.)/gm, "  ")}\n}`,
    );
  }
  if (used("k-lift")) {
    out.push(rule(".k-lift", [`transition: translate 0.3s ${ease}, box-shadow 0.3s`]));
    const lifted = ["box-shadow: var(--k-shadow-3)"];
    out.push(rule(".k-lift:focus-visible,\n.k-lift:has(:focus-visible)", lifted));
    out.push(`@media (hover: hover) {\n${rule(".k-lift:hover", lifted).replace(/^(?=.)/gm, "  ")}\n}`);
    moving.push(rule(".k-lift:focus-visible,\n.k-lift:has(:focus-visible)", ["translate: 0 -4px"]));
    moving.push(`@media (hover: hover) {\n${rule(".k-lift:hover", ["translate: 0 -4px"]).replace(/^(?=.)/gm, "  ")}\n}`);
  }
  if (moving.length) out.push(`@media (prefers-reduced-motion: no-preference) {\n${moving.join("\n\n").replace(/^(?=.)/gm, "  ")}\n}`);
  // Shown only when the URL's #fragment names it: a message after a form posts without JavaScript.
  if (used("k-until-target")) out.push(rule(".k-until-target:not(:target)", ["display: none"]));
  return out;
}

function hoverDeclarations(a: Atom, sys: System): string[] {
  if (a.prop === "border") return [`border-color: ${role(a.value)}`];
  if (a.prop === "border-t") return [`border-top-color: ${role(a.value)}`];
  if (a.prop === "border-b") return [`border-bottom-color: ${role(a.value)}`];
  if (a.prop === "border-s") return [`border-inline-start-color: ${role(a.value)}`];
  return atomDeclarations(a, sys);
}

/** Ratios widest first, for a stable stylesheet: 21:9, 16:9, 4:3, 1:1, 9:16. */
function ratioOrder(value: string): number {
  const [w, h] = value.split(":").map(Number) as [number, number];
  return Math.round(10000 - Math.min(9999, (w / h) * 1000));
}

/** The more-contrast colours, light and dark, in the same places as the theme's own. */
function moreContrastRules(sys: System): string[] {
  const light = moreContrastVariables("light", sys);
  const dark = moreContrastVariables("dark", sys);
  const inner = [
    light.length ? rule(":root", light) : "",
    dark.length ? `@media (prefers-color-scheme: dark) {\n${rule(':root:not([data-theme="light"])', dark).replace(/^/gm, "  ")}\n}` : "",
    dark.length ? rule(':root[data-theme="dark"]', dark) : "",
  ].filter(Boolean);
  return inner.length ? [`@media (prefers-contrast: more) {\n${inner.join("\n").replace(/^/gm, "  ")}\n}`] : [];
}

export interface CssOptions {
  /**
   * The URL a font given as a file gets in @font-face. Default: kerf-fonts/
   * next to the stylesheet (kerf build copies it there).
   */
  fontUrl?: (file: { path: string; name: string }) => string;
}

/** Where kerf build puts a font file, relative to the stylesheet. */
export const FONT_DIR = "kerf-fonts";
const defaultFontUrl = (f: { name: string }) => `${FONT_DIR}/${f.name}`;

export function buildCss(usage: Usage, sys: System, options: CssOptions = {}): string {
  const usesProse = usage.atoms.has("k-prose");
  const ring = has(sys.theme.roles, "focus") ? "var(--k-focus)" : has(sys.theme.roles, "accent") ? "var(--k-accent)" : "var(--k-text)";
  const shades = usedShades(usage, sys);
  const dark = rootVariables("dark", sys, shades);
  const blocks: string[] = [
    ...fontFaceRules(sys, options),
    rule(":root", [
      "color-scheme: light dark",
      ...rootVariables("light", sys, shades),
      `--k-radius: ${rem(sys.radius)}`,
      // The scales, for your own CSS: var(--k-space-16), var(--k-text-lg).
      ...[...new Set(sys.space)].sort((a, b) => a - b).map((n) => `--k-space-${n}: ${rem(n)}`),
      ...[...sys.text.values()].map((s) => `--k-text-${s.name}: ${fontSize(s)}`),
      `--k-font-mono: ${brandStack(sys.mono, sys, MONO)}`,
      ...Object.entries(sys.fonts).map(([name, def]) => `--k-font-${name}: ${ownFontStack(def)}`),
      // fonts.headings, if there is one, is already written just above.
      ...(sys.headings && !has(sys.fonts, "headings") ? [`--k-font-headings: ${brandStack(sys.headings, sys, SYSTEM)}`] : []),
    ]),
    `@media (prefers-color-scheme: dark) {\n${rule(':root:not([data-theme="light"])', dark).replace(/^/gm, "  ")}\n}`,
    // "only": a page forced light (a reader's own choice, say) is never
    // darkened by the browser, as Safari's Adaptive Dark Mode and Chrome's
    // Auto Dark Theme do to light pages, with colours Kerf hasn't checked.
    rule(':root[data-theme="light"]', ["color-scheme: light only"]),
    rule(':root[data-theme="dark"]', ["color-scheme: dark", ...dark]),
    ...moreContrastRules(sys),
    rule(":where(*, ::before, ::after)", ["box-sizing: border-box"]),
    // hidden hides, even on an element whose s= gives it a layout (stack,
    // row, grid set display, which would otherwise win over the browser's).
    rule('[hidden]:not([hidden="until-found"])', ["display: none !important"]),
    // Less motion when asked for (WCAG 2.3.3), in your own CSS too: animations
    // and transitions finish at once, scrolling jumps instead of gliding.
    `@media (prefers-reduced-motion: reduce) {\n${rule("*, ::before, ::after", [
      "animation-duration: 0.01ms !important",
      "animation-iteration-count: 1 !important",
      "transition-duration: 0.01ms !important",
      "scroll-behavior: auto !important",
    ]).replace(/^(?=.)/gm, "  ")}\n}`,
    rule(":where(body)", [
      // The UA's 8px body margin would make a `screen` page scroll by 16px.
      "margin: 0",
      "background-color: var(--k-surface)",
      "color: var(--k-text)",
      `font-family: ${brandStack(sys.font, sys, SYSTEM)}`,
      `font-size: ${rem(sys.baseStep.px)}`,
      `line-height: ${sys.baseStep.lineHeight}`,
    ]),
    // Plain links follow the theme too; browser blue isn't in the palette and
    // isn't checked. :where keeps specificity at zero, so any class wins.
    has(sys.theme.roles, "text-link") ? rule(":where(a[href])", ["color: var(--k-text-link)"]) : "",
    // A lighter underline, clear of descenders; thicker on hover.
    rule(":where(a[href])", ["text-decoration-thickness: 1px", "text-underline-offset: 0.2em"]),
    rule(":where(a[href]:hover)", ["text-decoration-thickness: 2px"]),
    // The same focus ring as buttons and fields, instead of the browser's thin default.
    rule(":where(a[href]):focus-visible", [`outline: 2px solid ${ring}`, "outline-offset: 2px", "border-radius: 2px"]),
    // Anything else made focusable, such as a code block or table that
    // scrolls sideways (tabindex="0", so the keyboard can scroll it), gets the
    // same ring.
    rule(':where([tabindex]:not([tabindex="-1"])):focus-visible', [`outline: 2px solid ${ring}`, "outline-offset: 2px"]),
    // Links in a <nav> are known to be links by where they are (WCAG 1.4.1
    // covers links in text): no underline until hovered. The current page
    // stands out in the text colour, bold.
    rule(":where(nav a[href])", ["text-decoration: none"]),
    rule(":where(nav a[href]:hover)", ["text-decoration: underline"]),
    // They are tapped on their own, not inside a sentence: as tall as a tap target.
    rule(":where(nav a[href])", ["display: inline-flex", "align-items: center", `min-height: ${rem(sys.tapTarget)}`]),
    rule(':where(nav a[aria-current="page"])', ["color: var(--k-text)", "font-weight: 600"]),
    // Lists in a <nav> are menus: no bullets or indent.
    rule(":where(nav ul, nav ol)", ["list-style: none", "padding: 0", "margin: 0"]),
    // So are lists laid out with stack, row or grid: the layout replaces the bullets.
    listLayoutRule(usage),
    // Media never wider than its container: a big image would make a phone page scroll sideways.
    rule(":where(img, video)", ["max-width: 100%", "height: auto"]),
    rule(":where(svg, canvas)", ["max-width: 100%"]),
    // An iframe's 2px inset border is a browser default nobody picks: it looks
    // dated and takes 4px off the page inside (768 becomes 764, below md:).
    // border-border and the like still add one.
    rule(":where(iframe)", ["max-width: 100%", "border: 0"]),
    // A figure's 40px side indent would squeeze its image in any layout; space comes from stack and gap.
    rule(":where(figure)", ["margin-inline: 0"]),
    // So would a quote's and a definition's (prose indents them its own way).
    rule(":where(blockquote)", ["margin-inline: 0"]),
    rule(":where(dd)", ["margin-inline-start: 0"]),
    // A sticky header stays above other sticky things (a contents list
    // scrolling away under it).
    rule(":where(header)", ["--k-z: 2"]),
    // A clip box can shrink below its content, as a hidden one could: a tall
    // screenshot in a ratio frame keeps the frame's height. min-height and
    // the like still win.
    usage.atoms.has("k-clip") ? rule(":where(.k-clip)", ["min-width: 0", "min-height: 0"]) : "",
    // A word longer than the line breaks rather than widening the page (a
    // long town name in a big heading on a narrow phone).
    rule(":where(h1, h2, h3, h4, h5, h6)", ["overflow-wrap: break-word", ...(sys.headings ? ["font-family: var(--k-font-headings)"] : [])]),
    // No last line of one lonely word: short text shares its words out over
    // its lines, longer text only keeps the last line from being too short.
    // The -style property, not text-wrap: that one would also undo nowrap.
    // Browsers without it wrap as they always have.
    rule(":where(h1, h2, h3, h4, h5, h6, button, caption, legend)", ["text-wrap-style: balance"]),
    rule(":where(p, li, dt, dd, blockquote, figcaption, label)", ["text-wrap-style: pretty"]),
    ...(usage.fields ? fieldRules(sys) : []),
    // Prose content arrives at runtime, so its code and tables are styled too.
    ...(usage.code || usesProse ? codeRules(sys) : []),
    ...(usage.tables || usesProse ? tableRules(sys) : []),
    ...(usesProse ? proseRules(sys) : []),
    ...(usage.disclosures ? disclosureRules(sys, ring) : []),
    ...(usage.dialogs ? dialogRules(sys) : []),
    ...(usage.atoms.has("k-tabs") ? tabsRules(sys, ring) : []),
  ].filter(Boolean);

  // --k-align must not inherit: a row inside an "align start" stack keeps
  // its own default. Only emitted when align is used.
  const usesAlign = [usage.atoms, ...usage.responsive.values()].some((m) => [...m.values()].some((a) => a.prop === "align"));
  if (usesAlign) blocks.unshift(`@property --k-align {\n  syntax: "*";\n  inherits: false;\n}`);

  // Where each layer starts, when Kerf's CSS goes in cascade layers.
  const baseEnd = blocks.length;
  // Components in config order; each base before its variants, then the
  // disabled state, which wins over every variant and its hover.
  for (const name of Object.keys(sys.components)) {
    const variants = usage.components.get(name);
    if (!variants) continue;
    blocks.push(...componentRules(name, undefined, sys));
    for (const v of Object.keys(sys.components[name]!.variants ?? {})) {
      if (variants.has(v)) blocks.push(...componentRules(name, v, sys));
    }
    if (sys.components[name]!.interactive) blocks.push(disabledRule(name, sys));
  }

  const componentsEnd = blocks.length;
  // Utilities last so they override components; ordered by prop, then value.
  const order = (a: Atom) => {
    const p = PROPS.indexOf(a.prop);
    const v =
      typeof a.value === "number"
        ? a.value
        : a.value === true
          ? 0
          : a.prop === "align" || a.prop === "justify" || a.prop === "text-align"
            ? (KEYWORD_PROPS[a.prop] as readonly string[]).indexOf(a.value)
          : a.prop === "text"
          ? [...sys.text.keys()].indexOf(a.value)
          : a.prop === "weight"
            ? WEIGHTS[a.value]
          : a.prop === "round"
            ? (a.value === "none" ? 3 : a.value === "full" ? 2 : a.value === "lg" ? 1 : 0)
          : a.prop === "ratio"
            ? ratioOrder(a.value)
            : Object.keys(sys.theme.roles).indexOf(a.value);
    return p * 100000 + v;
  };
  const utilityRules = (atoms: Iterable<Atom>, bp?: string) => {
    const out: string[] = [];
    for (const a of [...atoms].sort((x, y) => order(x) - order(y))) {
      const focusable = a.prop === "visually-hidden" ? ":not(:focus, :focus-within)" : "";
      out.push(rule(`.${atomClass(a, bp)}${focusable}`, atomDeclarations(a, sys)));
      // A stack or row owns the space between its children: default margins
      // (h1, p…) would otherwise add to the gap.
      if (a.prop === "stack" || a.prop === "row" || a.prop === "grid" || a.prop === "cols" || a.prop === "fit" || a.prop === "center") {
        out.push(rule(`.${atomClass(a, bp)} > *`, ["margin-block: 0"]));
      }
      // A row that scrolls sideways stays on one line: wrapping would leave nothing to scroll.
      if (a.prop === "row") out.push(rule(`.${atomClass(a, bp)}:where(.k-scroll)`, ["flex-wrap: nowrap"]));
      // A row on the label around a checkbox or radio keeps the text beside the box: wrapped,
      // a long label drops whole onto the next line on a 320px phone, leaving the box alone above it.
      if (a.prop === "row") out.push(rule(`.${atomClass(a, bp)}:where(label:has(> input[type=checkbox], > input[type=radio]))`, ["flex-wrap: nowrap"]));
      // Open, the menu is a column of links, each a full-width tap target.
      if (a.prop === "menu" && !bp) {
        out.push(rule(".k-menu:popover-open", ["display: flex", "flex-direction: column"]));
        // The page behind is dimmed: it's inactive, and a tap on it closes the menu.
        out.push(rule(".k-menu::backdrop", ["background-color: rgb(0 0 0 / 0.4)"]));
        // It opens from the bottom of the header it's in, not over it, so the
        // header and the button that closes it stay in view. Browsers without
        // anchor positioning open it at the top of the screen.
        out.push(
          `@supports (position-anchor: --k-menu) {\n${[
            rule(":where(header:has(.k-menu))", ["anchor-name: --k-menu"]),
            rule(".k-menu", ["position-anchor: --k-menu", "top: anchor(bottom, 0px)", "bottom: 0", "height: fit-content", "max-height: none"]),
            // The dimmed page starts there too: the header stays as it is.
            rule(".k-menu::backdrop", ["position-anchor: --k-menu", "top: anchor(bottom, 0px)"]),
          ].join("\n\n").replace(/^(?=.)/gm, "  ")}\n}`,
        );
        out.push(
          rule(":where(.k-menu a[href])", [
            "display: flex",
            "align-items: center",
            `min-height: ${rem(sys.tapTarget)}`,
            "text-decoration: none",
          ]),
        );
      }
    }
    return out;
  };
  blocks.push(...utilityRules(usage.atoms.values()));
  blocks.push(...motionRules(usage));

  // Hover, after the utilities it changes. Keyboard focus gets the same look
  // (on the element, or on a link or button inside it, such as a table row's),
  // so hover is never mouse-only; the pointer only where it can really hover,
  // so a tap on a phone doesn't leave it stuck.
  if (usage.hover.size) {
    const hovers = [...usage.hover.values()].sort((x, y) => order(x) - order(y));
    const focus: string[] = [];
    const pointer: string[] = [];
    for (const a of hovers) {
      const cls = `.${atomClass(a, "hover")}`;
      const decls = hoverDeclarations(a, sys);
      focus.push(rule(`${cls}:focus-visible,\n${cls}:has(:focus-visible)`, decls));
      pointer.push(rule(`${cls}:hover`, decls));
    }
    blocks.push(...focus);
    blocks.push(`@media (hover: hover) {\n${pointer.join("\n\n").replace(/^(?=.)/gm, "  ")}\n}`);
  }

  // current: on the element marked aria-current (aria-current="false" isn't).
  if (usage.current.size) {
    const currents = [...usage.current.values()].sort((x, y) => order(x) - order(y));
    for (const a of currents) {
      blocks.push(rule(`.${atomClass(a, "current")}[aria-current]:not([aria-current="false"])`, hoverDeclarations(a, sys)));
    }
    // Windows high contrast takes away the colours that say which one is chosen, so it gets the system's own.
    const marked = currents.map((a) => `.${atomClass(a, "current")}[aria-current]:not([aria-current="false"])`).join(",\n");
    blocks.push(`@media (forced-colors: active) {\n${rule(marked, ["forced-color-adjust: none", "background-color: Highlight", "color: HighlightText", "border-color: Highlight"]).replace(/^(?=.)/gm, "  ")}\n}`);
  }

  // State changes fade in, for people who haven't asked for less motion.
  const fading = [
    ...[...usage.hover.values()].map((a) => `.${atomClass(a, "hover")}`),
    ...[...usage.components.keys()].filter((n) => sys.components[n]?.interactive).map((n) => `.k-${n}`),
  ];
  if (fading.length) {
    const decl = rule(`:where(${[...new Set(fading)].join(", ")})`, [
      "transition-property: color, background-color, border-color, box-shadow, border-radius",
      "transition-duration: 0.15s",
    ]);
    blocks.push(`@media (prefers-reduced-motion: no-preference) {\n${decl.replace(/^(?=.)/gm, "  ")}\n}`);
  }

  // Breakpoints last, smallest first: mobile-first, so wider screens win.
  for (const { name, px } of sys.breakpoints) {
    const atoms = usage.responsive.get(name);
    if (!atoms?.size) continue;
    // A menu with a layout at this width is that layout here, not a panel.
    const menus = usage.menuInline.get(name);
    const inline = menus?.size
      ? [rule(`.k-menu:is(${[...menus].map((c) => `.${c}`).join(", ")})`, [
          "position: static",
          "inset: auto",
          "max-height: none",
          "padding: 0",
          "border: 0",
          "background-color: transparent",
          "overflow: visible",
        ])]
      : [];
    const inner = [...inline, ...utilityRules(atoms.values(), name)].join("\n\n").replace(/^(?=.)/gm, "  ");
    blocks.push(`@media (min-width: ${Number((px / 16).toFixed(4))}em) {\n${inner}\n}`);
  }

  return withoutUnusedRoles((sys.layer ? layered(blocks, baseEnd, componentsEnd, sys.layer) : blocks.join("\n\n")) + "\n", usage, sys);
}

/**
 * The stylesheet in three cascade layers, <name>.base, .components and
 * .utilities, in that order, so CSS outside a layer wins over all of it.
 * @font-face and @property stay outside: they define, they don't style.
 */
function layered(blocks: string[], baseEnd: number, componentsEnd: number, name: string): string {
  const outside = (b: string) => b.startsWith("@font-face") || b.startsWith("@property");
  const wrap = (layer: string, list: string[]) => {
    const inner = list.filter((b) => !outside(b));
    return inner.length ? `@layer ${name}.${layer} {\n${inner.join("\n\n").replace(/^(?=.)/gm, "  ")}\n}` : "";
  };
  return [
    `@layer ${name}.base, ${name}.components, ${name}.utilities;`,
    ...blocks.filter(outside),
    wrap("base", blocks.slice(0, baseEnd)),
    wrap("components", blocks.slice(baseEnd, componentsEnd)),
    wrap("utilities", blocks.slice(componentsEnd)),
  ].filter(Boolean).join("\n\n");
}

/** The `--k-*` names a stylesheet reads, so status roles it uses stay in Kerf's. */
export function cssVars(source: string): Set<string> {
  return new Set([...source.matchAll(/var\(\s*--k-([a-z0-9-]+)/gi)].map((m) => m[1]!.toLowerCase()));
}

/** Drop status roles nothing reads (see ON_DEMAND_ROLES). */
function withoutUnusedRoles(css: string, usage: Usage, sys: System): string {
  for (const name of Object.keys(sys.theme.roles)) {
    if (!ON_DEMAND_ROLES.has(name) || usage.vars.has(name) || css.includes(`var(--k-${name})`)) continue;
    css = css.replace(new RegExp(`^ *--k-${name}: [^\n]*;\n`, "gm"), "");
  }
  return css;
}
