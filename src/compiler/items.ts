import { closest, has } from "../util.js";
import {
  COLOUR_PROPS,
  FLAGS,
  HOVER,
  isState,
  type State,
  HOVER_PROPS,
  KEYWORD_PROPS,
  MAX_COLUMNS,
  MAX_CLAMP,
  TEXT_ALIGN,
  NUMBER_PROPS,
  NO_BREAKPOINT,
  PROPS,
  RATIO,
  COLS,
  SPACE_PROPS,
  isFlag,
  isKeywordProp,
  keywordGuess,
  WEIGHTS,
  isProblem,
  validateAtom,
  type Atom,
  type Problem,
  type Prop,
  type System,
  fontNames,
} from "./system.js";

export type Item =
  /**
   * A utility; `bp` set when it only applies from that breakpoint up, `state`
   * when only on hover (and keyboard focus).
   */
  | { kind: "atom"; atom: Atom; bp?: string; state?: State }
  | { kind: "component"; name: string; variants: string[] };

export interface Parsed {
  items: Item[];
  problems: Problem[];
}

/** Props followed by a number: pad 16, max 1024, grid 3. */
const TEXT_ALIGN_WORD = /^text-(start|center|end)$/;
const isNumberProp = (t: string) => (NUMBER_PROPS as readonly string[]).includes(t);
const isNumber = (t: string) => /^-?\d+(\.\d+)?$/.test(t);

/** Colours stay the same at every width, so contrast is checked once per element. */
const isColourProp = (p: Prop) => (COLOUR_PROPS as readonly string[]).includes(p);
/** Borders aren't text: one can appear from a breakpoint (a divider between columns once they sit side by side). */
const isBorderProp = (p: Prop) => p.startsWith("border");

/** Every word that can start an item, for typo suggestions. */
function vocabulary(sys: System, component?: string): string[] {
  const roles = Object.keys(sys.theme.roles);
  return [
    ...Object.keys(sys.components),
    ...Object.keys((component && sys.components[component]?.variants) || {}),
    ...FLAGS,
    ...NUMBER_PROPS,
    ...Object.keys(KEYWORD_PROPS),
    "ratio",
    "round",
    "cols",
    "font",
    ...sys.text.keys(),
    ...Object.keys(WEIGHTS),
    ...TEXT_ALIGN.map((a) => `text-${a}`),
    ...roles,
    ...roles.map((r) => `bg-${r}`),
    ...roles.map((r) => `border-${r}`),
    ...roles.map((r) => `border-t-${r}`),
    ...roles.map((r) => `border-b-${r}`),
    ...roles.map((r) => `border-s-${r}`),
    ...roles.map((r) => `fill-${r}`),
    ...roles.map((r) => `stroke-${r}`),
  ];
}

const hasBreakpoint = (sys: System, name: string) => sys.breakpoints.some((b) => b.name === name);
const isHoverProp = (p: Prop) => (HOVER_PROPS as readonly string[]).includes(p);
const HOVER_ONLY = `hover: changes colours, corners and shadows only (${HOVER_PROPS.join(", ")}): size and position would make the page jump under the pointer`;
const CURRENT_ONLY = `current: changes colours, corners and shadows only (${HOVER_PROPS.join(", ")}), like hover:`;
const stateOnly = (state: State) => (state === HOVER ? HOVER_ONLY : CURRENT_ONLY);

/**
 * Parse an `s=` value: whitespace-separated items.
 *
 *   button primary      component, then its variants
 *   pad 16  gap 8       space props take a number from the scale
 *   screen  center      layout words without a value
 *   sm  lg              text steps
 *   semibold            weights
 *   text-muted          a colour role sets the text colour
 *   bg-accent           background role
 *   border-border       1px border in a role (border-t-…, border-b-…: one side)
 *   mono  sticky        the monospace font; stays in view while scrolling
 *   max 1024  measure   width: a centred column / readable line length
 *   grid 3  span 2      equal columns; an item spanning columns
 *   align start         align-items; justify between: justify-content
 *   ratio 16:9  cover   a shape (aspect-ratio); how an image fills it (contain)
 *   round  round full   corners in the brand radius; a circle or pill
 *   hide  show          display none / the element's own display
 *   md:row 24  lg:3xl   from a breakpoint up (layout, spacing and type only)
 *   hover:bg-accent     on hover and keyboard focus (colours and round only)
 *   menu md:row 24      a popover panel of links; a row from md up
 *   prose               everything inside on the system: Markdown, CMS content
 *   relative  absolute  position; with top, bottom, start, end 8 (space scale)
 *   row 16 gap-y 0      one gap of two: across (gap-x) or between lines (gap-y)
 *   height 480          this tall, from the width scale
 *   wrap                long lines wrap (a code block of prose)
 */
export function parseS(value: string, sys: System): Parsed {
  const tokens = value.trim().split(/\s+/).filter(Boolean);
  const items: Item[] = [];
  const problems: Problem[] = [];
  let component: Extract<Item, { kind: "component" }> | undefined;

  for (let i = 0; i < tokens.length; i++) {
    let t = tokens[i]!;
    const variants = component && sys.components[component.name]?.variants;

    if (variants && has(variants, t)) {
      component!.variants.push(t);
      continue;
    }
    component = undefined;

    // "16:9" on its own: a ratio missing its word, not a breakpoint named 16.
    if (RATIO.test(t) && /[:/]/.test(t)) {
      problems.push({ message: `${t} — a ratio needs ratio before it`, suggestion: `ratio ${t}` });
      continue;
    }

    // Breakpoint prefix: "md:pad 32"; or the hover state: "hover:bg-accent".
    let bp: string | undefined;
    let state: State | undefined;
    const colon = t.indexOf(":");
    const prefix = colon !== -1 ? t.slice(0, colon) : "";
    if (isState(prefix)) {
      state = prefix;
      t = t.slice(colon + 1);
      if (!t) {
        problems.push({ message: `"${prefix}:" needs a colour after it, e.g. ${prefix}:bg-surface-raised` });
        continue;
      }
    } else if (colon !== -1) {
      bp = t.slice(0, colon);
      t = t.slice(colon + 1);
      if (!hasBreakpoint(sys, bp)) {
        const names = sys.breakpoints.map((b) => b.name);
        problems.push({
          message: `unknown breakpoint "${bp}" (${names.join(", ")})`,
          suggestion: closest(bp, names) && `${closest(bp, names)}:${t}`,
        });
        if (isNumberProp(t) && isNumber(tokens[i + 1] ?? "")) i++;
        if (isKeywordProp(t) && (KEYWORD_PROPS[t] as readonly string[]).includes(tokens[i + 1] ?? "")) i++;
        if ((t === "ratio" && RATIO.test(tokens[i + 1] ?? "")) || (t === "round" && (tokens[i + 1] === "full" || tokens[i + 1] === "lg" || tokens[i + 1] === "none")) || (t === "reveal" && (tokens[i + 1] === "open" || tokens[i + 1] === "line"))) i++;
        if ((t === "cols" && COLS.test(tokens[i + 1] ?? "")) || (t === "font" && fontNames(sys).includes(tokens[i + 1] ?? ""))) i++;
        if (t === "parallax" && isNumber(tokens[i + 1] ?? "")) i++;
        continue;
      }
      if (!t) {
        problems.push({ message: `"${bp}:" needs a utility after it, e.g. ${bp}:pad 32` });
        continue;
      }
      const inner = t.slice(0, t.indexOf(":"));
      if (t.includes(":") && isState(inner)) {
        problems.push({ message: `${bp}:${t} — ${inner} can't change by breakpoint (its colours are checked once per element)`, suggestion: t });
        continue;
      }
    }
    const where = bp ? `${bp}:` : state ? `${state}:` : "";

    const atom = (prop: Prop, v: unknown) => {
      if (state && !isHoverProp(prop)) {
        problems.push({ message: `${where}${tokens[i]!.slice(colon + 1)} — ${stateOnly(state)}` });
        return;
      }
      if (bp && prop === "prose") {
        problems.push({ message: `${where}prose — prose can't change by breakpoint: it styles everything inside at every width`, suggestion: "prose" });
        return;
      }
      if (bp && prop === "tabs") {
        problems.push({ message: `${where}tabs — tabs can't change by breakpoint`, suggestion: "tabs" });
        return;
      }
      if (bp && (NO_BREAKPOINT as readonly string[]).includes(prop)) {
        problems.push({ message: `${where}${prop} — ${prop} can't change by breakpoint: it's the same at every width`, suggestion: tokens[i]!.slice(colon + 1) });
        return;
      }
      if (bp && prop === "menu") {
        problems.push({ message: `${where}menu — a menu can't change by breakpoint; give it a layout there instead`, suggestion: `menu ${bp}:row 24` });
        return;
      }
      if (bp && isColourProp(prop) && !isBorderProp(prop)) {
        problems.push({
          message: `${where}${tokens[i]!.slice(colon + 1)} — colours can't change by breakpoint (contrast is checked once per element)`,
        });
        return;
      }
      const r = validateAtom(prop, v, sys);
      if (isProblem(r)) problems.push(where ? { ...r, message: `${where}${r.message}` } : r);
      else items.push(bp ? { kind: "atom", atom: r, bp } : state ? { kind: "atom", atom: r, state } : { kind: "atom", atom: r });
    };

    if (t === "reveal" && (tokens[i + 1] === "open" || tokens[i + 1] === "line")) {
      // "reveal open": a picture that opens as it scrolls into view;
      // "reveal line": a ruled row whose rule draws across, then its text.
      atom(`reveal-${tokens[i + 1]}` as Prop, true);
      i++;
    } else if (t === "parallax" && tokens[i + 1] !== undefined && isNumber(tokens[i + 1]!)) {
      // "parallax 12": how far it moves; "parallax" alone is the default.
      atom("parallax", Number(tokens[i + 1]));
      i++;
    } else if (isFlag(t)) {
      atom(t, true);
    } else if (isNumberProp(t)) {
      const next = tokens[i + 1];
      if (next !== undefined && isNumber(next)) {
        atom(t as Prop, Number(next));
        i++;
      } else {
        atom(t as Prop, undefined);
      }
    } else if (isKeywordProp(t)) {
      // "align start": the next word is the value if it is one (or a typo of one);
      // otherwise it is the next item and the value is missing.
      const next = tokens[i + 1];
      const allowed: readonly string[] = KEYWORD_PROPS[t];
      if (next !== undefined && (allowed.includes(next) || keywordGuess(t, next))) {
        atom(t, next);
        i++;
      } else {
        atom(t, undefined);
      }
    } else if (t === "ratio") {
      // "ratio 16:9"; a value that only looks wrong ("16x9") is still its value.
      const next = tokens[i + 1];
      if (next !== undefined && /^\d/.test(next)) {
        atom("ratio", next);
        i++;
      } else {
        atom("ratio", undefined);
      }
    } else if (t === "cols") {
      // "cols 3:2"; something like "cols 3/2" is still its value, and gets a message.
      const next = tokens[i + 1];
      if (next !== undefined && /^(\d|auto)/.test(next)) {
        atom("cols", next);
        i++;
      } else {
        atom("cols", undefined);
      }
    } else if (t === "font") {
      const next = tokens[i + 1];
      const names = fontNames(sys);
      if (next !== undefined && (names.includes(next) || (names.length && closest(next, names)))) {
        atom("font", next);
        i++;
      } else {
        atom("font", undefined);
      }
    } else if (t === "round") {
      if (tokens[i + 1] === "full" || tokens[i + 1] === "lg" || tokens[i + 1] === "none") {
        atom("round", tokens[i + 1]);
        i++;
      } else if (tokens[i + 1] !== undefined && isNumber(tokens[i + 1]!)) {
        // "round 8": the radius is the brand's, set once in the config.
        problems.push({
          message: `${where}round ${tokens[i + 1]} — round takes no number: the corner radius is brand.radius in the config`,
          suggestion: "round, or round full for a circle",
        });
        i++;
      } else {
        atom("round", "brand");
      }
    } else if (isNumber(t)) {
      problems.push({ message: `${where}${t} — a number needs a property before it (${NUMBER_PROPS.join(", ")})` });
    } else if (has(sys.components, t)) {
      if (state) {
        problems.push({ message: `${where}${t} — ${stateOnly(state)}` });
        continue;
      }
      if (bp) {
        problems.push({ message: `${where}${t} — components can't change by breakpoint; use ${bp}: on utilities` });
        continue;
      }
      component = { kind: "component", name: t, variants: [] };
      items.push(component);
    } else if (sys.text.has(t)) {
      atom("text", t);
    } else if (has(WEIGHTS, t)) {
      atom("weight", t);
    } else if (TEXT_ALIGN_WORD.test(t) && !has(sys.theme.roles, t)) {
      // text-center: the short form of "text-align center".
      atom("text-align", t.slice(5));
    } else if (has(sys.theme.roles, t) && /^border(-|$)/.test(t)) {
      // "border" alone reads as "add a border", not as a text colour.
      problems.push({
        message: `${where}${t} — a border needs its colour: border-${t} on all sides, or border-t-${t}, border-b-${t}`,
        suggestion: `border-${t}`,
      });
    } else if (has(sys.theme.roles, t)) {
      atom("fg", t);
    } else if (t.startsWith("bg-")) {
      atom("bg", t.slice(3));
    } else if (t.startsWith("fill-")) {
      atom("fill", t.slice(5));
    } else if (t.startsWith("stroke-")) {
      atom("stroke", t.slice(7));
    } else if (t.startsWith("border-t-") || t.startsWith("border-b-") || t.startsWith("border-s-")) {
      atom(t.slice(0, 8) as Prop, t.slice(9));
    } else if (t.startsWith("border-")) {
      atom("border", t.slice(7));
    } else {
      const prevComponent = [...items].reverse().find((x) => x.kind === "component") as
        | Extract<Item, { kind: "component" }>
        | undefined;
      // fg-text-muted: text colours are the role alone.
      const role = t.startsWith("fg-") && has(sys.theme.roles, t.slice(3)) ? t.slice(3) : undefined;
      // "half": a width missing its word.
      const share = (KEYWORD_PROPS.width as readonly string[]).includes(t) ? `width ${t}` : undefined;
      const other = noWord(t);
      const near = role ?? share ?? other?.word ?? (other ? undefined : closest(t, vocabulary(sys, prevComponent?.name)));
      problems.push({
        message: other?.css
          ? `unknown "${where}${t}" — no Kerf word for this: write it in your own CSS (${other.css})`
          : other?.word
            ? `unknown "${where}${t}" — Kerf follows the reading direction (start is left in English)`
            : `unknown "${where}${t}"`,
        suggestion: near && `${where}${near}`,
      });
      // "pdd 16": the number belongs to the typo, so don't report it as stray too.
      if (tokens[i + 1] !== undefined && isNumber(tokens[i + 1]!)) i++;
    }
  }
  return { items, problems };
}

/** k-pad-16, k-center, and with a breakpoint k-md-pad-16, k-md-center. */
export function atomClass(a: Atom, bp?: string): string {
  const base = a.prop === "parallax" && typeof a.value === "number"
    ? `parallax-${a.value}`
    : isFlag(a.prop)
    ? a.prop
    : a.prop === "round"
      ? a.value === "full" ? "round-full" : a.value === "lg" ? "round-lg" : a.value === "none" ? "round-none" : "round"
      : a.prop === "ratio"
        ? `ratio-${a.value.replace(":", "-")}`
        : a.prop === "cols"
          ? `cols-${a.value.replaceAll(":", "-")}`
        : `${a.prop}-${a.value}`;
  return bp ? `k-${bp}-${base}` : `k-${base}`;
}

export function itemClasses(item: Item): string[] {
  // k-hover-bg-accent: named like a breakpoint class; "hover" and "current" can't be breakpoints.
  if (item.kind === "atom") return [atomClass(item.atom, item.bp ?? item.state)];
  return [`k-${item.name}`, ...item.variants.map((v) => `k-${item.name}--${v}`)];
}

/** Props longest first, so "pad-x-16" matches pad-x, not pad. */
const PROPS_BY_LENGTH = [...PROPS].sort((a, b) => b.length - a.length);

/** Parse the part of a utility class after "k-" (and after any breakpoint). */
function parseAtomClass(rest: string, sys: System): Atom | Problem | undefined {
  if (isFlag(rest)) return { prop: rest, value: true };
  if (rest === "round") return { prop: "round", value: "brand" };
  if (rest === "round-lg") return { prop: "round", value: "lg" };
  if (rest === "round-none") return { prop: "round", value: "none" };
  if (rest.startsWith("cols-")) return validateAtom("cols", rest.slice(5).replaceAll("-", ":"), sys);
  const prop = PROPS_BY_LENGTH.find((p) => rest.startsWith(`${p}-`));
  if (!prop) return undefined;
  return validateAtom(prop, rest.slice(prop.length + 1), sys);
}

/**
 * The `class` fallback: turn `k-` classes written by hand back into items,
 * so they get CSS and checks too. Non-`k-` classes are ignored.
 */
export function parseClasses(value: string, sys: System, { partial = false } = {}): Parsed {
  const items: Item[] = [];
  const problems: Problem[] = [];
  const components = new Map<string, Extract<Item, { kind: "component" }>>();
  const component = (name: string) => {
    let c = components.get(name);
    if (!c) {
      c = { kind: "component", name, variants: [] };
      components.set(name, c);
      items.push(c);
    }
    return c;
  };

  for (const cls of value.trim().split(/\s+/)) {
    if (!cls.startsWith("k-")) continue;
    const rest = cls.slice(2);
    const unknown = () => problems.push({ message: `unknown class "${cls}"`, suggestion: closestClass(cls, sys) });

    const variant = /^([a-z][a-z0-9-]*)--([\w-]+)$/.exec(rest);
    if (variant) {
      const [, name, v] = variant as unknown as [string, string, string];
      if (has(sys.components, name) && has(sys.components[name]!.variants ?? {}, v)) component(name).variants.push(v);
      else unknown();
      continue;
    }
    if (has(sys.components, rest)) {
      component(rest);
      continue;
    }

    // k-md-pad-16: a breakpoint, then a utility; k-hover-bg-accent, k-current-bg-…: a state.
    const dash = rest.indexOf("-");
    const bp = dash > 0 ? rest.slice(0, dash) : "";
    if (isState(bp)) {
      const r = parseAtomClass(rest.slice(dash + 1), sys);
      if (r === undefined) unknown();
      else if (isProblem(r)) problems.push({ ...r, message: `class "${cls}": ${r.message}` });
      else if (!isHoverProp(r.prop)) problems.push({ message: `class "${cls}": ${stateOnly(bp)}` });
      else items.push({ kind: "atom", atom: r, state: bp });
      continue;
    }
    const responsive = bp && hasBreakpoint(sys, bp) ? rest.slice(dash + 1) : undefined;

    const r = parseAtomClass(responsive ?? rest, sys);
    if (r === undefined) {
      unknown();
    } else if (isProblem(r)) {
      problems.push({ ...r, message: `class "${cls}": ${r.message}` });
    } else if (responsive !== undefined && isColourProp(r.prop) && !isBorderProp(r.prop)) {
      problems.push({ message: `class "${cls}": colours can't change by breakpoint (contrast is checked once per element)` });
    } else {
      items.push(responsive !== undefined ? { kind: "atom", atom: r, bp } : { kind: "atom", atom: r });
    }
  }

  // In template code a variant is often toggled alone, next to a static base.
  for (const c of partial ? [] : components.values()) {
    // A variant class alone has only the differences, so it renders half-styled.
    if (c.variants.length && !value.split(/\s+/).includes(`k-${c.name}`)) {
      problems.push({ message: `"k-${c.name}--${c.variants[0]}" without "k-${c.name}"`, suggestion: `class="k-${c.name} k-${c.name}--${c.variants[0]}"` });
    }
  }
  return { items, problems };
}

/**
 * Words from other frameworks with no Kerf word: their CSS, so the message
 * doesn't point at a lookalike (text-center isn't text-danger).
 */
function noWord(t: string): { css?: string; word?: string } | undefined {
  // Kerf's alignment follows the reading direction.
  if (t === "text-left") return { word: "text-start" };
  if (t === "text-right") return { word: "text-end" };
  const simple: Record<string, string> = {
    "text-justify": "text-align: justify",
    lowercase: "text-transform: lowercase",
    capitalize: "text-transform: capitalize",
    underline: "text-decoration: underline",
  };
  return has(simple, t) ? { css: simple[t] } : undefined;
}

function closestClass(cls: string, sys: System): string | undefined {
  const names: string[] = [];
  for (const [name, def] of Object.entries(sys.components)) {
    names.push(`k-${name}`, ...Object.keys(def.variants ?? {}).map((v) => `k-${name}--${v}`));
  }
  const utilities: string[] = [...FLAGS, "round", "round-lg", "round-full", "ratio-16-9", "ratio-4-3", "ratio-1-1", "cols-1-1", "cols-2-1", "cols-1-2"];
  for (const f of fontNames(sys)) utilities.push(`font-${f}`);
  for (const s of sys.space) utilities.push(`size-${s}`);
  for (const w of sys.widths) utilities.push(`fit-${w}`);
  for (const s of sys.space) for (const p of SPACE_PROPS) utilities.push(`${p}-${s}`);
  for (const w of sys.widths) utilities.push(`max-${w}`);
  for (let n = 1; n <= MAX_COLUMNS; n++) utilities.push(`grid-${n}`, `span-${n}`);
  for (let n = 1; n <= MAX_CLAMP; n++) utilities.push(`clamp-${n}`);
  for (const [p, values] of Object.entries(KEYWORD_PROPS)) for (const v of values) utilities.push(`${p}-${v}`);
  for (const t of sys.text.keys()) utilities.push(`text-${t}`);
  for (const w of Object.keys(WEIGHTS)) utilities.push(`weight-${w}`);
  names.push(...utilities.map((u) => `k-${u}`));
  for (const r of Object.keys(sys.theme.roles)) {
    names.push(`k-fg-${r}`, `k-bg-${r}`, `k-border-${r}`, `k-border-t-${r}`, `k-border-b-${r}`, `k-border-s-${r}`, `k-fill-${r}`, `k-stroke-${r}`);
  }
  // Only suggest breakpoint classes for something that looks like one.
  const bp = /^k-([a-z0-9]+)-/.exec(cls)?.[1];
  const near = bp && closest(bp, sys.breakpoints.map((b) => b.name));
  if (near) names.push(...utilities.map((u) => `k-${near}-${u}`));
  return closest(cls, names);
}
