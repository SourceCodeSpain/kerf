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
});
