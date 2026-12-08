import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const check = (css: string, cfg: KerfConfig = config) => {
  const r = compile(cfg, [], "kerf.config.js", [{ path: "src/site.css", source: css }]);
  return { ...r, found: r.diagnostics.map((d) => [d.line, d.severity, d.message, d.suggestion]) };
};

describe("scale variables", () => {
  test("every space value and text step is a variable for your own CSS", () => {
    const { css } = compile(config, [{ path: "a.html", source: "<p>x</p>" }]);
    expect(css).toContain("--k-space-0: 0;");
    expect(css).toContain("--k-space-16: 1rem;");
    expect(css).toContain("--k-space-64: 4rem;");
    expect(css).toContain("--k-text-base: 1rem;");
    expect(css).toContain("--k-text-lg: 1.25rem;");
  });

  test("fluid steps keep their clamp()", () => {
    const { css } = compile({ brand: { hue: 250 }, text: { mobileRatio: 1.2 } }, [{ path: "a.html", source: "<p>x</p>" }]);
    expect(css).toMatch(/--k-text-3xl: clamp\(/);
  });
});

describe("your own CSS", () => {
  test("values on the system pass", () => {
    const r = check(`
.hero {
  padding: 16px 24px;
  margin: 0 auto -8px;
  gap: var(--k-space-12);
  font-size: 20px;
  color: var(--k-text-muted);
  background: var(--k-surface-raised) url(a.png) no-repeat;
  border: 1px solid currentColor;
  margin-inline: calc(50% - 13px);
  padding-block: 1rem 10%;
}
@media (min-width: 40em) { .hero { padding: 2rem; } }
a:hover { color: inherit; }
.x { --brand-ish: #ff0000; box-shadow: 0 1px 2px rgb(0 0 0 / 0.2); }
`);
    expect(r.found).toEqual([]);
  });

  test("off-scale spacing, font sizes and raw colours are warnings with the variable to use", () => {
    const r = check(`.card {
  padding: 13px;
  margin: 0 20px 0 2.5rem;
  font-size: 15px;
  color: #6b6b6b;
  border-bottom: 1px solid rgb(220, 220, 220);
  background-color: white;
  padding-inline: var(--k-space-48) 20px;
}`);
    expect(r.found).toEqual([
      [2, "warning", "padding: 13px — 13px not in space scale", "var(--k-space-12) or var(--k-space-16)"],
      [3, "warning", "margin: 0 20px 0 2.5rem — 20px, 40px not in space scale", "var(--k-space-16) or var(--k-space-24)"],
      [4, "warning", "font-size: 15px — not a text step", "var(--k-text-base)"],
      [5, "warning", "color: #6b6b6b — #6b6b6b is not a colour role (it won't follow dark mode or the contrast checks)", "var(--k-text-muted)"],
      [6, "warning", "border-bottom: 1px solid rgb(220, 220, 220) — rgb(220, 220, 220) is not a colour role (it won't follow dark mode or the contrast checks)", "var(--k-border)"],
      [7, "warning", "background-color: white — white is not a colour role (it won't follow dark mode or the contrast checks)", "var(--k-surface)"],
      [8, "warning", "padding-inline: var(--k-space-48) 20px — 20px not in space scale", "var(--k-space-16) or var(--k-space-24)"],
    ]);
    expect(r.ok).toBe(true);
  });

  test("kerf-ignore skips its line, or the next one when it stands alone", () => {
    const r = check(`.a {
  padding: 13px; /* kerf-ignore */
  /* kerf-ignore: matches the logo */
  color: #ff5500;
  margin: 13px;
}`);
    expect(r.found.map((f) => f[0])).toEqual([5]);
  });

  test("rules.css: error makes them errors", () => {
    const r = check(`.a { padding: 13px }`, { brand: { hue: 250 }, rules: { css: "error" } });
    expect(r.found).toEqual([[1, "error", "padding: 13px — 13px not in space scale", "var(--k-space-12) or var(--k-space-16)"]]);
    expect(r.ok).toBe(false);
  });
});

test("the size in a font shorthand is checked like font-size", async () => {
  const { compile } = await import("../src/index.js");
  const r = compile({ brand: { hue: 250 } }, [], "kerf.config.js", [
    { path: "src/site.css", source: "a { font: 600 1.1rem/1.3 serif; }\nb { font: 700 var(--k-text-lg)/2.2rem serif; }\nc { font: italic 1rem serif; }\nd { font: 500 1.1em/1 serif; }" },
  ]);
  const css = r.diagnostics.filter((d) => d.rule === "css");
  expect(css.map((d) => d.line)).toEqual([1]);
  expect(css[0]!.message).toContain("1.1rem is not a text step");
});
