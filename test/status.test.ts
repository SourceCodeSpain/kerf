import { describe, expect, test } from "vitest";
import { buildSystem, checkConfig, compile, STATUSES, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string, stylesheets: Array<{ path: string; source: string }> = [], c = config) => {
  const r = compile(c, [{ path: "page.html", source }], "kerf.config.js", stylesheets);
  return { ...r, found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message]) };
};
/** How many times a custom property is declared: light, dark (system) and dark (data-theme), leaving out the more-contrast colours. */
const declared = (css: string, name: string) =>
  css.replace(/^@media \(prefers-contrast: more\) \{[\s\S]*?^\}$/m, "").match(new RegExp(`^ *--k-${name}: `, "gm"))?.length ?? 0;

describe("status colours", () => {
  test("every status has a text and a surface role that pass AA in light and dark, for any brand hue", () => {
    for (let hue = 0; hue < 360; hue += 15) {
      for (const chroma of [0.05, 0.16, 0.3]) {
        const r = checkConfig({ brand: { hue, chroma } });
        expect(r.diagnostics, `hue ${hue}, chroma ${chroma}`).toEqual([]);
        for (const s of STATUSES) {
          expect(r.theme!.roles[`text-${s}`]).toBeDefined();
          expect(r.theme!.roles[`surface-${s}`]).toBeDefined();
        }
      }
    }
  });

  test("alert and badge variants pass in both modes", () => {
    const html = STATUSES.map((s) => `<div s="alert ${s}"><p>Saved <span s="badge ${s}">${s}</span></p></div>`).join("");
    const r = one(html);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-alert--success {");
    expect(r.css).toContain("background-color: var(--k-surface-success)");
    expect(r.css).toContain(".k-badge--warning {");
    expect(r.css).toContain("color: var(--k-text-warning)");
  });

  test("status roles are only in the stylesheet when something uses them", () => {
    const plain = one(`<p>Hello</p>`).css;
    for (const s of ["surface-danger", "text-success", "surface-success", "text-warning", "surface-warning", "text-info", "surface-info"]) {
      expect(declared(plain, s), s).toBe(0);
    }
    // Invalid fields use text-danger, so it is always there.
    expect(declared(plain, "text-danger")).toBe(3);

    const alert = one(`<div s="alert info">Heads up</div>`).css;
    expect(declared(alert, "surface-info")).toBe(3);
    expect(declared(alert, "surface-success")).toBe(0);

    const word = one(`<p s="text-success">Paid</p>`).css;
    expect(declared(word, "text-success")).toBe(3);
  });

  test("a role your own stylesheet reads stays in", () => {
    const r = one(`<p>Hi</p>`, [{ path: "site.css", source: ".toast { background: var(--k-surface-warning); }" }]);
    expect(declared(r.css, "surface-warning")).toBe(3);
    expect(declared(r.css, "surface-info")).toBe(0);
  });

  test("text that fails on a status surface is caught, with a role that passes", () => {
    const r = one(`<div s="alert danger"><p s="text-muted">x</p></div>`, [], {
      brand: { hue: 250 },
      color: { "text-muted": "neutral.500" },
    });
    expect(r.found.some((f) => f[1] === "contrast")).toBe(true);
  });
});

describe("built-in components follow the project's scales", () => {
  test("a space scale without the defaults' values snaps them (ties go up)", () => {
    const r = buildSystem({ brand: { hue: 250 }, space: [0, 8, 16, 32] });
    expect(r.diagnostics).toEqual([]);
    expect(r.system!.components.button!.base!["pad-y"]).toBe(16);
    expect(r.system!.components.card!.base!.pad).toBe(32);
    expect(r.system!.components.badge!.base!["pad-y"]).toBe(8);
  });

  test("a text scale without sm gives the badge the step below base, or base", () => {
    expect(buildSystem({ brand: { hue: 250 }, text: { steps: ["xs", "base", "lg"] } }).system!.components.badge!.base!.text).toBe("xs");
    const r = buildSystem({ brand: { hue: 250 }, text: { steps: ["base", "lg", "xl"] } });
    expect(r.diagnostics).toEqual([]);
    expect(r.system!.components.badge!.base!.text).toBe("base");
  });

  test("your own components are still checked as written", () => {
    const r = buildSystem({ brand: { hue: 250 }, space: [0, 8, 16], components: { chip: { base: { pad: 12 } } } });
    expect(r.diagnostics.map((d) => d.message)).toEqual(["components.chip.base: pad 12 — not in space scale"]);
  });
});
