import { describe, expect, test } from "vitest";
import { compile, formatDiagnostics, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string) => {
  const r = compile(config, [{ path: "page.html", source }]);
  return { ...r, html: r.files[0]?.html ?? "", found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message]) };
};
const IN_TEXT = "no-underline on a link in a sentence: colour alone doesn't mark it as a link (WCAG 1.4.1)";

describe("no-underline", () => {
  test("links that stand on their own lose the underline", () => {
    const r = one(`<a href="/post" s="card no-underline hover:bg-surface-raised">Post</a>\n<div><a href="/x" s="stack 4 no-underline">Card</a></div>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-card k-no-underline k-hover-bg-surface-raised"`);
    expect(r.css).toContain(".k-no-underline {\n  text-decoration: none;\n}");
  });

  test("a link in a sentence keeps it", () => {
    const r = one(`<p>Read <a href="/a" s="no-underline">this</a>.</p>\n<p s="lg">And <span s="bold"><a href="/b" class="k-no-underline">that</a></span>.</p>`);
    expect(r.found).toEqual([
      [1, "links", "error", IN_TEXT],
      [2, "links", "error", IN_TEXT],
    ]);
    expect(r.ok).toBe(false);
    expect(formatDiagnostics(r.diagnostics).split("\n")[0]).toBe(
      `✗ page.html:1  ${IN_TEXT} → try removing no-underline; it's for links that stand on their own, like cards`,
    );
  });

  test("the word works on any element; only links in text are checked", () => {
    expect(one(`<p s="no-underline">x</p><p><span s="no-underline">y</span></p>`).found).toEqual([]);
  });
});
