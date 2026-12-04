import {
  STEPS,
  generatePalettes,
  resolveColorRef,
  toCss,
  type Oklch,
  type Palettes,
} from "../color/index.js";
import type { KerfConfig, RoleValue } from "../config/index.js";
export type { RoleValue } from "../config/index.js";


export type Mode = "light" | "dark";
export const MODES: readonly Mode[] = ["light", "dark"];

/**
 * Roles every theme has unless the config overrides them. Single references,
 * so dark mode is derived by mirroring the step.
 */
export const DEFAULT_ROLES: Record<string, RoleValue> = {
  surface: "neutral.50",
  "surface-raised": "neutral.100",
  border: "neutral.200",
  /** Edges of form fields: non-text contrast, 3:1 on every surface. */
  "border-field": "neutral.500",
  text: "neutral.950",
  "text-muted": "neutral.700",
  "text-link": "brand.700",
  /** Error messages and invalid fields. */
  "text-danger": "danger.700",
  accent: "brand.600",
  "on-accent": "white",
  /** Status messages: a tinted surface each, and text that passes on it and on the page. */
  "surface-danger": "danger.100",
  "text-success": "success.700",
  "surface-success": "success.100",
  "text-warning": "warning.700",
  "surface-warning": "warning.100",
  "text-info": "info.700",
  "surface-info": "info.100",
};

/**
 * Status roles in the stylesheet only when something uses them, so a page
 * without alerts or badges pays nothing for them. (text-danger is always
 * there: invalid fields use it.)
 */
export const ON_DEMAND_ROLES: ReadonlySet<string> = new Set([
  "surface-danger",
  "text-success",
  "surface-success",
  "text-warning",
  "surface-warning",
  "text-info",
  "surface-info",
]);

const KEYWORDS: Record<string, Oklch> = {
  white: { l: 1, c: 0, h: 0 },
  black: { l: 0, c: 0, h: 0 },
};

export interface ResolvedColor {
  /** The reference it came from, e.g. "brand.600" or "white". */
  ref: string;
  oklch: Oklch;
  css: string;
}

export interface Theme {
  palettes: Palettes;
  /** Role name -> colour in each mode, in config order (defaults first). */
  roles: Record<string, Record<Mode, ResolvedColor>>;
  /** Role name -> value as written (or defaulted), for suggesting config edits. */
  values: Record<string, RoleValue>;
}

/**
 * The dark-mode counterpart of a single reference: the mirrored step
 * (50↔950, 100↔900 … 400↔600, 500 stays), white↔black.
 */
export function mirrorRef(ref: string): string {
  const r = ref.trim();
  if (r === "white") return "black";
  if (r === "black") return "white";
  const m = /^(.+)\.(\d+)$/.exec(r);
  if (!m) return r;
  const i = (STEPS as readonly number[]).indexOf(Number(m[2]));
  if (i === -1) return r; // let resolveColor report the bad step
  return `${m[1]}.${STEPS[STEPS.length - 1 - i]}`;
}

/**
 * Move a palette reference `delta` steps darker (positive) or lighter
 * (negative), stopping at 50 and 950. Keywords can't move: undefined.
 */
export function shiftRef(ref: string, delta: number): string | undefined {
  const m = /^(.+)\.(\d+)$/.exec(ref.trim());
  if (!m) return undefined;
  const i = (STEPS as readonly number[]).indexOf(Number(m[2]));
  if (i === -1) return undefined;
  const j = Math.min(STEPS.length - 1, Math.max(0, i + delta));
  return `${m[1]}.${STEPS[j]}`;
}

/**
 * Hover/active background for a role: darker in light mode, lighter in
 * dark mode, so the state always moves away from the page.
 */
export function stateRef(ref: string, mode: Mode, shades: number): string | undefined {
  return shiftRef(ref, mode === "light" ? shades : -shades);
}

export function resolveColor(ref: string, palettes: Palettes): ResolvedColor {
  const r = ref.trim();
  const keyword = KEYWORDS[r];
  const oklch = keyword ?? resolveColorRef(r, palettes).oklch;
  return { ref: r, oklch, css: toCss(oklch) };
}

/** Build palettes and resolve every role in both modes. Throws ColorRefError on a bad reference. */
export function resolveTheme(config: KerfConfig): Theme {
  const palettes = generatePalettes(config.brand);
  const values = { ...DEFAULT_ROLES, ...config.color };
  const roles: Theme["roles"] = {};
  for (const [name, value] of Object.entries(values)) {
    const refs = typeof value === "string" ? { light: value, dark: mirrorRef(value) } : value;
    roles[name] = {
      light: resolveColor(refs.light, palettes),
      dark: resolveColor(refs.dark, palettes),
    };
  }
  return { palettes, roles, values };
}
