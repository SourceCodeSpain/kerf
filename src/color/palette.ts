import { editDistance, has } from "../util.js";
import { clampToSrgb, toCss, toHex, type Oklch } from "./oklch.js";

export const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export type Step = (typeof STEPS)[number];

/**
 * Target OKLCH lightness per step. Fixed across hues so the same step means
 * the same lightness in every palette: a role like "brand.600" keeps its
 * contrast when the brand hue changes.
 *
 * 600 is tuned so that, for every hue and chroma, it passes WCAG AA (4.5:1)
 * both as a background under white text and as text on step 50. Greens are
 * the worst case; 0.52 leaves ≥5.1:1 on white and ≥4.8:1 on 50. Locked in
 * by tests: don't raise it without re-checking.
 */
export const LIGHTNESS: Record<Step, number> = {
  50: 0.975,
  100: 0.945,
  200: 0.89,
  300: 0.82,
  400: 0.72,
  500: 0.62,
  600: 0.52,
  700: 0.45,
  800: 0.39,
  900: 0.32,
  950: 0.25,
};

/**
 * Share of the requested chroma used at each step. The ends are near
 * white and near black and can't hold much colour, so they get less.
 */
export const CHROMA_SCALE: Record<Step, number> = {
  50: 0.12,
  100: 0.25,
  200: 0.45,
  300: 0.7,
  400: 0.9,
  500: 1,
  600: 1,
  700: 0.92,
  800: 0.8,
  900: 0.65,
  950: 0.5,
};

export interface PaletteOptions {
  /** Hue in degrees, 0–360. */
  hue: number;
  /** Peak chroma requested (default 0.16). Steps that can't reach it in sRGB are clamped. */
  chroma?: number;
}

export interface Swatch {
  step: Step;
  oklch: Oklch;
  /** CSS `oklch()` value. */
  css: string;
  /** sRGB hex fallback. */
  hex: string;
  /** True if chroma had to be lowered to fit sRGB. */
  clamped: boolean;
}

export type Palette = Record<Step, Swatch>;

export const DEFAULT_CHROMA = 0.16;

export function generatePalette({ hue, chroma = DEFAULT_CHROMA }: PaletteOptions): Palette {
  if (!Number.isFinite(hue)) throw new TypeError(`hue must be a number, got ${hue}`);
  if (!Number.isFinite(chroma) || chroma < 0) {
    throw new TypeError(`chroma must be a non-negative number, got ${chroma}`);
  }
  const h = ((hue % 360) + 360) % 360;

  const palette = {} as Palette;
  for (const step of STEPS) {
    const wanted: Oklch = { l: LIGHTNESS[step], c: chroma * CHROMA_SCALE[step], h };
    const oklch = clampToSrgb(wanted);
    palette[step] = {
      step,
      oklch,
      css: toCss(oklch),
      hex: toHex(oklch),
      clamped: oklch.c < wanted.c - 1e-4,
    };
  }
  return palette;
}

/** CSS custom properties for a palette: `--k-<name>-<step>: oklch(...)`. */
export function paletteToCss(name: string, palette: Palette): string {
  return STEPS.map((s) => `  --k-${name}-${s}: ${palette[s].css};`).join("\n");
}

/** Peak chroma of the neutral scale: grey with a faint tint of the brand hue. */
export const NEUTRAL_CHROMA = 0.02;

export type Palettes = Record<string, Palette>;

/** Hue of the danger palette: red, whatever the brand is, so errors read as errors. */
export const DANGER_HUE = 27;

/**
 * Hues of the other status palettes, fixed like danger's so a success
 * message reads as green whatever the brand is.
 */
export const STATUS_HUES = { danger: DANGER_HUE, success: 150, warning: 70, info: 245 } as const;
export type Status = keyof typeof STATUS_HUES;
export const STATUSES = Object.keys(STATUS_HUES) as Status[];

/**
 * The palettes a config's brand generates: `brand`, a brand-tinted
 * `neutral`, and the status palettes `danger` (red), `success` (green),
 * `warning` (amber) and `info` (blue). Roles reference them as
 * "brand.600", "neutral.900" or "danger.700". `extra` adds the config's
 * own palettes (`palettes: { green: { hue: 150 } }`).
 */
export function generatePalettes(
  brand: { hue: number; chroma?: number },
  extra: Record<string, PaletteOptions> = {},
): Palettes {
  return {
    brand: generatePalette(brand),
    neutral: generatePalette({ hue: brand.hue, chroma: NEUTRAL_CHROMA }),
    ...Object.fromEntries(STATUSES.map((s) => [s, generatePalette({ hue: STATUS_HUES[s], chroma: DEFAULT_CHROMA })])),
    // Your own palettes, from the config's `palettes`; a name of Kerf's own replaces it.
    ...Object.fromEntries(Object.entries(extra).map(([name, o]) => [name, generatePalette(o)])),
  };
}

/** One `:root` block declaring every palette's custom properties. */
export function palettesToCss(palettes: Palettes): string {
  const body = Object.entries(palettes)
    .map(([name, p]) => paletteToCss(name, p))
    .join("\n");
  return `:root {\n${body}\n}\n`;
}

export class ColorRefError extends Error {
  constructor(
    message: string,
    readonly suggestion?: string,
  ) {
    super(suggestion ? `${message} → try ${suggestion}` : message);
    this.name = "ColorRefError";
  }
}

const isStep = (n: number): n is Step => (STEPS as readonly number[]).includes(n);

function nearestStep(n: number): Step {
  return STEPS.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best));
}

/**
 * Resolve a reference like "brand.600" to its swatch. Unknown palettes or
 * steps throw a ColorRefError carrying the closest valid reference.
 */
export function resolveColorRef(ref: string, palettes: Palettes): Swatch {
  const match = /^([a-z][\w-]*)\.(\d+)$/i.exec(ref.trim());
  const names = Object.keys(palettes);
  if (!match) {
    throw new ColorRefError(`"${ref}" is not a colour reference (expected <palette>.<step>, e.g. brand.600, or an exact colour, e.g. #1663b0)`);
  }
  const [, name, stepText] = match as unknown as [string, string, string];
  const step = Number(stepText);

  const palette = has(palettes, name) ? palettes[name] : undefined;
  if (!palette) {
    const closest = names.reduce((best, n) => (editDistance(name, n) < editDistance(name, best) ? n : best));
    const s = isStep(step) ? step : nearestStep(step);
    throw new ColorRefError(`unknown palette "${name}" in "${ref}"`, `${closest}.${s}`);
  }
  if (!isStep(step)) {
    throw new ColorRefError(`"${ref}": ${step} is not a palette step`, `${name}.${nearestStep(step)}`);
  }
  return palette[step];
}
