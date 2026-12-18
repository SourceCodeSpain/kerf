import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { applyTheme, buildSystem, compile, defineConfig, defineTheme, type KerfTheme } from "../src/index.js";
import { loadConfig } from "../src/node/project.js";

const theme = defineTheme({
  kerf: "1",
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
    const messages = check({ ...theme, kerf: "2", meta: { id: "Warm Local", version: "1", license: "gpl" } }).map((d) => d.message);
    expect(messages.join("\n")).toMatch(/made for theme format "2"; this Kerf reads format "1"/);
    for (const m of ["meta.id", "meta.name", "meta.version", "meta.author.name", "meta.license"]) {
      expect(messages.some((x) => x.includes(m))).toBe(true);
    }
    expect(check({ ...theme, kerf: undefined })[0]?.suggestion).toBe(`kerf: "1"`);
    expect(check({ ...theme, shadows: {} })[0]?.message).toContain("unknown key shadows");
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
    await writeFile(join(dir, "kerf.config.mjs"), `export default { theme: "warm-local" };`);
    await expect(loadConfig(dir)).rejects.toThrow(/theme must be a theme made with defineTheme/);
  });
});
