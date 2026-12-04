import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string) => {
  const r = compile(config, [{ path: "page.html", source }]);
  return { ...r, html: r.files[0]?.html ?? "", found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message]) };
};

describe("prose", () => {
  test("styles what's inside on the system, at zero specificity", () => {
    const r = one(`<article s="prose measure"><h2>Title</h2><p>Text</p></article>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-prose k-measure"`);
    expect(r.css).toContain(":where(.k-prose) > * + * {\n  margin-block-start: 1rem;\n}");
    expect(r.css).toContain(":where(.k-prose) :where(h2) {");
    expect(r.css).toContain(":where(.k-prose) :where(blockquote) {");
  });

  test("brings code and table styles, since its content isn't known at build time", () => {
    const r = one(`<div s="prose"></div>`);
    expect(r.css).toContain(":where(table)");
    expect(r.css).toContain(":where(pre)");
    expect(one(`<div s="stack 16"></div>`).css).not.toContain(":where(table)");
  });

  test("headings follow the text scale", () => {
    const r = one(`<div s="prose"></div>`);
    const h1 = /:where\(\.k-prose\) :where\(h1\) \{\n  font-size: ([^;]+);/.exec(r.css)?.[1];
    const h3 = /:where\(\.k-prose\) :where\(h3\) \{\n  font-size: ([^;]+);/.exec(r.css)?.[1];
    expect(h1).toBeTruthy();
    expect(h1).not.toBe(h3);
  });

  test("can't change by breakpoint", () => {
    const r = one(`<div s="md:prose"></div>`);
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0]?.message).toContain("prose can't change by breakpoint");
  });

  test("its muted text and links are checked on the background it sits on", () => {
    const r = one(`<div s="bg-accent on-accent"><div s="prose"></div></div>`);
    expect(r.found.map((f) => f[3])).toEqual([expect.stringMatching(/^prose: its quotes and captions — /), expect.stringMatching(/^prose: its links — /)]);
    expect(one(`<div s="bg-surface-raised"><div s="prose"></div></div>`).found).toEqual([]);
  });
});
