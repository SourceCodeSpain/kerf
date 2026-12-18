import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string, path = "page.html") => {
  const r = compile(config, [{ path, source }]);
  // Image sizes are checked in media.test.ts.
  const named = r.diagnostics.filter((d) => d.rule !== "media");
  return { ...r, found: named.map((d) => [d.line, d.rule, d.severity, d.message]) };
};

describe("names", () => {
  test("named images, links and buttons pass", () => {
    const r = one(
      [
        `<img src="a.png" alt="A cat"><img src="b.png" alt=""><img src="c.png" role="presentation"><img src="d.png" aria-hidden="true">`,
        `<a href="/">Home</a><a href="/x"><img src="x.png" alt="Cart"></a><a href="/y" aria-label="Search"><svg></svg></a>`,
        `<a href="/z"><span class="k-visually-hidden">Close</span><svg aria-hidden="true"></svg></a>`,
        `<a href="/s"><svg><title>Settings</title></svg></a><a name="top"></a>`,
        `<button s="button">Send</button><button title="Menu" s="button"><svg></svg></button><input type="button" value="Go" s="button"><input type="submit" s="button">`,
      ].join("\n"),
    );
    expect(r.found).toEqual([]);
  });

  test("missing names are errors", () => {
    const r = one(
      [`<img src="a.png">`, `<a href="/cart"><svg></svg></a>`, `<a href="/x"><img src="x.png" alt=""></a>`, `<button s="button"><span aria-hidden="true">×</span></button>`, `<input type="image" src="go.png">`].join("\n"),
    );
    expect(r.found).toEqual([
      [1, "names", "error", "<img> has no alt"],
      [2, "names", "error", "link to /cart has no name (a screen reader would read out the address)"],
      [3, "names", "error", "link to /x has no name (a screen reader would read out the address)"],
      [4, "names", "error", "<button> has no name"],
      [5, "names", "error", `<input type="image"> has no alt`],
    ]);
    expect(r.ok).toBe(false);
  });

  test("template code and components may supply a name", () => {
    expect(one(`<a href="/"><?= $label ?></a><img src="a.png" <?= $attrs ?>>`, "a.php").found).toEqual([]);
    expect(one(`export default () => <><a href="/">{label}</a><button s="button"><Icon /></button><img src="a" alt={alt} /></>`, "a.jsx").found).toEqual([]);
    expect(one(`<template><a href="/"><slot /></a><button s="button">{{ t }}</button></template>`, "a.vue").found).toEqual([]);
  });
});

describe("lang", () => {
  test("a page's <html> needs lang", () => {
    expect(one(`<!doctype html>\n<html>\n<body><h1>Hi</h1></body></html>`).found).toEqual([[2, "lang", "error", "<html> has no lang: screen readers would guess the language"]]);
    expect(one(`<!doctype html><html lang="en"><body><h1>Hi</h1></body></html>`).found).toEqual([]);
    expect(one(`<p>A fragment</p>`).found).toEqual([]);
  });
});

describe("headings", () => {
  test("skipping a level is a warning", () => {
    const r = one(`<!doctype html><html lang="en"><body>\n<h2>A</h2>\n<h3>B</h3>\n<h5>C</h5>\n<h2>D</h2>\n</body></html>`);
    expect(r.found).toEqual([
      [2, "headings", "warning", "the page starts at <h2>, not <h1>"],
      [4, "headings", "warning", "<h5> after <h3> skips a level"],
    ]);
    expect(r.ok).toBe(true);
  });

  test("a fragment can start at any level", () => {
    expect(one(`<h3>Card</h3><h4>Detail</h4>`).found).toEqual([]);
    expect(one(`<h3>Card</h3><h5>Detail</h5>`).found).toEqual([[1, "headings", "warning", "<h5> after <h3> skips a level"]]);
  });

  test("headingoffset raises the level of the headings inside it", () => {
    const said = [2, "headings", "warning", "headingoffset only changes heading levels in Firefox so far: Chrome and Safari read each heading at its own tag's level"];
    // The HTML standard's own example: h1, then h1 at 2, then h1 at 3, and a reset back to 1.
    const fine = one(
      `<!doctype html><html lang="en"><body><main>\n<h1>One</h1><article headingoffset="1">\n<h1>Two</h1><section headingoffset="1"><h1>Three</h1>` +
        `<aside headingreset><h1>One again</h1></aside></section></article></main></body></html>`,
    );
    expect(fine.found).toEqual([[2, "headings", "warning", "headingoffset only changes heading levels in Firefox so far: Chrome and Safari read each heading at its own tag's level"]]);
    // An <h1> two levels down skips one.
    const skip = one(`<!doctype html><html lang="en"><body><main>\n<h1>One</h1><section headingoffset="2">\n<h1>Three</h1></section></main></body></html>`);
    expect(skip.found).toEqual([said, [3, "headings", "warning", "<h1> (level 3 with headingoffset) after level 1 skips a level"]]);
    expect(skip.diagnostics[1]!.suggestion).toMatch(/^a smaller headingoffset/);
    // Said once a file, and an offset from template code leaves the levels unknown.
    const code = one(`<h2>A</h2><div headingoffset="{{ depth }}"><h1>B</h1></div><h5>C</h5>`, "page.njk");
    expect(code.found.filter((f) => String(f[3]).includes("skips"))).toEqual([]);
  });

  test("a <select> start tag inside a <select> still closes it", () => {
    // The second <select> closes the first and is dropped, in browsers and in
    // parse5 (the HTML standard's edit of 2026-12-03 is editorial), so the
    // </select> after it closes nothing.
    const r = compile(config, [{ path: "page.html", source: `<!doctype html><html lang="en"><body><label>A <select><option>1<select></select></label></body></html>` }]);
    expect(r.diagnostics.filter((d) => d.rule === "html").map((d) => d.message)).toContain(
      "</select> doesn't close anything open here: the browser ignores it, so the elements around it may not end where you meant",
    );
  });

  test("an empty heading is a warning", () => {
    const empty = (tag: string) => [1, "headings", "warning", `<${tag}> is empty: a screen reader announces a heading with nothing in it`];
    expect(one(`<h2></h2>`).found).toEqual([empty("h2")]);
    expect(one(`<h3>  </h3>`).found).toEqual([empty("h3")]);
    expect(one(`<h2><img src="a.png" alt="" width="1" height="1"></h2>`).found).toEqual([empty("h2")]);
    expect(one(`<h2><svg viewBox="0 0 1 1"></svg></h2>`).found).toEqual([empty("h2")]);
  });

  test("a heading filled by template code, an image's alt or a label isn't empty", () => {
    expect(one(`<h2><?= $title ?></h2>\n<h2><?php the_title(); ?></h2>`, "a.php").found).toEqual([]);
    expect(one(`<h2>{{ $t }}</h2>`, "a.blade.php").found).toEqual([]);
    expect(one(`export const A = () => <><h2>{t}</h2><h2><Title /></h2></>;`, "A.tsx").found).toEqual([]);
    expect(one(`<h2><img src="a.png" alt="Kerf" width="1" height="1"></h2>`).found).toEqual([]);
    expect(one(`<h2 aria-label="Results"></h2><h2 hidden></h2><h2><span s="visually-hidden">Menu</span></h2>`).found).toEqual([]);
  });
});
