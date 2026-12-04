/**
 * OKLCH <-> sRGB conversion and gamut mapping.
 * Matrices from Björn Ottosson's OKLab (https://bottosson.github.io/posts/oklab/).
 */

export interface Oklch {
  /** Lightness, 0–1 */
  l: number;
  /** Chroma, 0–~0.37 */
  c: number;
  /** Hue in degrees, 0–360 */
  h: number;
}

/** sRGB channels, gamma-encoded, 0–1 (may fall outside 0–1 before gamut mapping). */
export type Rgb = [r: number, g: number, b: number];

function linearToSrgb(x: number): number {
  const a = Math.abs(x);
  const v = a <= 0.0031308 ? 12.92 * a : 1.055 * a ** (1 / 2.4) - 0.055;
  return Math.sign(x) * v;
}

function srgbToLinear(x: number): number {
  const a = Math.abs(x);
  const v = a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4;
  return Math.sign(x) * v;
}

/** OKLCH -> linear sRGB (unclamped). */
export function oklchToLinearRgb({ l, c, h }: Oklch): Rgb {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);

  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;

  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

/** OKLCH -> gamma-encoded sRGB (unclamped). */
export function oklchToRgb(color: Oklch): Rgb {
  const [r, g, b] = oklchToLinearRgb(color);
  return [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b)];
}

/** Gamma-encoded sRGB -> OKLCH. */
export function rgbToOklch([r, g, b]: Rgb): Oklch {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l_ = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m_ = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s_ = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const c = Math.hypot(A, B);
  const h = c < 1e-7 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}

const EPS = 1e-6;

export function inSrgbGamut(color: Oklch): boolean {
  return oklchToLinearRgb(color).every((v) => v >= -EPS && v <= 1 + EPS);
}

/**
 * Bring a colour into sRGB by lowering chroma only, keeping lightness and hue
 * (binary search). Lightness is clamped to 0–1 first.
 */
export function clampToSrgb(color: Oklch): Oklch {
  const l = Math.min(1, Math.max(0, color.l));
  const base = { l, c: color.c, h: color.h };
  if (inSrgbGamut(base)) return base;

  let lo = 0;
  let hi = color.c;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (inSrgbGamut({ l, c: mid, h: color.h })) lo = mid;
    else hi = mid;
  }
  return { l, c: lo, h: color.h };
}

export function toHex(color: Oklch): string {
  return (
    "#" +
    oklchToRgb(color)
      .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

/** CSS `oklch()` string, rounded for output. */
export function toCss({ l, c, h }: Oklch): string {
  const r = (n: number, d: number) => Number(n.toFixed(d));
  return `oklch(${r(l * 100, 2)}% ${r(c, 4)} ${r(h, 2)})`;
}
