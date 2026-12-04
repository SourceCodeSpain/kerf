import { describe, expect, test } from "vitest";
import {
  DANGER_HUE,
  STATUSES,
  STATUS_HUES,
  ColorRefError,
  NEUTRAL_CHROMA,
  STEPS,
  clampToSrgb,
  contrastRatio,
  generatePalette,
  generatePalettes,
  palettesToCss,
  resolveColorRef,
  inSrgbGamut,
  oklchToRgb,
  paletteToCss,
  rgbToOklch,
  toHex,
} from "../src/index.js";

describe("oklch conversion", () => {
  test("white, black and mid grey", () => {
    expect(toHex({ l: 1, c: 0, h: 0 })).toBe("#ffffff");
    expect(toHex({ l: 0, c: 0, h: 0 })).toBe("#000000");
    expect(rgbToOklch([1, 1, 1]).l).toBeCloseTo(1, 4);
  });

  test("pure sRGB red matches the published OKLCH value", () => {
    const red = rgbToOklch([1, 0, 0]);
    expect(red.l).toBeCloseTo(0.628, 3);
    expect(red.c).toBeCloseTo(0.2577, 3);
    expect(red.h).toBeCloseTo(29.23, 1);
  });

  test("round trip sRGB -> OKLCH -> sRGB", () => {
    for (const rgb of [[0.2, 0.5, 0.8], [0.9, 0.1, 0.4], [0.33, 0.33, 0.33]] as const) {
      const back = oklchToRgb(rgbToOklch([...rgb]));
      back.forEach((v, i) => expect(v).toBeCloseTo(rgb[i]!, 5));
    }
  });

  test("clampToSrgb lowers only chroma", () => {
    const wanted = { l: 0.9, c: 0.35, h: 150 };
    expect(inSrgbGamut(wanted)).toBe(false);
    const clamped = clampToSrgb(wanted);
    expect(inSrgbGamut(clamped)).toBe(true);
    expect(clamped.l).toBe(0.9);
    expect(clamped.h).toBe(150);
    expect(clamped.c).toBeLessThan(0.35);
    expect(clamped.c).toBeGreaterThan(0.05);
  });
});

describe("generatePalette", () => {
  const hues = [0, 29, 60, 110, 150, 200, 250, 280, 330];

  test("every step of every hue is in sRGB, even at very high chroma", () => {
    for (const hue of hues) {
      for (const chroma of [0.05, 0.16, 0.4]) {
        const p = generatePalette({ hue, chroma });
        for (const s of STEPS) expect(inSrgbGamut(p[s].oklch), `${hue}/${chroma}/${s}`).toBe(true);
      }
    }
  });

  test("lightness falls strictly from 50 to 950", () => {
    for (const hue of hues) {
      const p = generatePalette({ hue });
      for (let i = 1; i < STEPS.length; i++) {
        expect(p[STEPS[i]!].oklch.l).toBeLessThan(p[STEPS[i - 1]!].oklch.l);
      }
    }
  });

  test("same step has the same lightness across hues", () => {
    const a = generatePalette({ hue: 30 });
    const b = generatePalette({ hue: 250 });
    for (const s of STEPS) expect(a[s].oklch.l).toBe(b[s].oklch.l);
  });

  test("hue is normalised and chroma 0 gives greys", () => {
    expect(generatePalette({ hue: -110 })[500].oklch.h).toBe(250);
    expect(generatePalette({ hue: 610 })[500].oklch.h).toBe(250);
    const grey = generatePalette({ hue: 250, chroma: 0 })[500].hex;
    expect(grey.slice(1, 3)).toBe(grey.slice(3, 5));
    expect(grey.slice(3, 5)).toBe(grey.slice(5, 7));
  });

  test("flags clamped steps", () => {
    const p = generatePalette({ hue: 110, chroma: 0.4 });
    expect(Object.values(p).some((s) => s.clamped)).toBe(true);
    expect(Object.values(generatePalette({ hue: 250, chroma: 0.02 })).some((s) => s.clamped)).toBe(false);
  });

  test("rejects bad input", () => {
    expect(() => generatePalette({ hue: NaN })).toThrow(TypeError);
    expect(() => generatePalette({ hue: 10, chroma: -1 })).toThrow(TypeError);
  });

  test("paletteToCss emits one custom property per step", () => {
    const css = paletteToCss("brand", generatePalette({ hue: 250 }));
    expect(css.split("\n")).toHaveLength(11);
    expect(css).toMatch(/^  --k-brand-50: oklch\([\d.]+% [\d.]+ 250\);/);
  });
});

describe("contrast guarantees across hues", () => {
  const WHITE = { l: 1, c: 0, h: 0 };

  test("contrastRatio matches known WCAG values", () => {
    expect(contrastRatio(WHITE, { l: 0, c: 0, h: 0 })).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, WHITE)).toBeCloseTo(1, 5);
  });

  test("600 passes AA under white text and as text on 50, for every hue and chroma", () => {
    for (let hue = 0; hue < 360; hue += 3) {
      for (const chroma of [0, 0.05, 0.1, 0.16, 0.25, 0.37]) {
        const p = generatePalette({ hue, chroma });
        const at = `hue ${hue}, chroma ${chroma}`;
        expect(contrastRatio(p[600].oklch, WHITE), at).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p[600].oklch, p[50].oklch), at).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p[900].oklch, p[100].oklch), at).toBeGreaterThanOrEqual(7);
      }
    }
  });
});

describe("palettes and references", () => {
  const palettes = generatePalettes({ hue: 250, chroma: 0.16 });

  test("brand and a faintly tinted neutral share the brand hue; status palettes keep their hue whatever the brand", () => {
    expect(Object.keys(palettes)).toEqual(["brand", "neutral", "danger", "success", "warning", "info"]);
    expect(palettes.danger![600].oklch.h).toBe(DANGER_HUE);
    for (const s of STATUSES) expect(palettes[s]![600].oklch.h).toBe(STATUS_HUES[s]);
    expect(palettes.neutral![500].oklch.h).toBe(250);
    expect(palettes.neutral![500].oklch.c).toBeLessThanOrEqual(NEUTRAL_CHROMA);
  });

  test("palettesToCss wraps every palette in one :root block", () => {
    const css = palettesToCss(palettes);
    expect(css.startsWith(":root {\n")).toBe(true);
    expect(css).toContain("--k-brand-600:");
    expect(css).toContain("--k-neutral-950:");
    expect(css.match(/--k-/g)).toHaveLength(66);
  });

  test("resolves valid references", () => {
    expect(resolveColorRef("brand.600", palettes)).toBe(palettes.brand![600]);
    expect(resolveColorRef(" neutral.50 ", palettes)).toBe(palettes.neutral![50]);
  });

  test("bad references throw with the nearest valid one", () => {
    const err = (ref: string) => {
      try {
        resolveColorRef(ref, palettes);
      } catch (e) {
        expect(e).toBeInstanceOf(ColorRefError);
        return e as ColorRefError;
      }
      throw new Error(`expected ${ref} to throw`);
    };
    expect(err("brand.650").suggestion).toBe("brand.600");
    expect(err("brand.975").suggestion).toBe("brand.950");
    expect(err("brnd.600").suggestion).toBe("brand.600");
    expect(err("nuetral.420").suggestion).toBe("neutral.400");
    expect(err("brand.650").message).toContain("→ try brand.600");
    expect(err("brand").suggestion).toBeUndefined();
  });
});
