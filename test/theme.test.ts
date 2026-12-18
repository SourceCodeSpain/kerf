import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { applyTheme, buildSystem, compile, defineConfig, defineTheme, type KerfTheme } from "../src/index.js";
import { loadConfig } from "../src/node/project.js";

const theme = defineTheme({
  kerf: "1",
  requires: ">=0.16.0",
  meta: { id: "test-warm", name: "Test Warm", version: "1.0.0", author: { name: "Kerf" }, license: "free", tags: ["test"] },
  brand: { hue: 40, chroma: 0.15, radius: 8, font: "Georgia" },
  palettes: { teal: { hue: 185, chroma: 0.09 } },
  color: { accent: "brand.700", "text-link": "teal.700" },
  text: { ratio: 1.2, sizes: { md: 15 } },
  components: { card: { base: { pad: 24, bg: "surface-raised", round: true } } },
  rules: { contrast: "AA" },
});

const page = `<html lang="en"><title>t</title><main><h1>x</h1><p s="text md">Hi <a href="/">there</a></p><a href="/" s="button primary">Go</a></main></html>`;

describe("a theme under the config", () => {
  test("gives the brand, roles, palettes, sizes and components", () => {
    const c = defineConfig({ theme });
    expect(c.brand).toEqual(theme.brand);
    expect(c.color).toEqual(theme.color);
    expect(c.text?.sizes).toEqual({ md: 15 });
    const { system, diagnostics } = buildSystem(c);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(system?.radius).toBe(8);
    expect(system?.components.card?.base?.pad).toBe(24);
    expect(system?.theme.palettes.teal).toBeDefined();
  });

  test("the config wins, key by key", () => {
    const c = defineConfig({ theme, brand: { hue: 250 }, color: { accent: "brand.600" }, components: { card: { base: { pad: 16 } } } });
    expect(c.brand).toEqual({ ...theme.brand, hue: 250 });
    expect(c.color).toEqual({ accent: "brand.600", "text-link": "teal.700" });
    expect(c.components?.card?.base).toEqual({ pad: 16 });
    expect(c.palettes).toEqual(theme.palettes);
  });

  test("applying it twice changes nothing, and a config without one is left alone", () => {
    const once = applyTheme({ theme, color: { accent: "brand.600" } });
    expect(applyTheme(once)).toEqual(once);
    const plain = { brand: { hue: 250 } };
    expect(applyTheme(plain)).toBe(plain);
  });

  test("compiles a page with the theme's look, and buildSystem takes the config before merging too", () => {
    const { css, diagnostics } = compile({ theme } as never, [{ path: "a.html", source: page }]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(css).toContain("--k-text-md");
    expect(css).toContain("Georgia");
  });

  test("a theme's colours are checked like the config's", () => {
    const bad = defineTheme({ ...theme, color: { text: "neutral.300" } });
    const { diagnostics } = buildSystem({ theme: bad } as never);
    expect(diagnostics.some((d) => d.rule === "contrast" && d.severity === "error")).toBe(true);
  });
});

describe("what a theme may not set", () => {
  const check = (t: unknown) => buildSystem({ theme: t as KerfTheme } as never).diagnostics.filter((d) => d.rule === "theme");

  test("a good theme has nothing to report", () => {
    expect(check(theme)).toEqual([]);
  });

  test("the names templates are written in stay Kerf's", () => {
    const messages = check({ ...theme, space: [0, 5, 10], widths: [500], breakpoints: { md: 700 }, text: { steps: ["s", "base"] }, rules: { contrast: "AA", tapTarget: 24 } })
      .map((d) => d.message);
    expect(messages).toEqual(expect.arrayContaining([
      expect.stringContaining("can't set space"),
      expect.stringContaining("can't set widths"),
      expect.stringContaining("can't set breakpoints"),
      expect.stringContaining("can't set text.steps"),
      expect.stringContaining("can't set rules.tapTarget"),
    ]));
    expect(messages.every((m) => m.startsWith("theme test-warm — "))).toBe(true);
  });

  test("format and meta", () => {
    const messages = check({ ...theme, kerf: "2", meta: { id: "Harbour Theme", version: "1", license: "gpl" } }).map((d) => d.message);
    expect(messages.join("\n")).toMatch(/made for theme format "2"; this Kerf reads format "1"/);
    for (const m of ["meta.id", "meta.name", "meta.version", "meta.author.name", "meta.license"]) {
      expect(messages.some((x) => x.includes(m))).toBe(true);
    }
    expect(check({ ...theme, kerf: undefined })[0]?.suggestion).toBe(`kerf: "1"`);
    expect(check({ ...theme, motion: {} })[0]?.message).toContain("unknown key motion");
  });
});

describe("kerf.config.js with a theme", () => {
  test("loads with no brand of its own", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kerf-theme-"));
    await writeFile(join(dir, "theme.mjs"), `export default ${JSON.stringify(theme)};`);
    await writeFile(join(dir, "kerf.config.mjs"), `import theme from "./theme.mjs";\nexport default { theme, color: { accent: "brand.600" } };`);
    const { config } = await loadConfig(dir);
    expect(config.brand.hue).toBe(40);
    expect(config.color?.accent).toBe("brand.600");
    expect(config.color?.["text-link"]).toBe("teal.700");
  });

  test("a theme that isn't an object says what it should be", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kerf-theme-"));
    await writeFile(join(dir, "kerf.config.mjs"), `export default { theme: "harbour" };`);
    await expect(loadConfig(dir)).rejects.toThrow(/theme must be a theme made with defineTheme/);
  });
});

const h1Page = `<!doctype html><html lang="en"><title>t</title><main><h1>x</h1><p s="font headings shadow 2">y</p></main></html>`;

describe("a headings font", () => {
  test("goes on h1 to h6, and font headings gives it to anything", () => {
    const { css, diagnostics } = compile({ brand: { hue: 250, headings: "Fraunces" } }, [{ path: "a.html", source: h1Page }]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(css).toMatch(/--k-font-headings: Fraunces, system-ui/);
    expect(css).toMatch(/:where\(h1, h2, h3, h4, h5, h6\) \{\n  overflow-wrap: break-word;\n  font-family: var\(--k-font-headings\);/);
    expect(css).toContain(".k-font-headings");
  });

  test("can name one of your fonts, and comes from a theme", () => {
    const t = defineTheme({ ...theme, brand: { hue: 40, headings: "display" }, fonts: { display: { family: "Fraunces", generic: "serif" } } });
    const { css, diagnostics } = compile(defineConfig({ theme: t }), [{ path: "a.html", source: h1Page }]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(css).toMatch(/--k-font-headings: "Fraunces", Georgia/);
  });

  test("without it, headings keep the page font and font headings is unknown", () => {
    const { css, diagnostics } = compile({ brand: { hue: 250 } }, [{ path: "a.html", source: h1Page }]);
    expect(css).not.toContain("--k-font-headings");
    expect(diagnostics.some((d) => d.severity === "error" && /font/.test(d.message))).toBe(true);
  });

  test("an empty one, or a clash with fonts.headings, is an error", () => {
    const msgs = (c: object) => buildSystem(c as never).diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
    expect(msgs({ brand: { hue: 250, headings: " " } }).join()).toContain("brand.headings");
    expect(msgs({ brand: { hue: 250, headings: "Inter" }, fonts: { headings: { family: "Lora" } } }).join()).toContain("fonts.headings");
  });
});

describe("shadows", () => {
  test("Kerf's own are unchanged when none are set", () => {
    const { css } = compile({ brand: { hue: 250 } }, [{ path: "a.html", source: h1Page }]);
    expect(css).toMatch(/--k-shadow-1: 0 1px 2px oklch\([^)]+ \/ 0\.08\), 0 1px 3px oklch\([^)]+ \/ 0\.06\)/);
    expect(css).toMatch(/--k-shadow-3: 0 4px 8px oklch\([^)]+ \/ 0\.06\), 0 16px 40px oklch\([^)]+ \/ 0\.16\)/);
  });

  test("a level of your own, tinted from the palettes and stronger in dark mode; others stay", () => {
    const { css, diagnostics } = compile(
      { brand: { hue: 250 }, shadows: { tint: "brand.950", 2: [{ x: 1, y: 4, blur: 12, spread: -2, alpha: 0.1 }] } },
      [{ path: "a.html", source: h1Page.replace("font headings ", "") }],
    );
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const two = [...css.matchAll(/--k-shadow-2: ([^;]+)/g)].map((m) => m[1]);
    expect(two[0]).toMatch(/^1px 4px 12px -2px oklch\(25% [\d.]+ 250 \/ 0\.1\)$/);
    expect(two[1]).toMatch(/ \/ 0\.3\)$/);
    expect(css).toMatch(/--k-shadow-1: 0 1px 2px/);
  });

  test("a theme's, with the config winning per level", () => {
    const t = defineTheme({ ...theme, shadows: { 1: [{ y: 1, blur: 1, alpha: 0.2 }], 3: [{ y: 30, blur: 60, alpha: 0.3 }] } });
    const c = defineConfig({ theme: t, shadows: { 3: [{ y: 8, blur: 24, alpha: 0.12 }] } });
    expect(c.shadows).toEqual({ 1: [{ y: 1, blur: 1, alpha: 0.2 }], 3: [{ y: 8, blur: 24, alpha: 0.12 }] });
  });

  test("bad values are errors", () => {
    const msgs = buildSystem({ brand: { hue: 250 }, shadows: { tint: "#000", 4: [], 1: [{ y: "2", blur: -1, alpha: 2 }], 2: [] } } as never)
      .diagnostics.filter((d) => d.severity === "error").map((d) => d.message.split(" — ")[0]);
    expect(msgs).toEqual(expect.arrayContaining(["shadows.tint", "shadows.4", "shadows.1[0].y", "shadows.1[0].blur", "shadows.1[0].alpha", "shadows.2"]));
  });
});

describe("display sizes", () => {
  test("4xl to 6xl follow the ratio, tighten, and shrink on phones with mobileRatio", async () => {
    const { textScale } = await import("../src/compiler/system.js");
    const t = textScale({ base: 17, ratio: 1.3, mobileRatio: 1.18 });
    expect([...t.keys()].slice(-3)).toEqual(["4xl", "5xl", "6xl"]);
    const six = t.get("6xl")!;
    expect(six.px).toBeGreaterThan(100);
    expect(six.minPx).toBeLessThan(60);
    expect(six).toMatchObject({ lineHeight: 1, tracking: -0.03 });
    const { css, diagnostics } = compile({ brand: { hue: 30 }, text: { base: 17, ratio: 1.3, mobileRatio: 1.18 } }, [
      { path: "a.html", source: `<!doctype html><html lang="en"><title>t</title><main><h1 s="6xl">Big</h1></main></html>` },
    ]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(css).toMatch(/--k-text-6xl: clamp\(/);
  });
});

describe("a theme's own status colours", () => {
  test("palettes named success, warning, info or danger replace Kerf's, and are checked", () => {
    const t = defineTheme({ ...theme, palettes: { ...theme.palettes, success: { hue: 120, chroma: 0.08 }, info: { hue: 60, chroma: 0.07 } } });
    const { system, diagnostics } = buildSystem(defineConfig({ theme: t }));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(system!.theme.roles["text-success"]!.light.oklch.h).toBeCloseTo(120, 0);
    expect(system!.theme.roles["surface-info"]!.light.oklch.h).toBeCloseTo(60, 0);
  });
});

describe("a theme's components change Kerf's", () => {
  const withButton = (button: object) => defineTheme({ ...theme, components: { button } as never });

  test("prop by prop: the rest of Kerf's button stays, round replaces radius", () => {
    const { system, diagnostics } = buildSystem(defineConfig({ theme: withButton({ base: { round: "full", "pad-x": 24 } }) }));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const b = system!.components.button!;
    expect(b.interactive).toBe(true);
    expect(b.base).toMatchObject({ round: "full", "pad-x": 24, "pad-y": 12, bg: "surface-raised", fg: "text" });
    expect(b.base?.radius).toBeUndefined();
    expect(b.variants?.primary).toMatchObject({ bg: "accent", fg: "on-accent" });
  });

  test("variant by variant, and new variants are added", () => {
    const { system } = buildSystem(defineConfig({ theme: withButton({ variants: { primary: { weight: "bold" }, ghost: { bg: "surface", border: "surface" } } }) }));
    const v = system!.components.button!.variants!;
    expect(v.primary).toMatchObject({ bg: "accent", weight: "bold" });
    expect(v.ghost).toMatchObject({ bg: "surface" });
  });

  test("the site's own config still replaces, and a theme's new component is its own", () => {
    const own = { base: { pad: 8 } };
    const { system } = buildSystem(defineConfig({ theme: withButton({ base: { round: "full" } }), components: { button: own } }));
    expect(system!.components.button).toEqual(own);
    const t = defineTheme({ ...theme, components: { hero: { base: { pad: 48 } } } });
    expect(buildSystem(defineConfig({ theme: t })).system!.components.hero).toEqual({ base: { pad: 48 } });
  });

  test("the merged button renders and passes its checks", () => {
    const { css, diagnostics } = compile(defineConfig({ theme: withButton({ base: { round: "full" } }) }), [
      { path: "a.html", source: `<!doctype html><html lang="en"><title>t</title><main><h1>x</h1><a href="/" s="button primary">Go</a></main></html>` },
    ]);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(css).toMatch(/\.k-button \{[^}]*border-radius: 9999px/);
  });
});

describe("round none", () => {
  test("takes an element's corners away, images included", () => {
    const r = compile({ brand: { hue: 30 } }, [{ path: "a.html", source: '<img s="round none" alt="" src="a.jpg" width="4" height="3"><div s="md:round none"></div>' }]);
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(r.css).toMatch(/\.k-round-none\s*\{\s*border-radius: 0;?\s*\}/);
    expect(r.css).toContain("k-md-round-none");
  });
});

describe("dark-mode shades", () => {
  const page = '<a href="/" s="button primary">Book</a>';
  test("darken when lightening would fail the role's own text", () => {
    const r = compile(
      { brand: { hue: 38 }, color: { accent: { light: "brand.600", dark: "#b13c11" }, "on-accent": "#fff8ee" } },
      [{ path: "a.html", source: page }],
    );
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
  test("still lighten when they can", () => {
    const r = compile({ brand: { hue: 250 } }, [{ path: "a.html", source: page }]);
    const dark = r.css.slice(r.css.indexOf("prefers-color-scheme: dark"));
    const v = (name: string) => Number(new RegExp(`${name}: oklch\\(([\\d.]+)%`).exec(dark)?.[1]);
    expect(v("--k-accent-shade-1")).toBeGreaterThan(v("--k-accent"));
  });
});
