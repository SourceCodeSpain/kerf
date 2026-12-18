import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";
import { agentScript } from "../src/studio/agent.js";

const config: KerfConfig = { brand: { hue: 250 } };
const page = (body: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body><main><h1>T</h1>${body}</main></body></html>`;
const run = (source: string, cfg: KerfConfig = config, stylesheets: Array<{ path: string; source: string }> = []) => {
  const r = compile(cfg, [{ path: "page.html", source }], "kerf.config.js", stylesheets);
  return { ...r, found: r.diagnostics.map((d) => [d.file, d.line, d.rule, d.severity, d.message]) };
};
/** A block of the stylesheet, from its opening line to the matching close at the same indent. */
const block = (css: string, head: string) => {
  const i = css.indexOf(head);
  return i < 0 ? "" : css.slice(i, css.indexOf("\n}", i) + 2);
};

describe("forced colours (Windows contrast themes)", () => {
  test("a recipe drawn by its background alone gets a border there, and only there", () => {
    const cfg: KerfConfig = { ...config, components: { cta: { interactive: true, base: { bg: "accent", fg: "on-accent", "pad-x": 16, "pad-y": 12 } } } };
    const css = run(page(`<a href="/" s="cta">Go</a><button s="button">B</button>`), cfg).css;
    expect(css).toContain("@media (forced-colors: active) {\n  .k-cta {\n    border: 1px solid ButtonText;\n  }\n}");
    // The built-in button has a border of its own.
    expect(css).not.toMatch(/forced-colors: active\) \{\n {2}\.k-button \{/);
  });

  test("only the selected tab keeps its line, and an invalid field's border thickens", () => {
    const css = run(page(`<div s="tabs"><div aria-label="Plans"><button>A</button><button>B</button></div><p>a</p><p>b</p></div><script src="/kerf.js"></script><label>Name <input aria-invalid="true"></label>`)).css;
    expect(css).toContain('border-bottom-style: none;\n    padding-bottom: calc(var(--k-space-8) + 3px);');
    expect(css).toContain('[aria-selected="true"] {\n    border-bottom-style: solid;\n    border-bottom-color: CanvasText;');
    expect(css).toContain('@media (forced-colors: active) {\n  :where(input, select, textarea)[aria-invalid="true"] {\n    border-width: 3px;');
  });
});

describe("more contrast (prefers-contrast: more)", () => {
  test("text roles reach 7:1 and the border 3:1, in light and dark; roles that pass stay out", () => {
    const css = run(page(`<p s="fg-text-muted">m</p><a href="/">l</a>`)).css;
    const more = block(css, "@media (prefers-contrast: more) {");
    expect(more).toContain(":root {\n    --k-border: ");
    expect(more).toContain("--k-text-muted: ");
    expect(more).toContain('@media (prefers-color-scheme: dark) {\n    :root:not([data-theme="light"]) {');
    expect(more).toContain(':root[data-theme="dark"] {');
    // text (neutral.950 on neutral.50) is already past 7:1.
    expect(more).not.toMatch(/--k-text: /);
  });

  test("a role your config already makes strong enough isn't repeated", () => {
    const css = run(page(`<p>x</p>`), { ...config, color: { "text-muted": "neutral.950", "text-link": "neutral.950", "text-danger": "neutral.950", border: "neutral.600" } }).css;
    const more = block(css, "@media (prefers-contrast: more) {");
    expect(more).not.toContain("--k-text-muted");
    expect(more).not.toContain("--k-border:");
  });
});

describe("reflow at 320px (WCAG 1.4.10)", () => {
  test("fixed columns wider than 320px at every width are a warning; from a breakpoint they're fine", () => {
    const r = run(page(`\n<div s="cols 480:1">a</div>\n<div s="md:cols 480:1">b</div>\n<div s="cols 320:320:1">c</div>\n<div s="cols 320:1">d</div>`));
    const zoom = r.diagnostics.filter((d) => d.rule === "zoom");
    expect(zoom.map((d) => [d.line, d.severity, d.message, d.suggestion])).toEqual([
      [2, "warning", "cols 480:1 has 480px of fixed columns at every width: zoomed in to 400% (a 320px wide screen), people scroll sideways to read", "sm:cols 480:1, one column below it"],
      [4, "warning", "cols 320:320:1 has 640px of fixed columns at every width: zoomed in to 400% (a 320px wide screen), people scroll sideways to read", "md:cols 320:320:1, one column below it"],
    ]);
  });

  test("your own CSS: a min-width, or a width with no max-width, over 320px outside a wide media query", () => {
    const css = [
      ".a { min-width: 400px }",
      ".b { width: 500px; max-width: 100% }",
      ".c { width: 30rem }",
      "@media (min-width: 48em) { .d { min-width: 600px } }",
      ".e { width: 300px }",
      ".f { min-width: 400px } /* kerf-ignore */",
    ].join("\n");
    const r = run(page("<p>x</p>"), config, [{ path: "site.css", source: css }]);
    expect(r.diagnostics.filter((d) => d.rule === "zoom").map((d) => [d.line, d.message, d.suggestion])).toEqual([
      [1, "min-width: 400px is wider than a 320px screen: zoomed in to 400%, people scroll sideways to read", "min-width: min(400px, 100%)"],
      [3, "width: 30rem is wider than a 320px screen: zoomed in to 400%, people scroll sideways to read", "max-width: 100% beside it"],
    ]);
  });
});

describe("drift can be paused (WCAG 2.2.2)", () => {
  const strip = `<div s="scroll" tabindex="0" role="region" aria-label="Work"><div s="row 16 drift"><span>A</span><span aria-hidden="true">A</span></div></div>`;

  test("a strip with no pause on the page is a warning", () => {
    const r = run(page(strip));
    expect(r.found).toEqual([["page.html", 1, "timing", "warning", "this strip drifts with no way to stop it but pointing at it: moving text distracts, and some people can't read beside it"]]);
  });

  test("a drift-pause checkbox stops every strip, and lets their boxes scroll", () => {
    const r = run(page(`${strip}<label><input type="checkbox" s="drift-pause"> Pause</label>`));
    expect(r.found).toEqual([]);
    expect(r.css).toContain(":root:has(.k-drift-pause:checked) .k-drift {\n    animation-play-state: paused;");
    expect(r.css).toContain(":root:has(.k-drift-pause:checked) .k-scroll:has(> .k-drift) {\n    overflow-x: auto;");
  });

  test("drift-pause on anything but a checkbox is a warning", () => {
    const r = run(page(`${strip}<span s="drift-pause">Pause</span>`));
    expect(r.found).toEqual([["page.html", 1, "syntax", "warning", "drift-pause on <span>: only a checkbox's checked state stops the strips"]]);
  });
});

describe("Studio: text spacing (WCAG 1.4.12)", () => {
  test("the page's script tries the WCAG spacing and reports boxes that cut text off", () => {
    const script = agentScript(4321);
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain("line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important");
    expect(script).toContain('id: "kerf-text-spacing"');
    expect(script).toContain("...textSpacing()");
  });
});

describe("across files", () => {
  test("a drift-pause in another file of the build (a layout) counts", () => {
    const strip = `<div s="row 16 drift"><span>A</span><span aria-hidden="true">A</span></div>`;
    const r = compile(config, [
      { path: "strip.html", source: strip },
      { path: "layout.html", source: `<label><input type="checkbox" s="drift-pause"> Pause</label>` },
    ]);
    expect(r.diagnostics.filter((d) => d.rule === "timing")).toEqual([]);
    expect(compile(config, [{ path: "strip.html", source: strip }]).diagnostics.filter((d) => d.rule === "timing")).toHaveLength(1);
  });

  test("Studio leaves heading order to Kerf on a page with headingoffset", () => {
    expect(agentScript(1)).toContain('document.querySelector("[headingoffset], [headingreset]") ? list.filter((r) => r.id !== "heading-order") : list');
  });
});

describe("CSS in the page", () => {
  const src = [
    `<!doctype html><html lang="en"><head><title>T</title>`,
    `<style>`,
    `  .a { color: #ff0000; }`,
    `  .b {`,
    `    min-width: 600px;`,
    `  }`,
    `  button:focus { outline: none }`,
    `</style></head><body><main><h1>T</h1>`,
    `<p style="color: red; width: 700px">x</p>`,
    `<p style="padding: var(--k-space-16)">fine</p>`,
    `</main></body></html>`,
  ].join("\n");

  test("<style> and style=\"\" get the .css checks, on their own lines; what would be an error waits for 0.17", () => {
    const r = compile(config, [{ path: "page.html", source: src }]);
    expect(r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.becomesError, d.message.split(" — ")[0]!.split(":")[0]])).toEqual([
      [7, "focus", "warning", "0.17", "outline"],
      [5, "zoom", "warning", undefined, "min-width"],
      [3, "css", "warning", undefined, "color"],
      [9, "zoom", "warning", undefined, "width"],
      [9, "css", "warning", undefined, "color"],
    ]);
    expect(r.ok).toBe(true);
  });

  test("rules.css: error makes them errors, as for .css files (after 0.17)", () => {
    const r = compile({ ...config, rules: { css: "error" } }, [{ path: "page.html", source: `<p style="color: red">x</p>` }]);
    expect(r.diagnostics.map((d) => [d.severity, d.becomesError])).toEqual([["warning", "0.17"]]);
  });

  test("a status role read in the page stays in the stylesheet", () => {
    const r = compile(config, [{ path: "page.html", source: `<p style="background: var(--k-surface-warning)">x</p>` }]);
    expect(r.css).toContain("--k-surface-warning: ");
  });

  test("bindings and JSX objects are code, not CSS", () => {
    expect(compile(config, [{ path: "a.vue", source: `<template><p :style="{ color: c }" style="padding: var(--k-space-16)">x</p></template>` }]).diagnostics).toEqual([]);
    expect(compile(config, [{ path: "a.jsx", source: `export const A = () => <p style={{ color: "red" }}>x</p>;` }]).diagnostics).toEqual([]);
  });
});
