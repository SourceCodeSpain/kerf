import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250, radius: 6 } };
const one = (source: string) => {
  const r = compile(config, [{ path: "page.html", source }]);
  return { css: r.css, found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message, d.suggestion]) };
};

describe("wrap", () => {
  test("on a layout it warns: it breaks every word inside, and a row already wraps", () => {
    const r = one([`<div s="row 8 wrap"><button s="button">Link for the phone</button></div>`, `<div s="stack 4 md:wrap">x</div>`].join("\n"));
    expect(r.found).toEqual([
      [1, "zoom", "warning", "wrap on a row breaks every word inside it anywhere, so on a phone a button's label or a table column can break letter by letter: a row already wraps its items", "row without wrap; wrap is for a code block of prose"],
      [2, "zoom", "warning", "wrap on a stack breaks every word inside it anywhere, so on a phone a button's label or a table column can break letter by letter", "stack without wrap; wrap is for a code block of prose"],
    ]);
  });

  test("on a code block, or a layout without it, nothing to say", () => {
    expect(one(`<pre s="wrap"><code>a long prompt</code></pre>\n<div s="row 8"><p s="wrap">x</p></div>`).found).toEqual([]);
  });

  test("buttons and table cells never break inside a word, even under an inherited wrap", () => {
    const r = one(`<p s="wrap"><a href="/" s="button">Go</a></p>\n<table><tr><th>A</th></tr><tr><td>1</td></tr></table>`);
    expect(r.css).toMatch(/\.k-button \{[^}]*overflow-wrap: break-word;/);
    expect(r.css).toMatch(/:where\(th, td\) \{[^}]*overflow-wrap: break-word;/);
    expect(r.css).toContain(":where(th, td) :where(button, .k-button");
  });
});
