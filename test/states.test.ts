import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string) => {
  const r = compile(config, [{ path: "page.html", source }]);
  return { ...r, html: r.files[0]?.html ?? "", found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message]) };
};

describe("disabled", () => {
  test("disabled buttons look disabled, whichever way they're disabled", () => {
    const r = one(`<button s="button primary" disabled>Save</button>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(`.k-button:is(:disabled, [aria-disabled="true"]),\n.k-button:is(:disabled, [aria-disabled="true"]):hover`);
    expect(r.css).toContain("cursor: not-allowed");
  });

  test("disabled on a link is an error", () => {
    expect(one(`<a href="/x" disabled>Go</a>`).found).toEqual([[1, "links", "error", "disabled does nothing on a link: it can still be clicked and followed"]]);
    expect(one(`<a aria-disabled="true">Go</a>`).found).toEqual([]);
  });
});

describe("shadow", () => {
  test("three levels, as variables that change with dark mode", () => {
    const r = one(`<div s="card shadow 2 hover:shadow 3">x</div>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-card k-shadow-2 k-hover-shadow-3"`);
    expect(r.css).toContain("box-shadow: var(--k-shadow-2)");
    expect(r.css.match(/--k-shadow-3:/g)?.length).toBeGreaterThanOrEqual(2);
  });

  test("other levels are errors", () => {
    expect(one(`<div s="shadow 4">x</div>`).ok).toBe(false);
  });
});

describe("motion", () => {
  test("hover changes ease in, unless reduced motion is asked for", () => {
    const r = one(`<a href="/" s="card hover:bg-surface-raised">x</a>`);
    expect(r.css).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(r.css).toContain("transition-duration: 0.15s");
    expect(r.css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
