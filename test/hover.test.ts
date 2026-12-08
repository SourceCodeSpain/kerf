import { describe, expect, test } from "vitest";
import { buildSystem, compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string, path = "page.html", cfg: KerfConfig = config) => {
  const r = compile(cfg, [{ path, source }]);
  return {
    ...r,
    html: r.files[0]?.html ?? "",
    found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message, d.suggestion]),
  };
};
const ONLY = "hover: changes colours, corners and shadows only (fg, bg, border, border-t, border-b, border-s, fill, stroke, round, shadow): size and position would make the page jump under the pointer";

describe("hover: words", () => {
  test("colours and round change on hover and on keyboard focus", () => {
    const r = one(`<a href="/post" s="card hover:bg-surface-raised hover:border-accent hover:round full">Post</a>\n<a href="/d" s="text-muted hover:text">Docs</a>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-card k-hover-bg-surface-raised k-hover-border-accent k-hover-round-full"`);
    expect(r.html).toContain(`class="k-fg-text-muted k-hover-fg-text"`);
    // Keyboard focus, on the element or on something inside it, gets the same look.
    expect(r.css).toContain(".k-hover-bg-surface-raised:focus-visible,\n.k-hover-bg-surface-raised:has(:focus-visible) {\n  background-color: var(--k-surface-raised);\n}");
    // The pointer only where it can really hover.
    expect(r.css).toMatch(/@media \(hover: hover\) \{\n(.|\n)*  \.k-hover-fg-text:hover \{\n    color: var\(--k-text\);\n  \}/);
    // A border changes colour only, so nothing moves.
    expect(r.css).toContain("  .k-hover-border-accent:hover {\n    border-color: var(--k-accent);\n  }");
    expect(r.css).toContain("  .k-hover-round-full:hover {\n    border-radius: 9999px;\n  }");
    // After the utilities and components they change.
    expect(r.css.indexOf(".k-hover-")).toBeGreaterThan(r.css.indexOf(".k-fg-text-muted {"));
    expect(r.css.indexOf(".k-hover-")).toBeGreaterThan(r.css.indexOf(".k-card {"));
  });

  test("hand-written k-hover- classes and classes in template code count too", () => {
    const r = one(`<div class="k-hover-bg-surface-raised">x</div>\n<p class="<?= $on ? 'k-hover-fg-text' : '' ?>">y</p>`, "a.php");
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-hover-bg-surface-raised:hover");
    expect(r.css).toContain(".k-hover-fg-text:hover");
  });

  test("size and position can't change on hover", () => {
    const r = one(`<p s="hover:pad 16 hover:button hover:lg hover:hide">x</p>\n<div class="k-hover-pad-16">y</div>`);
    expect(r.found).toEqual([
      [1, "syntax", "error", `hover:pad — ${ONLY}`, undefined],
      [1, "syntax", "error", `hover:button — ${ONLY}`, undefined],
      [1, "syntax", "error", `hover:lg — ${ONLY}`, undefined],
      [1, "syntax", "error", `hover:hide — ${ONLY}`, undefined],
      [2, "syntax", "error", `class "k-hover-pad-16": ${ONLY}`, undefined],
    ]);
  });

  test("mistakes say what to write", () => {
    const r = one(`<p s="md:hover:bg-surface-raised hover: hover:bg-acent">x</p>\n<p s="hover:bg-surface hover:bg-surface-raised">y</p>`);
    expect(r.found).toEqual([
      [1, "syntax", "error", "md:hover:bg-surface-raised — hover can't change by breakpoint (its colours are checked once per element)", "hover:bg-surface-raised"],
      [1, "syntax", "error", `"hover:" needs a colour after it, e.g. hover:bg-surface-raised`, undefined],
      [1, "syntax", "error", `hover:bg "acent" — not a colour role`, "accent"],
      [2, "syntax", "error", "hover:bg set twice (surface and surface-raised)", undefined],
    ]);
  });

  test("hover:border on an element without a border is a warning", () => {
    const r = one(`<p s="hover:border-accent">x</p>\n<p s="border-border hover:border-accent">y</p>\n<p s="border-t-border hover:border-t-accent">z</p>`);
    expect(r.found).toEqual([
      [1, "syntax", "warning", "hover:border-accent does nothing: it changes the colour of a border, and this element has none", "border-border hover:border-accent"],
    ]);
    expect(r.ok).toBe(true);
  });

  test("a breakpoint can't be called hover", () => {
    const { diagnostics } = buildSystem({ brand: { hue: 250 }, breakpoints: { hover: 600 } });
    expect(diagnostics.map((d) => d.message)).toContain(`breakpoints.hover — use lowercase letters and digits, not a utility name, "hover" or "current" (e.g. sm, md, tablet)`);
  });
});

describe("hover contrast", () => {
  test("the element's own hover colours are checked", () => {
    const r = one(`<p s="hover:bg-accent">x</p>\n<p s="bg-accent on-accent hover:text-muted">y</p>\n<p s="hover:bg-accent hover:on-accent">z</p>`);
    expect(r.found).toEqual([
      [1, "contrast", "error", "hover: fg:text on bg:accent — contrast 2.2:1, needs 4.5:1", "hover:on-accent"],
      [2, "contrast", "error", "hover: fg:text-muted on bg:accent — contrast 1.3:1, needs 4.5:1", "hover:on-accent"],
    ]);
  });

  test("text inside sits on the parent's hover background", () => {
    const fix = "a lighter hover background on the parent, e.g. hover:bg-surface-raised";
    const r = one(
      [
        `<table role="presentation"><tr s="hover:bg-accent hover:on-accent">`,
        `<td><a href="/x">Link</a></td>`,
        `<td s="text-muted">Muted</td>`,
        `<td s="bg-surface text-muted">Own background</td>`,
        `<td>Inherits on-accent</td>`,
        `</tr></table>`,
      ].join("\n"),
    );
    expect(r.found).toEqual([
      [2, "contrast", "error", "when its parent is hovered: fg:text-link on bg:accent — contrast 1.3:1, needs 4.5:1", fix],
      [3, "contrast", "error", "when its parent is hovered: fg:text-muted on bg:accent — contrast 1.3:1, needs 4.5:1", fix],
    ]);
  });

  test("a hover background readable by everything inside passes", () => {
    const r = one(`<tr s="hover:bg-surface-raised"><td><a href="/x">Link</a></td><td s="text-muted">Muted</td></tr>`);
    expect(r.found).toEqual([]);
  });
});
