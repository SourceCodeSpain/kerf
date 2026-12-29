import { contrastRatio } from "../color/index.js";
import { DEFAULT_SPACE, checkConfig, checkPair, checkTapTarget, requiredRatio } from "../check/index.js";
import { applyTheme, type ComponentDef, type ComponentProps, type FontDef, type FontFile, type KerfConfig, type KerfUserConfig, type ShadowLayer } from "../config/index.js";
import { formatRatio, type Diagnostic } from "../diagnostics.js";
import { MODES, resolveColor, shiftRef, stateRef, type Mode, type Theme } from "../theme/index.js";
import { closest, has } from "../util.js";

export { DEFAULT_SPACE };
/**
 * Kerf's text steps. 4xl to 6xl are display sizes, for headlines: with the
 * default ratio they're 49, 61 and 76px; a theme's ratio can take 6xl past
 * 100px, and mobileRatio keeps it in proportion on a phone.
 */
export const DEFAULT_TEXT_STEPS = ["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl"];
export const DEFAULT_RADIUS = 4;

export const SPACE_PROPS = [
  "pad", "pad-x", "pad-y", "pad-t", "pad-b", "gap", "stack", "row",
  // After row, so "row 16 gap-y 0" keeps a row's own gap between items and
  // sets the one between wrapped lines.
  "gap-x", "gap-y",
  // Offsets of a positioned element (relative, absolute or sticky), from the
  // space scale; start and end follow the reading direction.
  "top", "bottom", "start", "end",
  // Room kept above whatever the page scrolls to (a link's #target, the
  // field that has keyboard focus), so a sticky header doesn't cover it.
  "scroll-pad-t",
] as const;
export type SpaceProp = (typeof SPACE_PROPS)[number];

export const WEIGHTS = { normal: 400, medium: 500, semibold: 600, bold: 700 } as const;
export type Weight = keyof typeof WEIGHTS;

/**
 * Layout words that take no value: `screen` (at least the viewport's
 * height), `center` (centres its content both ways), `measure` (a readable
 * line length), `scroll` (scrolls sideways inside itself, for wide tables
 * and code), `hide` and `show` (usually with a breakpoint: "hide md:show"),
 * `visually-hidden` (read by screen readers, shown only while it or something
 * inside it has keyboard focus: skip links), `cover` and `contain` (how an
 * image or video fills the shape `ratio` gives it), `no-underline` (for
 * links that stand on their own, such as a card; not links in a sentence),
 * `menu` (a popover panel of links on small screens, opened by a button with
 * popovertarget; an ordinary layout from the breakpoint that gives it one),
 * `prose` (styles everything inside: content from Markdown or a CMS),
 * `tabs` (a row of buttons, then a panel for each: one panel shows at a time
 * once kerf.js runs, and all of them, one after another, without it),
 * `relative` and `absolute` (position: absolute places an element over the
 * nearest relative one, with top, bottom, start and end), `wrap` (long lines
 * wrap instead of scrolling: a code block of prose, such as a prompt).
 */
export const FLAGS = [
  "menu", "prose", "tabs", "screen", "center", "measure", "scroll", "sticky", "grow", "no-shrink",
  "mono", "italic", "uppercase", "truncate", "no-underline", "cover", "contain", "show", "hide", "visually-hidden",
  "relative", "absolute", "wrap",
  // 0.13: overflow, text, motion and the URL's #target.
  "clip", "scroll-y", "nowrap", "tabular", "strike", "lift", "reveal", "until-target",
  "fixed", "upright", "drift", "reveal-open", "reveal-line", "parallax",
  // 0.16: a checkbox that pauses the drifting strips (WCAG 2.2.2).
  "drift-pause",
  // 0.19: how lines are shared out.
  "balance", "pretty",
] as const;
export type Flag = (typeof FLAGS)[number];
export const isFlag = (p: string): p is Flag => (FLAGS as readonly string[]).includes(p);

/** Grid columns (`grid 3`) and spans (`span 2`) go from 1 to this. */
export const MAX_COLUMNS = 12;
/** `col-start 3`: the column a grid item starts at; `row-span 2`: rows it covers. */
export const GRID_PROPS = ["grid", "span", "col-start", "row-span"] as const;
export type GridProp = (typeof GRID_PROPS)[number];

/** `clamp 3`: at most this many lines, then an ellipsis. */
export const MAX_CLAMP = 10;

/** `shadow 1` (a hint of lift) to `shadow 3` (a panel floating over the page). */
export const SHADOWS = [1, 2, 3] as const;

/**
 * A font's `file` as an absolute path: a file: URL (from import.meta.url) or
 * an absolute path on any OS. Undefined for anything else. No node:url, so
 * the compiler still runs in a browser.
 */
export function fontFilePath(file: unknown): string | undefined {
  const href = file instanceof URL ? file.href : typeof file === "string" ? file.trim() : undefined;
  if (!href) return undefined;
  if (/^file:/i.test(href)) {
    let path: string;
    try {
      path = decodeURIComponent(new URL(href).pathname);
    } catch {
      return undefined;
    }
    // file:///C:/fonts/x.woff2 → C:/fonts/x.woff2
    return /^\/[a-z]:\//i.test(path) ? path.slice(1) : path;
  }
  return /^(\/|[a-z]:[\\/]|\\\\)/i.test(href) ? href : undefined;
}

/**
 * Every font file the config gives as a file, with the name it's served under
 * (kerf-fonts/<name>): the font's name in `fonts` and the file's own name.
 */
export function fontFiles(sys: Pick<System, "fonts">): { path: string; name: string; font: FontFile }[] {
  const out: { path: string; name: string; font: FontFile }[] = [];
  const taken = new Set<string>();
  for (const [key, def] of Object.entries(sys.fonts)) {
    for (const f of def?.files ?? []) {
      const path = fontFilePath(f?.file);
      if (!path) continue;
      const base = (path.split(/[\\/]/).pop() ?? "font").replace(/[^\w.-]+/g, "-");
      let name = `${key}-${base}`;
      for (let n = 2; taken.has(name); n++) name = `${key}-${n}-${base}`;
      taken.add(name);
      out.push({ path, name, font: f });
    }
  }
  return out;
}

/**
 * A role's hover (1) or active (2) shade. In dark mode shades lighten, away
 * from the page, unless that would fail the contrast of the role's own text
 * (on-accent on accent) and darkening wouldn't: then they darken, so a deep
 * button with cream text stays readable when pointed at and pressed.
 */
export function shadeRef(sys: Pick<System, "theme" | "level">, role: string, mode: Mode, shades: number): string | undefined {
  const own = sys.theme.roles[role]?.[mode];
  if (!own) return undefined;
  const ref = stateRef(own.ref, mode, shades);
  const on = sys.theme.roles[`on-${role}`]?.[mode];
  if (mode === "light" || !ref || !on) return ref;
  const need = requiredRatio({ level: sys.level });
  const reads = (r: string | undefined) => r !== undefined && contrastRatio(on.oklch, resolveColor(r, sys.theme.palettes).oklch) >= need;
  // Decided on the active shade, so hover and active move the same way.
  if (reads(stateRef(own.ref, mode, 2)) || !reads(shiftRef(own.ref, 2))) return ref;
  return shiftRef(own.ref, shades);
}

/** The names `font` takes: your fonts, and headings when brand.headings is set. */
export function fontNames(sys: Pick<System, "fonts" | "headings">): string[] {
  const names = Object.keys(sys.fonts);
  return sys.headings && !names.includes("headings") ? [...names, "headings"] : names;
}

/** Kerf's shadows, when the config and theme leave a level out. */
export const DEFAULT_SHADOWS: Record<1 | 2 | 3, ShadowLayer[]> = {
  1: [{ y: 1, blur: 2, alpha: 0.08 }, { y: 1, blur: 3, alpha: 0.06 }],
  2: [{ y: 2, blur: 4, alpha: 0.06 }, { y: 6, blur: 16, alpha: 0.1 }],
  3: [{ y: 4, blur: 8, alpha: 0.06 }, { y: 16, blur: 40, alpha: 0.16 }],
};

/** Props that take a number: spacing, widths (`max 1024`), heights (`height 480`), grid columns and shadows. */
export const NUMBER_PROPS = [...SPACE_PROPS, "max", "height", "min-height", ...GRID_PROPS, "clamp", "shadow", "size", "fit", "delay", "duration"] as const;
/** `delay 300`: milliseconds before `enter` starts, in steps of this, up to MAX_DELAY. */
/** `enter words`: words after this many rise with the last one. */
export const MAX_WORDS = 24;
export const DELAY_STEP = 50;
export const MAX_DELAY = 3000;
/** `duration 1600`: how long enter or reveal plays, in milliseconds, steps of DELAY_STEP. */
export const MIN_DURATION = 200;
export const MAX_DURATION = 3000;
/**
 * `parallax 12`: how far the picture moves as it scrolls past, in % of its
 * height each way, in steps of 2. Plain `parallax` is DEFAULT_PARALLAX. It is
 * enlarged by twice that (and 2% more) so its edges never show in the frame.
 */
export const MIN_PARALLAX = 2;
export const MAX_PARALLAX = 16;
export const DEFAULT_PARALLAX = 6;
/** Motion and #target words: one look at every width, so no breakpoint prefix. */
export const NO_BREAKPOINT = ["enter", "delay", "duration", "reveal", "reveal-open", "reveal-line", "parallax", "lift", "until-target", "drift", "drift-pause"] as const;
export type NumberProp = (typeof NUMBER_PROPS)[number];

/** Words that set display: on a menu they only belong at a breakpoint. */
export const DISPLAY_PROPS = ["stack", "row", "grid", "center", "show"] as const;

/** Cross-axis alignment of a stack, row or grid's children (align-items). */
export const ALIGN = ["start", "center", "end", "stretch", "baseline"] as const;
/** Main-axis distribution (justify-content). */
export const JUSTIFY = ["start", "center", "end", "between"] as const;
/** Text alignment, following the reading direction (start is left in English). */
export const TEXT_ALIGN = ["start", "center", "end"] as const;
export type Align = (typeof ALIGN)[number];
export type Justify = (typeof JUSTIFY)[number];
/** Props that take a word: "align start", "justify between". */
/** align-self: one child's own cross-axis alignment. */
export const SELF = ["start", "center", "end", "stretch"] as const;
/** Moved to the front or the back of its row, stack or grid (the reading order stays the markup's). */
export const ORDER = ["first", "last"] as const;
/** How an element arrives when the page loads: slides up, fades in, opens from the top (a picture), rises word by word (a headline), or (an SVG line) draws itself. */
export const ENTER = ["rise", "fade", "draw", "open", "words"] as const;
/** A share of the parent's width. */
/** Space between letters: tighter for big headings, wider for small capitals. */
export const TRACKING = ["tight", "normal", "wide", "wider"] as const;
export const TRACKING_EM: Record<(typeof TRACKING)[number], string> = { tight: "-0.02em", normal: "0", wide: "0.06em", wider: "0.1em" };
export const WIDTH = ["quarter", "third", "half", "two-thirds", "three-quarters", "full"] as const;
export const WIDTH_PERCENT: Record<(typeof WIDTH)[number], string> = {
  quarter: "25%", third: "33.3333%", half: "50%", "two-thirds": "66.6667%", "three-quarters": "75%", full: "100%",
};
export const KEYWORD_PROPS = { align: ALIGN, justify: JUSTIFY, "text-align": TEXT_ALIGN, self: SELF, order: ORDER, enter: ENTER, width: WIDTH, tracking: TRACKING } as const;
export type KeywordProp = keyof typeof KEYWORD_PROPS;
export const isKeywordProp = (p: string): p is KeywordProp => has(KEYWORD_PROPS, p);

/** Words people bring from CSS, mapped to Kerf's. */
const KEYWORD_HINTS: Record<string, string> = {
  top: "start",
  left: "start",
  "flex-start": "start",
  bottom: "end",
  right: "end",
  "flex-end": "end",
  middle: "center",
  "space-between": "between",
};

/** The allowed word someone probably meant, or undefined. */
export function keywordGuess(prop: KeywordProp, word: string): string | undefined {
  const allowed: readonly string[] = KEYWORD_PROPS[prop];
  const hint = has(KEYWORD_HINTS, word) ? KEYWORD_HINTS[word] : undefined;
  return hint && allowed.includes(hint) ? hint : closest(word, allowed);
}

export const DEFAULT_WIDTHS = [320, 480, 640, 768, 1024, 1280];

/** `ratio 16:9`: width and height, whole numbers, as written in s=. */
export const RATIO = /^([1-9]\d{0,3})[:/-]([1-9]\d{0,3})$/;
/** `cols 3:2`, `cols 1:auto`, `cols 320:1`: grid tracks, each a share (1 to 12), auto, or a width from the width scale. */
export const COLS = /^(?:[1-9]\d*|auto)(?::(?:[1-9]\d*|auto)){1,5}$/;
/** `round` uses the brand radius; `round full` makes a circle or pill; `round none` takes the corners away (a photograph that runs to the edge of the screen). */
export const ROUNDS = ["brand", "lg", "full", "none"] as const;
export type Round = (typeof ROUNDS)[number];

/**
 * `hover:` changes only these: colours, and corners. Anything that changes
 * size or position would make the page jump under the pointer.
 */
export const HOVER_PROPS = ["fg", "bg", "border", "border-t", "border-b", "border-s", "fill", "stroke", "round", "shadow"] as const;
export const HOVER = "hover";
/**
 * `current:` applies on the element marked aria-current (the page or step
 * you're on), such as a link in a docs sidebar. Same words as hover:.
 */
export const CURRENT = "current";
export const STATES = [HOVER, CURRENT] as const;
export type State = (typeof STATES)[number];
export const isState = (p: string): p is State => (STATES as readonly string[]).includes(p);

/** Props that take a colour role: text, background, and borders (all sides, top, bottom). */
export const COLOUR_PROPS = ["fg", "bg", "border", "border-t", "border-b", "border-s", "fill", "stroke"] as const;
export type ColourProp = (typeof COLOUR_PROPS)[number];

/** One utility: a property and a validated value. Order of PROPS is CSS output order. */
export type Atom =
  | { prop: Flag; value: true }
  | { prop: "parallax"; value: number }
  | { prop: SpaceProp | GridProp | "max" | "height" | "min-height" | "size" | "fit" | "delay" | "duration"; value: number }
  | { prop: "self"; value: (typeof SELF)[number] }
  | { prop: "order"; value: (typeof ORDER)[number] }
  | { prop: "enter"; value: (typeof ENTER)[number] }
  | { prop: "width"; value: (typeof WIDTH)[number] }
  | { prop: "tracking"; value: (typeof TRACKING)[number] }
  | { prop: "cols"; value: string }
  | { prop: "font"; value: string }
  | { prop: "align"; value: Align }
  | { prop: "justify"; value: Justify }
  | { prop: "text-align"; value: (typeof TEXT_ALIGN)[number] }
  | { prop: "clamp"; value: number }
  | { prop: "text"; value: string }
  | { prop: "weight"; value: Weight }
  | { prop: ColourProp; value: string }
  | { prop: "ratio"; value: string }
  | { prop: "shadow"; value: number }
  | { prop: "round"; value: Round };
export type Prop = Atom["prop"];
/**
 * CSS output order: later wins within a breakpoint. Layout (display) first,
 * then what refines it (align after row, so "row align start" works), and
 * show/hide last so they win over any display.
 */
export const PROPS: readonly Prop[] = [
  "menu",
  "prose",
  "tabs",
  "screen",
  "center",
  "measure",
  "scroll",
  "sticky",
  "relative",
  "absolute",
  "fixed",
  "max",
  "height",
  "min-height",
  "width",
  "size",
  ...SPACE_PROPS,
  ...GRID_PROPS,
  "cols",
  "fit",
  "grow",
  "no-shrink",
  "align",
  "justify",
  "self",
  "order",
  "clip",
  "scroll-y",
  "text",
  "weight",
  "font",
  "mono",
  "italic",
  "upright",
  "uppercase",
  "tracking",
  "text-align",
  "truncate",
  "clamp",
  "wrap",
  "nowrap",
  "balance",
  "pretty",
  "tabular",
  "strike",
  "no-underline",
  "fg",
  "bg",
  "border",
  "border-t",
  "border-b",
  "border-s",
  "fill",
  "stroke",
  "ratio",
  "cover",
  "contain",
  "round",
  "shadow",
  "lift",
  "enter",
  "delay",
  "duration",
  "reveal",
  "reveal-open",
  "reveal-line",
  "parallax",
  "drift",
  "drift-pause",
  "until-target",
  "show",
  "hide",
  "visually-hidden",
];

export const DEFAULT_COMPONENTS: Record<string, ComponentDef> = {
  button: {
    interactive: true,
    base: {
      "pad-y": 12,
      "pad-x": 16,
      text: "base",
      weight: "semibold",
      radius: true,
      bg: "surface-raised",
      fg: "text",
      border: "border",
    },
    variants: { primary: { bg: "accent", fg: "on-accent", border: "accent" } },
  },
  card: { base: { pad: 24, bg: "surface-raised", border: "border", radius: true } },
  // Status: a message box and a small label, tinted by the status roles.
  alert: {
    base: { pad: 16, bg: "surface-raised", fg: "text", radius: true },
    variants: {
      danger: { bg: "surface-danger" },
      success: { bg: "surface-success" },
      warning: { bg: "surface-warning" },
      info: { bg: "surface-info" },
    },
  },
  badge: {
    base: { "pad-x": 8, "pad-y": 4, text: "sm", weight: "medium", bg: "surface-raised", fg: "text", radius: true },
    variants: {
      danger: { bg: "surface-danger", fg: "text-danger" },
      success: { bg: "surface-success", fg: "text-success" },
      warning: { bg: "surface-warning", fg: "text-warning" },
      info: { bg: "surface-info", fg: "text-info" },
    },
  },
};

/**
 * The built-in components, fitted to the project's own scales: a value the
 * project's space scale doesn't have becomes the nearest one it does (ties
 * go up, keeping buttons tall enough to tap), and a missing text step the
 * one in the same place relative to "base". Components you define yourself
 * are checked as written.
 */
/**
 * Kerf's components fitted to the scales, then the config's. A component in
 * the config replaces Kerf's of the same name; one that comes from a theme
 * changes it instead, prop by prop and variant by variant, so a theme can
 * write `button: { base: { round: "full" } }` and keep everything else.
 */
function assembleComponents(config: KerfConfig, space: number[], steps: string[]): Record<string, ComponentDef> {
  const out: Record<string, ComponentDef> = Object.fromEntries(Object.entries(DEFAULT_COMPONENTS).map(([n, d]) => [n, fitDefault(d, space, steps)]));
  for (const [name, def] of Object.entries(config.components ?? {})) {
    const kerf = out[name];
    const fromTheme = def !== undefined && def === config.theme?.components?.[name];
    out[name] = kerf && fromTheme ? mergeComponent(kerf, def) : def;
  }
  return out;
}

/** A theme's changes over one of Kerf's components. */
export function mergeComponent(kerf: ComponentDef, theme: ComponentDef): ComponentDef {
  const props = (a: ComponentProps = {}, b: ComponentProps = {}): ComponentProps => {
    const out: ComponentProps = { ...a, ...b };
    // Corners are set by round or radius: the theme's word wins over Kerf's.
    if (b.round !== undefined && b.radius === undefined) delete out.radius;
    if (b.radius !== undefined && b.round === undefined) delete out.round;
    return out;
  };
  const names = new Set([...Object.keys(kerf.variants ?? {}), ...Object.keys(theme.variants ?? {})]);
  return {
    ...kerf,
    ...theme,
    base: props(kerf.base, theme.base),
    ...(names.size && { variants: Object.fromEntries([...names].map((v) => [v, props(kerf.variants?.[v], theme.variants?.[v])])) }),
  };
}

export function fitDefault(def: ComponentDef, space: number[], steps: string[]): ComponentDef {
  const nearest = (n: number) =>
    space.length && !space.includes(n)
      ? space.reduce((best, v) => (Math.abs(v - n) < Math.abs(best - n) || (Math.abs(v - n) === Math.abs(best - n) && v > best) ? v : best))
      : n;
  const step = (name: string) => {
    if (steps.includes(name) || !steps.includes("base")) return name;
    const offset = DEFAULT_TEXT_STEPS.indexOf(name) - DEFAULT_TEXT_STEPS.indexOf("base");
    const i = Math.min(steps.length - 1, Math.max(0, steps.indexOf("base") + offset));
    return steps[i]!;
  };
  const fit = (props: ComponentProps): ComponentProps => {
    const out: ComponentProps = { ...props };
    for (const k of SPACE_PROPS) if (typeof out[k] === "number") out[k] = nearest(out[k]);
    if (out.text) out.text = step(out.text);
    return out;
  };
  return {
    ...def,
    ...(def.base && { base: fit(def.base) }),
    ...(def.variants && { variants: Object.fromEntries(Object.entries(def.variants).map(([v, p]) => [v, fit(p)])) }),
  };
}

export interface TextStep {
  name: string;
  /** Size on wide screens (and everywhere, unless the scale is fluid). */
  px: number;
  /** Size on narrow screens; equals px unless text.mobileRatio is set. Checks use this. */
  minPx: number;
  lineHeight: number;
  /** Letter spacing in em; 0 for body sizes, negative for display sizes. */
  tracking: number;
}

/** Fluid type runs from this viewport width (px)… */
export const FLUID_MIN_VIEWPORT = 360;
/** …to this one. Outside it, sizes stay at their minimum / maximum. */
export const FLUID_MAX_VIEWPORT = 1280;

export interface System {
  theme: Theme;
  space: number[];
  text: Map<string, TextStep>;
  baseStep: TextStep;
  components: Record<string, ComponentDef>;
  level: "AA" | "AAA";
  tapTarget: number;
  /** rules.css: how your own CSS's off-system values are reported. */
  css: "warning" | "error";
  radius: number;
  font?: string;
  /** Monospace font for code and the `mono` utility. */
  mono?: string;
  /** Font for h1 to h6 (brand.headings), and `font headings`. */
  headings?: string;
  /** Shadows 1 to 3: the palette step they're coloured with, and their layers. */
  shadows: { tint: string; levels: Record<1 | 2 | 3, ShadowLayer[]> };
  /** Your own fonts by name, for `font <name>` (and brand.font / brand.mono when they name one). */
  fonts: Record<string, FontDef>;
  /** Mobile-first min-width breakpoints, smallest first. */
  breakpoints: Breakpoint[];
  /** Allowed max widths in px, for `max N`. */
  widths: number[];
  /** config.layer: the cascade layer Kerf's CSS goes in ("kerf"), or none. */
  layer?: string;
}

export interface Breakpoint {
  name: string;
  /** min-width in px (emitted as em, so it follows the reader's font size). */
  px: number;
}

export const DEFAULT_BREAKPOINTS: Record<string, number> = { sm: 640, md: 768, lg: 1024, xl: 1280 };

/** Line height by size: roomy for body text, tighter as headings grow. */
export function lineHeightFor(px: number): number {
  if (px <= 20) return 1.5;
  // A lead paragraph lives here (lg on most scales): still reading text.
  if (px <= 24) return 1.4;
  if (px <= 32) return 1.25;
  if (px <= 48) return 1.1;
  return 1;
}

/** Letter spacing by size: none for reading text, slightly tighter for display text. */
export function trackingFor(px: number): number {
  if (px <= 24) return 0;
  if (px <= 32) return -0.01;
  if (px <= 48) return -0.02;
  return -0.03;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function textScale(config: KerfConfig["text"] = {}): Map<string, TextStep> {
  const { base = 16, ratio = 1.25, steps = DEFAULT_TEXT_STEPS, mobileRatio, sizes = {} } = config;
  const iBase = steps.includes("base") ? steps.indexOf("base") : 0;
  const step = (name: string, px: number, minPx = px): TextStep => ({ name, px, minPx, lineHeight: lineHeightFor(px), tracking: trackingFor(px) });
  const all = steps.map((name, i) => {
    if (Object.hasOwn(sizes, name)) return step(name, sizes[name]!);
    const n = i - iBase;
    const px = round2(base * ratio ** n);
    // Only steps above base shrink on small screens; body and small text stay put.
    const minPx = mobileRatio !== undefined && n > 0 ? Math.min(px, round2(base * mobileRatio ** n)) : px;
    return step(name, px, minPx);
  });
  for (const [name, px] of Object.entries(sizes)) if (!steps.includes(name)) all.push(step(name, px));
  // Smallest first, as the ratio makes them, with any sized steps in their place.
  return new Map(all.sort((a, b) => a.px - b.px).map((s) => [s.name, s]));
}

/** "nearest: 12 or 16" — the scale values either side of `n`. */
export function nearestInScale(n: number, scale: number[]): string {
  const sorted = [...scale].sort((a, b) => a - b);
  const below = sorted.filter((v) => v < n).at(-1);
  const above = sorted.find((v) => v > n);
  const both = [below, above].filter((v) => v !== undefined);
  return `nearest: ${both.join(" or ")}`;
}

export interface Problem {
  message: string;
  suggestion?: string;
}

/**
 * Check a property/value pair against the system. Returns the typed atom,
 * or what is wrong with it.
 */
export function validateAtom(prop: Prop, value: unknown, sys: System): Atom | Problem {
  if (prop === "parallax" && value !== true && value !== "" && value !== undefined) {
    const n = typeof value === "number" ? value : Number(value);
    if (Number.isInteger(n) && n >= MIN_PARALLAX && n <= MAX_PARALLAX && n % 2 === 0) return { prop, value: n };
    const near = Number.isFinite(n) ? Math.min(MAX_PARALLAX, Math.max(MIN_PARALLAX, Math.round(n / 2) * 2)) : undefined;
    return {
      message: `parallax ${value} — how far the picture moves, in % of its height: ${MIN_PARALLAX} to ${MAX_PARALLAX} in steps of 2 (parallax alone is ${DEFAULT_PARALLAX})`,
      suggestion: near === undefined ? `parallax ${DEFAULT_PARALLAX * 2}` : `parallax ${near}`,
    };
  }
  if (isFlag(prop)) {
    if (value === true || value === "" || value === undefined) return { prop, value: true };
    return { message: `${prop} takes no value (got ${JSON.stringify(value)})` };
  }
  // Heights use the width scale too: one set of sizes for boxes either way.
  if (prop === "max" || prop === "height" || prop === "min-height") {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isFinite(n)) {
      return { message: `${prop} needs a value from the width scale (${sys.widths.join(", ")})` };
    }
    if (!sys.widths.includes(n)) {
      return { message: `${prop} ${n} — not in width scale`, suggestion: nearestInScale(n, sys.widths) };
    }
    return { prop, value: n };
  }
  if (prop === "fit") {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isFinite(n)) {
      return { message: `fit needs the narrowest a column may be, from the width scale (${sys.widths.join(", ")})`, suggestion: `fit ${sys.widths[0]}` };
    }
    if (!sys.widths.includes(n)) return { message: `fit ${n} — not in width scale`, suggestion: nearestInScale(n, sys.widths) };
    return { prop, value: n };
  }
  if (prop === "size") {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isFinite(n)) {
      return { message: `size needs a value from the space scale (${sys.space.join(", ")})` };
    }
    if (!sys.space.includes(n)) return { message: `size ${n} — not in space scale`, suggestion: nearestInScale(n, sys.space) };
    return { prop, value: n };
  }
  if (prop === "delay") {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isInteger(n) || n < 0 || n > MAX_DELAY || n % DELAY_STEP) {
      return {
        message: `delay needs milliseconds, 0 to ${MAX_DELAY} in steps of ${DELAY_STEP}${value === undefined ? "" : ` (got ${value})`}`,
        suggestion: Number.isFinite(n) ? `delay ${Math.min(MAX_DELAY, Math.max(0, Math.round(n / DELAY_STEP) * DELAY_STEP))}` : "delay 200",
      };
    }
    return { prop, value: n };
  }
  if (prop === "duration") {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isInteger(n) || n < MIN_DURATION || n > MAX_DURATION || n % DELAY_STEP) {
      return {
        message: `duration needs milliseconds, ${MIN_DURATION} to ${MAX_DURATION} in steps of ${DELAY_STEP}${value === undefined ? "" : ` (got ${value})`}`,
        suggestion: Number.isFinite(n) ? `duration ${Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(n / DELAY_STEP) * DELAY_STEP))}` : "duration 1200",
      };
    }
    return { prop, value: n };
  }
  if (prop === "cols") {
    const v = String(value ?? "");
    if (!COLS.test(v)) {
      return {
        message: value === undefined || value === "" ? "cols needs its columns, e.g. cols 3:2 or cols 1:auto" : `cols "${v}" — columns are shares (1 to 12), auto, or a width, joined by ":" (e.g. cols 3:2)`,
        suggestion: value === undefined || value === "" ? "cols 1:1" : undefined,
      };
    }
    for (const t of v.split(":")) {
      if (t === "auto") continue;
      const n = Number(t);
      if (n > MAX_COLUMNS && !sys.widths.includes(n)) {
        return { message: `cols ${v} — ${n} is neither a share (1 to ${MAX_COLUMNS}) nor in the width scale`, suggestion: nearestInScale(n, sys.widths) };
      }
    }
    return { prop, value: v };
  }
  if (prop === "font") {
    const v = String(value ?? "");
    const names = fontNames(sys);
    if (names.includes(v)) return { prop, value: v };
    return {
      message: names.length
        ? value === undefined ? `font needs a name from fonts in the config (${names.join(", ")})` : `font "${v}" — not in fonts (${names.join(", ")})`
        : `font ${v} — no fonts in the config: add them under fonts, then font <name> picks one`,
      suggestion: closest(v, names),
    };
  }
  if ((GRID_PROPS as readonly string[]).includes(prop)) {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isInteger(n) || n < 1 || n > MAX_COLUMNS) {
      const what = prop === "grid" ? "columns" : prop === "span" ? "columns to span" : prop === "col-start" ? "the column to start at" : "rows to span";
      return { message: `${prop} needs ${prop === "col-start" ? "" : "a number of "}${what}, 1 to ${MAX_COLUMNS}${value === undefined ? "" : ` (got ${value})`}` };
    }
    return { prop: prop as GridProp, value: n };
  }
  if (prop === "clamp") {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isInteger(n) || n < 1 || n > MAX_CLAMP) {
      return { message: `clamp needs a number of lines, 1 to ${MAX_CLAMP}${value === undefined ? "" : ` (got ${value})`}`, suggestion: value === undefined ? "clamp 3" : undefined };
    }
    return { prop, value: n };
  }
  if (isKeywordProp(prop)) {
    const allowed: readonly string[] = KEYWORD_PROPS[prop];
    const v = String(value ?? "");
    if (allowed.includes(v)) return { prop, value: v } as Atom;
    return {
      message: value === undefined ? `${prop} needs one of ${allowed.join(", ")}` : `${prop} "${v}" — not one of ${allowed.join(", ")}`,
      suggestion: value === undefined ? undefined : keywordGuess(prop, v),
    };
  }
  if ((SPACE_PROPS as readonly string[]).includes(prop)) {
    const n = typeof value === "number" ? value : Number(value);
    if (value === undefined || value === "" || !Number.isFinite(n)) {
      return { message: `${prop} needs a value from the space scale (${sys.space.join(", ")})` };
    }
    if (!sys.space.includes(n)) {
      return { message: `${prop} ${n} — not in space scale`, suggestion: nearestInScale(n, sys.space) };
    }
    return { prop: prop as SpaceProp, value: n };
  }
  if (prop === "shadow") {
    const n = typeof value === "number" ? value : Number(value);
    if (!(SHADOWS as readonly number[]).includes(n)) {
      return { message: `shadow needs 1, 2 or 3${value === undefined ? "" : ` (got ${value})`}`, suggestion: value === undefined ? "shadow 1" : undefined };
    }
    return { prop, value: n };
  }
  if (prop === "ratio") {
    const m = RATIO.exec(String(value ?? ""));
    if (!m) {
      return {
        message: value === undefined || value === "" ? "ratio needs width:height, e.g. ratio 16:9" : `ratio "${value}" — not width:height in whole numbers`,
        suggestion: value === undefined || value === "" ? undefined : "ratio 16:9",
      };
    }
    return { prop, value: `${m[1]}:${m[2]}` };
  }
  if (prop === "round") {
    if (value === undefined || value === true || value === "" || value === "brand") return { prop, value: "brand" };
    if (value === "full") return { prop, value: "full" };
    if (value === "lg") return { prop, value: "lg" };
    if (value === "none") return { prop, value: "none" };
    return { message: `round "${value}" — use round (the brand radius), round lg (three times it), round full or round none`, suggestion: "round full" };
  }
  const v = String(value);
  if (prop === "text") {
    if (sys.text.has(v)) return { prop, value: v };
    const near = closest(v, sys.text.keys());
    return { message: `text "${v}" — not a text step (${[...sys.text.keys()].join(", ")})`, suggestion: near };
  }
  if (prop === "weight") {
    if (has(WEIGHTS, v)) return { prop, value: v as Weight };
    return { message: `weight "${v}" — not a weight`, suggestion: closest(v, Object.keys(WEIGHTS)) };
  }
  // fg / bg / border: a colour role
  if (has(sys.theme.roles, v)) return { prop: prop as ColourProp, value: v };
  const near = closest(v, Object.keys(sys.theme.roles));
  return { message: `${prop} "${v}" — not a colour role`, suggestion: near };
}

export const isProblem = (x: Atom | Problem): x is Problem => "message" in x;

/** Merged props of a component with some of its variants applied, in order. */
export function componentProps(def: ComponentDef, variants: string[] = []): ComponentProps {
  return Object.assign({}, def.base, ...variants.map((v) => def.variants?.[v] ?? {}));
}

/** WCAG large text: ≥24px, or ≥18.66px and bold. */
export function isLargeText(px: number, weight: number): boolean {
  return px >= 24 || (px >= 18.66 && weight >= 700);
}

export function shadeVar(role: string, shades: number): string {
  return `--k-${role}-shade-${shades}`;
}

/** Atoms a component's props stand for, minus `radius` (not an atom). */
export function propsToAtoms(props: ComponentProps): Array<[Prop, unknown]> {
  const value = (p: Prop) => props[p as keyof ComponentProps];
  // A flag set to false in a recipe simply isn't applied.
  return PROPS.filter((p) => value(p) !== undefined && !(isFlag(p) && value(p) === false)).map((p) => [
    p,
    props[p as keyof ComponentProps],
  ]);
}

/** Utilities a recipe can't take: Kerf writes what they need around them (the open menu, prose's children, a skip link on focus) only for s=. */
const NOT_IN_RECIPES = new Set<string>(["menu", "prose", "tabs", "visually-hidden"]);
/** Keys a recipe can take: the utilities, and radius. */
const RECIPE_KEYS = [...PROPS.filter((p) => !NOT_IN_RECIPES.has(p)), "radius"];

/** A recipe key Kerf would otherwise ignore: unknown, with a prefix, or s=-only. */
function recipeKeyProblem(component: string, key: string, value: unknown): Problem | undefined {
  if (RECIPE_KEYS.includes(key)) return undefined;
  const colon = key.indexOf(":");
  // The word as written in s=: a text colour is the role itself, other
  // colours join with a dash (bg-accent), the rest take a space (pad 16).
  const word = (prop: string) => {
    if (value === true || value === "") return prop;
    if (prop === "fg") return String(value);
    if (["bg", "border", "border-t", "border-b"].includes(prop)) return `${prop}-${value}`;
    return `${prop} ${value}`;
  };
  const inS = (s: string) => `s="${component} ${s}"`;
  if (colon > 0) {
    const prefix = key.slice(0, colon);
    const prop = key.slice(colon + 1);
    const what = isState(prefix) ? `${prefix}:` : "a breakpoint";
    return { message: `"${key}": recipes can't take ${what}`, suggestion: RECIPE_KEYS.includes(prop) ? inS(`${prefix}:${word(prop)}`) : undefined };
  }
  if (NOT_IN_RECIPES.has(key)) return { message: `"${key}" only works in s=, not in a recipe`, suggestion: inS(word(key)) };
  return { message: `unknown "${key}"`, suggestion: closest(key, RECIPE_KEYS) };
}

/**
 * Resolve config into a system and check everything that can be checked
 * without markup: colour references and implied contrast pairs, the text
 * scale, component recipes (values, contrast, hover states, tap targets).
 */
export function buildSystem(
  userConfig: KerfUserConfig,
  file = "kerf.config.js",
): { system?: System; diagnostics: Diagnostic[] } {
  const config = applyTheme(userConfig);
  const { theme, diagnostics } = checkConfig(config, file);
  if (!theme) return { diagnostics };

  const err = (message: string, suggestion?: string): Diagnostic => ({
    rule: "config",
    severity: "error",
    file,
    message,
    suggestion,
  });
  const warn = (message: string, suggestion?: string): Diagnostic => ({
    rule: "config",
    severity: "warning",
    file,
    message,
    suggestion,
  });

  const text = textScale(config.text);
  if (!text.has("base")) diagnostics.push(err(`text.steps must include "base"`));
  const space = config.space ?? DEFAULT_SPACE;
  const system: System = {
    theme,
    space,
    text,
    baseStep: text.get("base") ?? text.values().next().value!,
    components: assembleComponents(config, space, [...text.keys()]),
    level: config.rules?.contrast ?? "AA",
    tapTarget: config.rules?.tapTarget ?? 44,
    css: config.rules?.css ?? "warning",
    radius: config.brand.radius ?? DEFAULT_RADIUS,
    font: config.brand.font,
    mono: config.brand.mono,
    headings: config.brand.headings?.trim() || undefined,
    shadows: {
      tint: config.shadows?.tint ?? "neutral.950",
      levels: {
        1: config.shadows?.[1] ?? DEFAULT_SHADOWS[1],
        2: config.shadows?.[2] ?? DEFAULT_SHADOWS[2],
        3: config.shadows?.[3] ?? DEFAULT_SHADOWS[3],
      },
    },
    fonts: config.fonts ?? {},
    breakpoints: Object.entries(config.breakpoints ?? DEFAULT_BREAKPOINTS)
      .map(([name, px]) => ({ name, px }))
      .sort((a, b) => a.px - b.px),
    widths: config.widths ?? DEFAULT_WIDTHS,
    layer: config.layer === true ? "kerf" : typeof config.layer === "string" ? config.layer : undefined,
  };

  for (const w of system.widths) {
    if (!(Number.isFinite(w) && w > 0)) {
      diagnostics.push(err(`widths — every width must be a number of px greater than 0, got ${JSON.stringify(w)}`));
    }
  }

  // Values a typo would otherwise turn into a default without a word.
  const json = (v: unknown) => JSON.stringify(v);
  const hue = config.brand.hue;
  if (!(Number.isFinite(hue) && hue >= 0 && hue <= 360)) {
    diagnostics.push(err(`brand.hue — must be a number from 0 to 360, got ${json(hue)}`));
  }
  for (const [name, p] of Object.entries(config.palettes ?? {})) {
    if (!/^[a-z][a-z0-9-]*$/.test(name)) {
      diagnostics.push(err(`palettes.${name} — a palette name is lowercase letters, digits and hyphens, starting with a letter`));
    }
    if (!(Number.isFinite(p?.hue) && p.hue >= 0 && p.hue <= 360)) {
      diagnostics.push(err(`palettes.${name}.hue — must be a number from 0 to 360, got ${json(p?.hue)}`));
    }
    if (p?.chroma !== undefined && !(Number.isFinite(p.chroma) && p.chroma >= 0 && p.chroma <= 0.4)) {
      diagnostics.push(err(`palettes.${name}.chroma — must be a number from 0 to 0.4, got ${json(p.chroma)}`));
    }
  }
  for (const [name, f] of Object.entries(config.fonts ?? {})) {
    const at = `fonts.${name}`;
    if (!/^[a-z][a-z0-9-]*$/.test(name)) {
      diagnostics.push(err(`${at} — a font name is lowercase letters, digits and hyphens, starting with a letter (it's the word after font in s=)`));
    }
    if (typeof f?.family !== "string" || !f.family.trim() || /[",;{}]/.test(f.family)) {
      diagnostics.push(err(`${at}.family — the font's family name, e.g. "Archivo", got ${json(f?.family)}`));
    }
    for (const [i, file] of (f?.files ?? []).entries()) {
      if (file?.file !== undefined) {
        if (file.src !== undefined) diagnostics.push(err(`${at}.files[${i}] — src or file, not both: file is copied and gets its own URL`));
        if (!fontFilePath(file.file)) {
          diagnostics.push(err(
            `${at}.files[${i}].file — the font file: a file: URL or an absolute path, got ${json(String(file.file))}`,
            `new URL("./fonts/<name>.woff2", import.meta.url)`,
          ));
        }
      } else if (typeof file?.src !== "string" || !file.src.trim() || /["'()\s]/.test(file.src)) {
        diagnostics.push(err(`${at}.files[${i}].src — the URL the file is served at, e.g. "/fonts/archivo.woff2" (or file, the font file itself), got ${json(file?.src)}`));
      }
    }
    if (f?.generic !== undefined && !["sans-serif", "serif", "monospace"].includes(f.generic)) {
      diagnostics.push(err(`${at}.generic — sans-serif, serif or monospace, got ${json(f.generic)}`));
    }
    if (f?.fallback && !(Array.isArray(f.fallback.local) && f.fallback.local.length)) {
      diagnostics.push(err(`${at}.fallback.local — the local fonts to resize, e.g. ["Arial", "Liberation Sans"]`));
    }
    // sizeAdjust matches the width; the line height comes from ascent and
    // descent. Without them the fallback keeps its own, so a line holding it
    // is taller or shorter than with the font, and the page moves when the
    // font swaps in. With display: optional nothing swaps, so it can't.
    const missing = (["ascent", "descent"] as const).filter((m) => f?.fallback?.[m] === undefined);
    const swaps = (f?.files ?? []).some((file) => file?.display !== "optional");
    if (f?.fallback?.local?.length && missing.length && swaps) {
      const family = typeof f.family === "string" && f.family.trim() ? f.family : "the font";
      diagnostics.push(warn(
        `${at}.fallback — no ${missing.join(" or ")}: the fallback keeps its own line height, so lines change height when ${family} swaps in and the page moves`,
        `${missing.join(" and ")} from ${family}'s file, as % of the font size, divided by sizeAdjust (or display: "optional" on its files)`,
      ));
    }
  }
  if (config.brand.headings !== undefined && (typeof config.brand.headings !== "string" || !config.brand.headings.trim())) {
    diagnostics.push(err(`brand.headings — a font for h1 to h6: one family, a full stack, or a name from fonts, got ${json(config.brand.headings)}`));
  }
  if (system.headings && has(system.fonts, "headings") && system.headings !== "headings") {
    diagnostics.push(err(`fonts.headings — "font headings" would mean both this font and brand.headings; rename one`));
  }
  diagnostics.push(...checkShadows(config.shadows, theme, err));
  for (const v of space) {
    if (!(Number.isFinite(v) && v >= 0)) {
      diagnostics.push(err(`space — every value must be a number of px, 0 or more, got ${json(v)}`));
    }
  }
  if (new Set(space).size !== space.length) diagnostics.push(err(`space — a value is there twice`));
  const t = config.text ?? {};
  if (t.base !== undefined && !(Number.isFinite(t.base) && t.base > 0)) {
    diagnostics.push(err(`text.base — must be a size in px greater than 0, got ${json(t.base)}`, "16"));
  }
  if (t.ratio !== undefined && !(Number.isFinite(t.ratio) && t.ratio > 1)) {
    diagnostics.push(err(`text.ratio — must be a number greater than 1, got ${json(t.ratio)}`, "1.25"));
  }
  if (t.mobileRatio !== undefined && !(Number.isFinite(t.mobileRatio) && t.mobileRatio > 1 && t.mobileRatio <= (t.ratio ?? 1.25))) {
    diagnostics.push(err(`text.mobileRatio — must be greater than 1 and no more than text.ratio, got ${json(t.mobileRatio)}`));
  }
  if (t.steps && new Set(t.steps).size !== t.steps.length) diagnostics.push(err(`text.steps — a name is there twice`));
  for (const [name, px] of Object.entries(t.sizes ?? {})) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) diagnostics.push(err(`text.sizes.${name} — a step name is lowercase letters, digits and hyphens`));
    if (!(Number.isFinite(px) && px > 0)) diagnostics.push(err(`text.sizes.${name} — must be a size in px greater than 0, got ${json(px)}`));
    if (Object.hasOwn(theme.roles, `text-${name}`)) {
      diagnostics.push(err(`text.sizes.${name} — --k-text-${name} would be both this size and the colour role text-${name}; pick another name`));
    }
  }
  const rules = config.rules ?? {};
  if (rules.contrast !== undefined && rules.contrast !== "AA" && rules.contrast !== "AAA") {
    diagnostics.push(err(`rules.contrast — "AA" or "AAA", got ${json(rules.contrast)}`, String(rules.contrast).toUpperCase() === "AAA" ? `"AAA"` : `"AA"`));
  }
  if (rules.tapTarget !== undefined && !(Number.isFinite(rules.tapTarget) && rules.tapTarget > 0)) {
    diagnostics.push(err(`rules.tapTarget — must be a height in px greater than 0, got ${json(rules.tapTarget)}`, "44"));
  }
  if (config.layer !== undefined && typeof config.layer !== "boolean" && !(typeof config.layer === "string" && /^[a-zA-Z_][\w-]*(\.[a-zA-Z_][\w-]*)*$/.test(config.layer))) {
    diagnostics.push(err(`layer — true, false, or a layer name such as "kerf" or "vendor.kerf", got ${json(config.layer)}`, "true"));
  }
  if (config.keep !== undefined && !(Array.isArray(config.keep) && config.keep.every((k) => typeof k === "string"))) {
    diagnostics.push(err(`keep — a list of class names, such as ["k-text-success", "k-text-danger"], got ${json(config.keep)}`));
  }
  if (rules.css !== undefined && rules.css !== "warning" && rules.css !== "error") {
    diagnostics.push(err(`rules.css — "warning" or "error", got ${json(rules.css)}`));
  }

  // Breakpoint names end at the first dash in a class (k-md-pad-16), so no
  // dashes, and they can't be a utility word.
  for (const { name, px } of system.breakpoints) {
    if (!/^[a-z][a-z0-9]*$/.test(name) || (PROPS as readonly string[]).includes(name) || isState(name)) {
      diagnostics.push(err(`breakpoints.${name} — use lowercase letters and digits, not a utility name, "hover" or "current" (e.g. sm, md, tablet)`));
    }
    if (!(Number.isFinite(px) && px > 0)) {
      diagnostics.push(err(`breakpoints.${name} — must be a width in px greater than 0, got ${JSON.stringify(px)}`));
    }
  }

  const reserved = new Set<string>([
    ...PROPS,
    ...text.keys(),
    ...Object.keys(WEIGHTS),
    ...Object.keys(theme.roles),
  ]);

  for (const [name, def] of Object.entries(system.components)) {
    const where = `components.${name}`;
    if (reserved.has(name) || !/^[a-z][a-z0-9-]*$/.test(name)) {
      diagnostics.push(err(`${where} — "${name}" can't be a component name (it is taken, or not lowercase-kebab)`));
      continue;
    }
    // A recipe word on the component itself, not in base or variants, would
    // be ignored: say where it goes.
    for (const key of Object.keys(def)) {
      if (["base", "variants", "interactive", "hover"].includes(key)) continue;
      const word = RECIPE_KEYS.includes(key) ? key : undefined;
      diagnostics.push(
        err(
          `${where} — "${key}" isn't a component setting (base, variants, interactive, hover)` +
            (word ? `: words like ${key} go in base` : ""),
          word ? `${name}: { base: { ${key}: ${JSON.stringify((def as Record<string, unknown>)[key])} } }` : undefined,
        ),
      );
    }
    let valid = true;
    const parts: Array<[string, ComponentProps]> = [
      ["base", def.base ?? {}],
      ...Object.entries(def.variants ?? {}),
    ];
    for (const [part, props] of parts) {
      const at = part === "base" ? where : `${where}.variants.${part}`;
      for (const [key, value] of Object.entries(props)) {
        const p = recipeKeyProblem(name, key, value);
        if (p) diagnostics.push(err(`${at} — ${p.message}`, p.suggestion));
      }
      for (const [prop, value] of propsToAtoms(props)) {
        const r = validateAtom(prop, value, system);
        if (isProblem(r)) {
          valid = false;
          diagnostics.push(err(`${where}.${part === "base" ? "base" : `variants.${part}`}: ${r.message}`, r.suggestion));
        }
      }
    }
    if (valid) diagnostics.push(...checkComponent(name, def, system, file));
  }
  return { system, diagnostics };
}

/** Contrast (rest, hover, active) and tap target for each variant of a component. */
function checkComponent(name: string, def: ComponentDef, sys: System, file: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const shades = def.hover ?? 1;
  for (const variant of [undefined, ...Object.keys(def.variants ?? {})]) {
    const label = variant ? `${name} ${variant}` : name;
    // A variant is only re-checked for what it changes, so base problems aren't repeated.
    const own = (variant ? def.variants?.[variant] : def.base) ?? {};
    const changesColour = own.fg !== undefined || own.bg !== undefined;
    const changesSize = ["text", "weight", "pad", "pad-y", "pad-t", "pad-b", "border"].some(
      (k) => own[k as keyof ComponentProps] !== undefined,
    );
    if (variant && !changesColour && !changesSize) continue;

    const p = componentProps(def, variant ? [variant] : []);
    const step = sys.text.get(p.text ?? "base") ?? sys.baseStep;
    const weight = WEIGHTS[p.weight ?? "normal"];
    const large = isLargeText(step.minPx, weight);
    const fg = p.fg ?? "text";
    const bg = p.bg ?? "surface";

    if (p.fg !== undefined || p.bg !== undefined) {
      const d = checkPair(fg, bg, sys.theme, { level: sys.level, large, file });
      if (d) out.push({ ...d, message: `${label}: ${d.message}` });
    }

    if (!def.interactive) continue;

    if (!variant || changesSize) {
      const tap = checkTapTarget(
        {
          fontSize: step.minPx,
          lineHeight: step.lineHeight,
          // Average of top and bottom: the height is the same.
          padY: ((p["pad-t"] ?? p["pad-y"] ?? p.pad ?? 0) + (p["pad-b"] ?? p["pad-y"] ?? p.pad ?? 0)) / 2,
          border: p.border ? 1 : 0,
        },
        { min: sys.tapTarget, space: sys.space, name: label, file },
      );
      if (tap) out.push(tap);
    }

    if (p.bg === undefined || (variant && !changesColour)) continue;
    const required = requiredRatio({ level: sys.level, large });
    for (const [state, n] of [["hover", shades], ["active", shades + 1]] as const) {
      for (const mode of MODES) {
        const ref = shadeRef(sys, bg, mode, n);
        if (!ref) {
          out.push({
            rule: "contrast",
            severity: "warning",
            file,
            message: `${label}: bg ${bg} is ${sys.theme.roles[bg]![mode].ref} in ${mode}, so no ${state} shade can be derived`,
            suggestion: "a palette colour for bg, such as brand.600, or an exact colour, such as #1663b0",
          });
          break;
        }
        const ratio = contrastRatio(sys.theme.roles[fg]![mode].oklch, resolveColor(ref, sys.theme.palettes).oklch);
        if (ratio < required) {
          out.push({
            rule: "contrast",
            severity: "error",
            file,
            message: `${label}: ${state} (${bg} +${n} shade${n === 1 ? "" : "s"} = ${ref}), ${mode} — fg:${fg} contrast ${formatRatio(ratio)}, needs ${required}:1`,
          });
        }
      }
    }
  }
  return out;
}

/** shadows in the config or theme: levels 1 to 3, layers of numbers, a tint from the palettes. */
function checkShadows(
  shadows: KerfConfig["shadows"],
  theme: Theme,
  err: (message: string, suggestion?: string) => Diagnostic,
): Diagnostic[] {
  if (shadows === undefined) return [];
  const out: Diagnostic[] = [];
  const json = (v: unknown) => JSON.stringify(v);
  if (!shadows || typeof shadows !== "object") return [err(`shadows — levels 1 to 3, each a list of layers, got ${json(shadows)}`)];
  for (const key of Object.keys(shadows)) {
    if (key === "tint") continue;
    if (!["1", "2", "3"].includes(key)) {
      out.push(err(`shadows.${key} — shadows are 1, 2 and 3 (shadow 1 to shadow 3 in s=)`));
      continue;
    }
    const layers = (shadows as Record<string, unknown>)[key];
    if (!Array.isArray(layers) || !layers.length) {
      out.push(err(`shadows.${key} — a list of layers, e.g. [{ y: 2, blur: 8, alpha: 0.1 }]`));
      continue;
    }
    for (const [i, l] of (layers as Partial<ShadowLayer>[]).entries()) {
      const at = `shadows.${key}[${i}]`;
      if (!l || typeof l !== "object") {
        out.push(err(`${at} — a layer: { x, y, blur, spread, alpha }`));
        continue;
      }
      for (const n of ["x", "y", "spread"] as const) {
        if ((l[n] !== undefined || n === "y") && !Number.isFinite(l[n])) out.push(err(`${at}.${n} — a number of px, got ${json(l[n])}`));
      }
      if (!(Number.isFinite(l.blur) && l.blur! >= 0)) out.push(err(`${at}.blur — a number of px, 0 or more, got ${json(l.blur)}`));
      if (!(Number.isFinite(l.alpha) && l.alpha! > 0 && l.alpha! <= 1)) out.push(err(`${at}.alpha — how strong, more than 0 and at most 1, got ${json(l.alpha)}`));
    }
  }
  if (shadows.tint !== undefined) {
    try {
      if (typeof shadows.tint !== "string" || !/^[a-z][a-z0-9-]*\.\d+$/.test(shadows.tint)) throw new Error();
      resolveColor(shadows.tint, theme.palettes);
    } catch {
      out.push(err(`shadows.tint — a palette step, e.g. "neutral.950" or "brand.950", got ${json(shadows.tint)}`));
    }
  }
  return out;
}
