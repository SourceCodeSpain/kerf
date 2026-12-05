import { describe, expect, test } from "vitest";
import {
  boxHeight,
  checkConfig,
  checkContrast,
  checkPair,
  checkTapTarget,
  formatDiagnostics,
  formatRatio,
  impliedPairs,
  mirrorRef,
  requiredRatio,
  resolveTheme,
  type Diagnostic,
} from "../src/index.js";

describe("theme roles", () => {
  test("mirrorRef flips steps and keywords", () => {
    expect(mirrorRef("neutral.50")).toBe("neutral.950");
    expect(mirrorRef("brand.600")).toBe("brand.400");
    expect(mirrorRef("brand.500")).toBe("brand.500");
    expect(mirrorRef("white")).toBe("black");
  });

  test("single references get a mirrored dark value; explicit pairs are kept", () => {
    const theme = resolveTheme({
      brand: { hue: 250 },
      color: { accent: { light: "brand.700", dark: "brand.300" } },
    });
    expect(theme.roles.surface!.dark.ref).toBe("neutral.950");
    expect(theme.roles.text!.dark.ref).toBe("neutral.50");
    expect(theme.roles["on-accent"]!.dark.ref).toBe("black");
    expect(theme.roles.accent!.light.ref).toBe("brand.700");
    expect(theme.roles.accent!.dark.ref).toBe("brand.300");
    expect(theme.roles.surface!.light.css).toMatch(/^oklch\(/);
  });

  test("implied pairs: on-X on X, text* on surface*", () => {
    const pairs = impliedPairs(resolveTheme({ brand: { hue: 250 } }));
    expect(pairs).toContainEqual(["on-accent", "accent"]);
    expect(pairs).toContainEqual(["text-muted", "surface-raised"]);
    expect(pairs).not.toContainEqual(["border", "surface"]);
  });
});

describe("contrast", () => {
  test("WCAG thresholds", () => {
    expect(requiredRatio()).toBe(4.5);
    expect(requiredRatio({ large: true })).toBe(3);
    expect(requiredRatio({ level: "AAA" })).toBe(7);
    expect(requiredRatio({ level: "AAA", large: true })).toBe(4.5);
  });

  test("ratios display rounded down", () => {
    expect(formatRatio(4.4999)).toBe("4.4:1");
    expect(formatRatio(2.96)).toBe("2.9:1");
  });

  test("default roles pass AA in light and dark for every hue", () => {
    for (let hue = 0; hue < 360; hue += 5) {
      for (const chroma of [0.05, 0.16, 0.3]) {
        const { diagnostics } = checkConfig({ brand: { hue, chroma } });
        expect(diagnostics, `hue ${hue}, chroma ${chroma}`).toEqual([]);
      }
    }
  });

  test("checkContrast reports both modes", () => {
    const theme = resolveTheme({ brand: { hue: 250 } });
    const results = checkContrast("text", "surface", theme);
    expect(results.map((r) => r.mode)).toEqual(["light", "dark"]);
    expect(results.every((r) => r.pass)).toBe(true);
  });

  test("a failing single-value role: one diagnostic per pair, one fix for both modes", () => {
    const { diagnostics } = checkConfig({ brand: { hue: 140 }, color: { "text-muted": "neutral.500" } });
    const onSurface = diagnostics.filter((d) => d.message.startsWith("text-muted on surface "));
    expect(onSurface).toHaveLength(1);
    expect(onSurface[0]!.message).toMatch(
      /^text-muted on surface — contrast light \d\.\d:1 \(neutral\.500 on neutral\.50\), dark \d\.\d:1 \(neutral\.500 on neutral\.950\), needs 4\.5:1$/,
    );
    // neutral.600 mirrors to neutral.400, which passes in dark: one edit fixes both.
    expect(onSurface[0]!.suggestion).toBe('"text-muted": "neutral.600"');
  });

  test("a { light, dark } role is fixed only in the mode that fails", () => {
    const { diagnostics } = checkConfig({
      brand: { hue: 250 },
      color: { "text-muted": { light: "neutral.700", dark: "neutral.600" } },
    });
    const d = diagnostics.find((x) => x.message.startsWith("text-muted on surface "));
    expect(d?.message).toContain("dark");
    expect(d?.message).not.toContain("light");
    // neutral.500 is 4.4:1 on neutral.950, so the nearest passing dark step is 400.
    expect(d?.suggestion).toBe('"text-muted": { light: "neutral.700", dark: "neutral.400" }');
  });

  test("when the text is white or black, the fix moves the background", () => {
    const { diagnostics } = checkConfig({ brand: { hue: 250 }, color: { accent: "brand.400" } });
    const d = diagnostics.find((x) => x.message.startsWith("on-accent on accent"));
    expect(d?.suggestion).toBe('"accent": "brand.600"');
  });

  test("AAA is stricter than the defaults", () => {
    const { diagnostics } = checkConfig({ brand: { hue: 250 }, rules: { contrast: "AAA" } });
    const muted = diagnostics.find((d) => d.message.startsWith("text-muted on surface "));
    expect(muted?.message).toContain("needs 7:1");
    expect(muted?.suggestion).toBe('"text-muted": "neutral.800"');
  });

  test("bad colour references become diagnostics, not crashes", () => {
    const { diagnostics, theme } = checkConfig({ brand: { hue: 250 }, color: { accent: "brand.650" } });
    expect(theme).toBeUndefined();
    expect(diagnostics).toEqual([
      expect.objectContaining({ rule: "color-ref", suggestion: "brand.600", file: "kerf.config.js" }),
    ]);
    expect(diagnostics[0]!.message).not.toContain("→");
  });

  test("usage check: the brief's example", () => {
    const theme = resolveTheme({ brand: { hue: 250 } });
    const d = checkPair("text-muted", "accent", theme, { file: "card.html", line: 12 });
    expect(d?.message).toMatch(/^fg:text-muted on bg:accent — contrast \d\.\d:1, needs 4\.5:1$/);
    expect(d?.suggestion).toBe("on-accent");
    expect(checkPair("on-accent", "accent", theme)).toBeUndefined();
  });

  test("usage check names the mode when only one fails", () => {
    const theme = resolveTheme({
      brand: { hue: 250 },
      color: { note: { light: "neutral.900", dark: "neutral.800" } },
    });
    const d = checkPair("note", "surface", theme);
    expect(d?.message).toMatch(/^fg:note on bg:surface \(dark\) — /);
    expect(d?.suggestion).toBe("text");
  });
});

describe("tap targets", () => {
  test("height from font, line height, padding and border", () => {
    expect(boxHeight({ fontSize: 16, lineHeight: 1.5, padY: 8 })).toBe(40);
    expect(boxHeight({ fontSize: 16, lineHeight: 1.5, padY: 8, border: 1 })).toBe(42);
    expect(boxHeight({ fontSize: 14, lineHeight: 1.5, padY: 4, minHeight: 44 })).toBe(44);
  });

  test("too short fails with the smallest padding on the scale that fixes it", () => {
    const d = checkTapTarget({ fontSize: 16, lineHeight: 1.5, padY: 8 }, { name: "button primary" });
    expect(d?.message).toBe("button primary — tap target 40px tall, needs 44px");
    expect(d?.suggestion).toBe("pad-y 12");
  });

  test("passes at or above the minimum, and respects a custom minimum", () => {
    expect(checkTapTarget({ fontSize: 14, lineHeight: 1.5, padY: 12 })).toBeUndefined();
    expect(checkTapTarget({ fontSize: 16, lineHeight: 1.5, padY: 10 })).toBeUndefined();
    expect(checkTapTarget({ fontSize: 16, lineHeight: 1.5, padY: 8 }, { min: 24 })).toBeUndefined();
  });

  test("when no padding on the scale is enough, says to add a larger value", () => {
    const d = checkTapTarget({ fontSize: 12, lineHeight: 1, padY: 0 }, { min: 44, space: [0, 4, 8] });
    expect(d?.suggestion).toBe("more pad-y: add a larger value to the space scale");
  });
});

describe("formatDiagnostics", () => {
  test("matches the brief's output, with aligned locations", () => {
    const list: Diagnostic[] = [
      {
        rule: "contrast",
        severity: "error",
        file: "card.html",
        line: 12,
        message: "fg:text-muted on bg:accent — contrast 2.9:1, needs 4.5:1",
        suggestion: "on-accent",
      },
      {
        rule: "color-ref",
        severity: "error",
        file: "hero.html",
        line: 4,
        message: "pad 13 — not in space scale",
        suggestion: "nearest: 12 or 16",
      },
    ];
    expect(formatDiagnostics(list)).toBe(
      "✗ card.html:12  fg:text-muted on bg:accent — contrast 2.9:1, needs 4.5:1 → try on-accent\n" +
        "✗ hero.html:4   pad 13 — not in space scale → nearest: 12 or 16",
    );
  });
});
