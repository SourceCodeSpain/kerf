import { describe, expect, test } from "vitest";
import { buildSystem, defineConfig } from "../src/index.js";

test("defineConfig returns the config unchanged", () => {
  const c = { brand: { hue: 250 } };
  expect(defineConfig(c)).toBe(c);
});

describe("config values a typo would turn into a default", () => {
  test("are errors", () => {
    const { diagnostics } = buildSystem({
      brand: { hue: 400 },
      space: [0, -4, 8, 8],
      text: { base: 0, ratio: 0.5, mobileRatio: 3, steps: ["sm", "base", "sm"] },
      rules: { contrast: "aaa" as never, tapTarget: -1, css: "eror" as never },
    });
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message.split(" — ")[0])).toEqual(
      expect.arrayContaining(["brand.hue", "space", "text.base", "text.ratio", "text.mobileRatio", "text.steps", "rules.contrast", "rules.tapTarget", "rules.css"]),
    );
    expect(diagnostics.find((d) => d.message.startsWith("rules.contrast"))?.suggestion).toBe(`"AAA"`);
  });
});


describe("line height", async () => {
  const { lineHeightFor } = await import("../src/compiler/system.js");
  test("roomy for reading text, a lead paragraph included; tighter as headings grow", () => {
    expect([16, 20, 21, 24, 26, 32, 40, 60].map(lineHeightFor)).toEqual([1.5, 1.5, 1.4, 1.4, 1.25, 1.25, 1.1, 1]);
  });
});

describe("exact colours and your own palettes", () => {
  test("a role can be an exact colour, written into the CSS as given", async () => {
    const { compile } = await import("../src/index.js");
    const { css, diagnostics } = compile(
      { brand: { hue: 250 }, color: { accent: { light: "#1663B0", dark: "#52b8ff" }, "on-accent": { light: "white", dark: "#07202d" } } },
      [{ path: "a.html", source: `<html lang="en"><title>t</title><main><h1>x</h1><a href="/" s="button primary">Go</a></main></html>` }],
    );
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(css).toContain("--k-accent: #1663b0");
    expect(css).toContain("--k-accent: #52b8ff");
    // Hover and active shades are derived from the exact colour too.
    expect(css).toMatch(/\.k-button--primary:hover/);
    expect(css).toMatch(/--k-accent-shade-1: #[0-9a-f]{6}/);
  });

  test("an exact colour that fails contrast is an error, and the fix is a nearby exact colour", async () => {
    const { checkConfig } = await import("../src/check/index.js");
    const { diagnostics } = checkConfig({ brand: { hue: 250 }, color: { "text-muted": { light: "#b0b0b0", dark: "#555555" } } });
    const fail = diagnostics.find((d) => d.severity === "error" && d.message.includes("text-muted"));
    expect(fail).toBeDefined();
    expect(fail!.suggestion).toMatch(/"text-muted": \{ light: "#[0-9a-f]{6}", dark: "#[0-9a-f]{6}" \}/);
  });

  test("palettes adds palettes for roles to use", async () => {
    const { compile } = await import("../src/index.js");
    const { css, diagnostics } = compile(
      { brand: { hue: 250 }, palettes: { green: { hue: 155, chroma: 0.12 } }, color: { whatsapp: { light: "green.700", dark: "green.300" } } },
      [{ path: "a.html", source: `<p s="whatsapp">x</p>` }],
    );
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(css).toMatch(/--k-whatsapp: oklch\(/);
  });

  test("a bad palette is an error", () => {
    const { diagnostics } = buildSystem({ brand: { hue: 250 }, palettes: { Green: { hue: 500, chroma: 2 } } });
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message.split(" — ")[0])).toEqual(["palettes.Green", "palettes.Green.hue", "palettes.Green.chroma"]);
  });

  test("a raw colour in your CSS that is exactly a role suggests that role", async () => {
    const { compile } = await import("../src/index.js");
    const r = compile({ brand: { hue: 250 }, color: { "text-link": { light: "#1663b0", dark: "#52b8ff" } } }, [], "kerf.config.js", [
      { path: "src/site.css", source: "a { color: #1663b0; }" },
    ]);
    expect(r.diagnostics.find((d) => d.rule === "css")?.suggestion).toBe("var(--k-text-link)");
  });
});

test("on-X-name is checked against X when there's no X-name role", async () => {
  const { checkConfig } = await import("../src/check/index.js");
  const { diagnostics } = checkConfig({ brand: { hue: 250 }, color: { deep: "#0b1a32", "on-deep": "#ffffff", "on-deep-muted": "#2b3b42" } });
  expect(diagnostics.some((d) => d.severity === "error" && d.message.startsWith("on-deep-muted on deep"))).toBe(true);
  expect(diagnostics.some((d) => d.message.startsWith("on-deep on"))).toBe(false);
});

describe("text.sizes", () => {
  test("adds a fixed step where its size falls, and can resize a ratio step", async () => {
    const { textScale } = await import("../src/compiler/system.js");
    const t = textScale({ base: 17, ratio: 1.25, mobileRatio: 1.16, sizes: { md: 15, xl: 24 } });
    expect([...t.keys()]).toEqual(["xs", "sm", "md", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl"]);
    expect(t.get("md")).toMatchObject({ px: 15, minPx: 15 });
    expect(t.get("xl")).toMatchObject({ px: 24, minPx: 24 });
    expect(t.get("lg")!.minPx).toBeLessThan(t.get("lg")!.px);
  });

  test("a sized step is a word and a variable, and your CSS can use its size", async () => {
    const { compile } = await import("../src/index.js");
    const r = compile({ brand: { hue: 250 }, text: { sizes: { md: 15 } } }, [{ path: "a.html", source: `<p s="md">x</p>` }], "kerf.config.js", [
      { path: "src/site.css", source: "a { font-size: 15px; } b { font-size: 15.5px; }" },
    ]);
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(r.css).toContain("--k-text-md: 0.9375rem");
    expect(r.diagnostics.filter((d) => d.rule === "css").map((d) => d.line)).toEqual([1]);
    expect(r.diagnostics.find((d) => d.rule === "css")?.message).toContain("15.5px");
  });

  test("a bad size, or a name that clashes with a colour role, is an error", () => {
    const { diagnostics } = buildSystem({ brand: { hue: 250 }, text: { sizes: { md: 0, muted: 14, "Big": 30 } } });
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message.split(" — ")[0])).toEqual(["text.sizes.md", "text.sizes.muted", "text.sizes.Big"]);
  });
});

describe("font fallbacks", () => {
  const newsreader = (fallback: object, display?: "optional") => ({
    family: "Newsreader",
    generic: "serif" as const,
    files: [{ src: "/fonts/newsreader-italic.woff2", style: "italic" as const, weight: 400, display }],
    fallback: { local: ["Georgia Italic"], style: "italic" as const, ...fallback },
  });
  const warnings = (font: object) =>
    buildSystem({ brand: { hue: 250 }, fonts: { serif: font as never } }).diagnostics.filter((d) => d.severity === "warning");

  test("one resized for width but not height warns: lines change height when the font swaps in", () => {
    const [w, ...rest] = warnings(newsreader({ sizeAdjust: 92 }));
    expect(rest).toEqual([]);
    expect(w?.rule).toBe("config");
    expect(w?.message).toBe(
      "fonts.serif.fallback — no ascent or descent: the fallback keeps its own line height, so lines change height when Newsreader swaps in and the page moves",
    );
    expect(w?.suggestion).toBe(`ascent and descent from Newsreader's file, as % of the font size, divided by sizeAdjust (or display: "optional" on its files)`);
  });

  test("names only what's missing", () => {
    expect(warnings(newsreader({ sizeAdjust: 92, ascent: 79.9 }))[0]?.message).toMatch(/^fonts\.serif\.fallback — no descent:/);
  });

  test("no warning with both, with display optional, or with no fallback", () => {
    expect(warnings(newsreader({ sizeAdjust: 92, ascent: 79.9, descent: 28.8, lineGap: 0 }))).toEqual([]);
    expect(warnings(newsreader({ sizeAdjust: 92 }, "optional"))).toEqual([]);
    expect(warnings({ family: "Newsreader", files: [{ src: "/fonts/newsreader-italic.woff2" }] })).toEqual([]);
  });
});
