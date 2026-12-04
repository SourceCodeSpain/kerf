import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { run } from "../src/cli/run.js";
import { expandIncludes, isPartial, pointsAt } from "../src/index.js";

/** Expand `page` with the given files, all paths relative to the input folder. */
function expand(page: string, files: Record<string, string>, path = "index.html") {
  return expandIncludes(path, `src/${path}`, page, {
    read: (p) => (p in files ? { source: files[p]!, file: `src/${p}` } : undefined),
  });
}

describe("expanding includes", () => {
  test("an include takes the element's place", () => {
    const e = expand(`<main>x</main>\n<kerf-include src="_p/footer.html"></kerf-include>\n`, {
      "_p/footer.html": `<footer>f</footer>`,
    });
    expect(e.diagnostics).toEqual([]);
    expect(e.text).toBe(`<main>x</main>\n<footer>f</footer>\n`);
    expect(e.uses).toEqual(["_p/footer.html"]);
  });

  test("self-closed, nested, and with a leading slash or ./", () => {
    const e = expand(`<kerf-include src="/_p/a.html" /><kerf-include src="./_p/b.html"/>`, {
      "_p/a.html": `A<kerf-include src="_p/b.html"></kerf-include>`,
      "_p/b.html": `B`,
    });
    expect(e.diagnostics).toEqual([]);
    expect(e.text).toBe(`ABB`);
  });

  test("a layout wraps the page: named slots, the default slot, fallbacks", () => {
    const layout =
      `<!doctype html>\n<html>\n<head>\n<slot name="head"><title>Default</title></slot>\n<slot name="extra">none</slot>\n</head>\n` +
      `<body>\n<main><slot></slot></main>\n</body>\n</html>\n`;
    const page =
      `<kerf-layout src="_layouts/base.html">\n` +
      `  <title slot="head">Markup</title>\n` +
      `  <meta name="description" content="d" slot="head">\n` +
      `  <h1>Markup</h1>\n` +
      `</kerf-layout>\n`;
    const e = expand(page, { "_layouts/base.html": layout });
    expect(e.diagnostics).toEqual([]);
    expect(e.text).toContain(`<head>\n<title>Markup</title><meta name="description" content="d">\nnone\n</head>`);
    expect(e.text).toContain(`<main>\n  \n  \n  <h1>Markup</h1>\n</main>`);
    expect(e.text).not.toContain("kerf-layout");
    expect(e.text).not.toContain("slot");
  });

  test("a layout can pass its slots on to an include", () => {
    const e = expand(`<kerf-layout src="_l.html"><b slot="nav">N</b>body</kerf-layout>`, {
      "_l.html": `<kerf-include src="_shell.html"><slot name="nav" slot="side"></slot><slot></slot></kerf-include>`,
      "_shell.html": `[<slot name="side"></slot>|<slot></slot>]`,
    });
    expect(e.diagnostics).toEqual([]);
    expect(e.text).toBe(`[<b>N</b>|body]`);
  });

  test("slots inside <template> belong to web components and are left alone", () => {
    const e = expand(`<kerf-include src="_t.html"></kerf-include>`, {
      "_t.html": `<template><slot name="x"></slot></template>`,
    });
    expect(e.text).toBe(`<template><slot name="x"></slot></template>`);
  });

  test("problems are reported where they are written", () => {
    const e = expand(
      [
        `<kerf-include></kerf-include>`,
        `<kerf-include src="nope.html"></kerf-include>`,
        `<kerf-include src="../up.html"></kerf-include>`,
        `<kerf-include src="_loop.html"></kerf-include>`,
        `<kerf-layout src="_l.html"><p slot="side">x</p>content</kerf-layout>`,
        `<kerf-include src="_p.html">`,
      ].join("\n"),
      { "_loop.html": `<kerf-include src="_loop.html"></kerf-include>`, "_l.html": `<header></header>`, "_p.html": `` },
    );
    expect(e.diagnostics.map((d) => `${d.file}:${d.line} ${d.message}`)).toEqual([
      `src/index.html:1 <kerf-include> needs src="…", a path in the input folder`,
      `src/index.html:2 nope.html — file not found in the input folder`,
      `src/index.html:3 ../up.html — outside the input folder`,
      `src/_loop.html:1 _loop.html includes itself (index.html → _loop.html → _loop.html)`,
      `src/index.html:5 slot "side" — _l.html has no <slot name="side">`,
      `src/index.html:5 _l.html has no <slot> for this content`,
      `src/index.html:6 <kerf-include> needs a closing </kerf-include>, or "/>"`,
    ]);
  });

  test("locate maps every offset back to its own file and line", () => {
    const e = expand(`<kerf-layout src="_l.html">\n\n<p>page line 3</p>\n</kerf-layout>`, {
      "_l.html": `<header>layout line 1</header>\n<main><slot></slot></main>\n<footer>layout line 3</footer>`,
    });
    const at = (needle: string) => e.locate(e.text.indexOf(needle));
    expect(at("<header>")).toEqual({ file: "src/_l.html", line: 1 });
    expect(at("<p>")).toEqual({ file: "src/index.html", line: 3 });
    expect(at("<footer>")).toEqual({ file: "src/_l.html", line: 3 });
  });
});

describe("the current page", () => {
  test("links in included files that point at the page get aria-current", () => {
    const nav = `<nav><a href="/docs/">Docs</a> <a href="/docs/markup/">Markup</a> <a href="../layout/">Layout</a></nav>`;
    const e = expand(`<kerf-include src="_nav.html"></kerf-include><a href="/docs/markup/">own link</a>`, { "_nav.html": nav }, "docs/markup/index.html");
    expect(e.text).toContain(`<a href="/docs/">Docs</a>`);
    expect(e.text).toContain(`<a aria-current="page" href="/docs/markup/">Markup</a>`);
    // The page's own links are left as written.
    expect(e.text).toContain(`<a href="/docs/markup/">own link</a>`);
  });

  test("pointsAt: index.html, relative links, queries and fragments", () => {
    expect(pointsAt("/docs/", "docs/index.html")).toBe(true);
    expect(pointsAt("/docs/index.html", "docs/index.html")).toBe(true);
    expect(pointsAt("./", "docs/index.html")).toBe(true);
    expect(pointsAt("about.html", "about.html")).toBe(true);
    expect(pointsAt("/docs/#top", "docs/index.html")).toBe(false);
    expect(pointsAt("/docs/?q=1", "docs/index.html")).toBe(false);
    expect(pointsAt("https://example.com/docs/", "docs/index.html")).toBe(false);
    expect(pointsAt("/", "docs/index.html")).toBe(false);
  });

  test("an aria-current already written is kept", () => {
    const e = expand(`<kerf-include src="_n.html"></kerf-include>`, { "_n.html": `<a href="/" aria-current="true">Home</a>` });
    expect(e.text).toBe(`<a href="/" aria-current="true">Home</a>`);
  });

  test("isPartial: HTML in folders starting with _", () => {
    expect(isPartial("_layouts/base.html")).toBe(true);
    expect(isPartial("docs/_parts/nav.html")).toBe(true);
    expect(isPartial("_index.html")).toBe(false);
    expect(isPartial("docs/index.html")).toBe(false);
  });
});

describe("kerf build with layouts", () => {
  let cwd: string;
  const out: string[] = [];
  const err: string[] = [];
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "kerf-layouts-"));
    out.length = 0;
    err.length = 0;
  });
  afterEach(() => rm(cwd, { recursive: true, force: true }));
  const kerf = (...argv: string[]) => run(argv, { cwd, out: (t) => out.push(t), err: (t) => err.push(t) });
  async function files(f: Record<string, string>) {
    await writeFile(join(cwd, "kerf.config.js"), `export default { brand: { hue: 250 } };\n`);
    for (const [path, content] of Object.entries(f)) {
      await mkdir(join(cwd, path, ".."), { recursive: true });
      await writeFile(join(cwd, path), content);
    }
  }

  test("pages are built with their layout; layouts are not written", async () => {
    await files({
      "src/_layouts/base.html": `<!doctype html>\n<html lang="en">\n<head><slot name="head"></slot></head>\n<body s="pad 16">\n<nav><a href="/">Home</a></nav>\n<slot></slot>\n</body>\n</html>\n`,
      "src/index.html": `<kerf-layout src="_layouts/base.html">\n<title slot="head">Home</title>\n<h1 s="2xl bold">Hi</h1>\n</kerf-layout>\n`,
      "src/_layouts/notes.txt": `copied`,
    });
    expect(await kerf("build")).toBe(0);
    const html = await readFile(join(cwd, "dist/index.html"), "utf8");
    expect(html).toContain(`<head><title>Home</title></head>`);
    expect(html).toContain(`<body class="k-pad-16">`);
    expect(html).toContain(`<a aria-current="page" href="/">Home</a>`);
    expect(html).toContain(`<h1 class="k-text-2xl k-weight-bold">Hi</h1>`);
    expect(existsSync(join(cwd, "dist/_layouts/base.html"))).toBe(false);
    expect(existsSync(join(cwd, "dist/_layouts/notes.txt"))).toBe(true);
    expect(out.join("\n")).toContain("1 HTML file");
  });

  test("errors in a layout are reported once, at the layout's own line", async () => {
    await files({
      "src/_layouts/base.html": `<main>\n<div s="pad 13"><slot></slot></div>\n</main>\n`,
      "src/a.html": `<kerf-layout src="_layouts/base.html">\n<p s="pad 7">a</p>\n</kerf-layout>\n`,
      "src/b.html": `<kerf-layout src="_layouts/base.html">b</kerf-layout>\n`,
    });
    expect(await kerf("check")).toBe(1);
    const text = err.join("\n") + out.join("\n");
    expect(text.match(/src\/_layouts\/base\.html:2 +pad 13/g)).toHaveLength(1);
    expect(text).toMatch(/src\/a\.html:2 +pad 7/);
  });

  test("contrast is checked against the layout's backgrounds", async () => {
    await files({
      "src/_layouts/dark.html": `<section s="bg-accent fg-on-accent"><slot></slot></section>\n`,
      "src/index.html": `<kerf-layout src="_layouts/dark.html">\n<p s="text-muted">low</p>\n</kerf-layout>\n`,
    });
    expect(await kerf("check")).toBe(1);
    expect(err.join("\n") + out.join("\n")).toMatch(/src\/index\.html:2 +fg:text-muted on bg:accent/);
  });
});
