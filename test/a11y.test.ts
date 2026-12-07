import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const run = (source: string, path = "page.html") => compile(config, [{ path, source }]);
const found = (source: string, path?: string, rules?: string[]) =>
  run(source, path)
    .diagnostics.filter((d) => !rules || rules.includes(d.rule))
    .map((d) => [d.line, d.rule, d.severity, d.message, d.suggestion]);
const page = (body: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body>\n${body}\n</body></html>`;

describe("ids", () => {
  test("a label for an id that isn't there is an error, with the nearest id", () => {
    expect(found(page(`<label for="emial">Email</label><input id="email" type="email" autocomplete="email">`), undefined, ["ids"])).toEqual([
      [2, "ids", "error", `for="emial" — no element has id="emial"`, `for="email"`],
    ]);
  });

  test("aria references are checked one id at a time", () => {
    expect(found(page(`<h2 id="t">Plans</h2><p id="d">Pick one</p>\n<section aria-labelledby="t" aria-describedby="d note"></section>`), undefined, ["ids"])).toEqual([
      [3, "ids", "error", `aria-describedby="note" — no element has id="note"`, `id="note" on the element it means`],
    ]);
  });

  test("popovertarget and commandfor point at ids", () => {
    expect(found(page(`<button popovertarget="menu">Menu</button><ul id="menus" popover></ul>`), undefined, ["ids"])).toEqual([
      [2, "ids", "error", `popovertarget="menu" — no element has id="menu"`, `popovertarget="menus"`],
    ]);
  });

  test("an id used twice is an error in HTML, a warning in templates", () => {
    expect(found(page(`<input id="q" aria-label="Search">\n<input id="q" aria-label="Search again">`), undefined, ["ids"])).toEqual([
      [3, "ids", "error", `id="q" is used 2 times (lines 2, 3): labels and aria find only the first`, "a different id for each"],
    ]);
    expect(found(`<?php if ($a): ?><input id="q" aria-label="A"><?php else: ?><input id="q" aria-label="B"><?php endif ?>`, "page.php", ["ids"])).toEqual([
      [1, "ids", "warning", `id="q" is used 2 times: labels and aria find only the first`, "a different id for each"],
    ]);
  });

  test("in a partial the id may be elsewhere: a warning", () => {
    expect(found(`<label for="q">Search</label>`, "_partials/search.html", ["ids"])).toEqual([
      [1, "ids", "warning", `for="q" — no element has id="q" in this file`, `id="q" on the element it means`],
    ]);
  });

  test("ids from template code, components and <template> are left alone", () => {
    expect(found(`<label for="q">Search</label><input id="<?= $id ?>">`, "page.php", ["ids"])).toEqual([]);
    expect(found(`<template><p id="a"></p></template><template><p id="a"></p></template>`, undefined, ["ids"])).toEqual([]);
    expect(found(`export const A = () => <><label htmlFor={id}>Name</label><input id={id} /></>;`, "a.jsx", ["ids"])).toEqual([]);
  });
});

describe("zoom", () => {
  test("a viewport that stops zooming is an error, with the fixed content", () => {
    expect(found(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"></head></html>`, undefined, ["zoom"])).toEqual([
      [1, "zoom", "error", "user-scalable=no stops people zooming in to read", `content="width=device-width, initial-scale=1"`],
    ]);
    expect(found(`<meta name="viewport" content="width=device-width, maximum-scale=1.5">`, undefined, ["zoom"])).toEqual([
      [1, "zoom", "error", "maximum-scale=1.5 stops people zooming in to read", `content="width=device-width"`],
    ]);
    expect(found(`<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">`, undefined, ["zoom"])).toEqual([]);
  });
});

describe("keyboard", () => {
  test("a positive tabindex is an error; 0 and -1 pass", () => {
    expect(found(`<div tabindex="0" role="region" aria-label="Log">a</div><div tabindex="-1">b</div>\n<button tabindex="3">Save</button>`, undefined, ["keyboard"])).toEqual([
      [2, "keyboard", "error", `tabindex="3" moves it ahead of everything else in keyboard order`, `tabindex="0", and move it in the page to change the order`],
    ]);
  });

  test("a control inside another is an error", () => {
    expect(found(`<a href="/x">Card\n<button>Like</button></a>\n<button><a href="/y">Go</a></button>`, undefined, ["keyboard"])).toEqual([
      [2, "keyboard", "error", "a <button> inside a link: one control can't hold another", "the button next to the link, not inside it"],
      [3, "keyboard", "error", "a link inside a <button>: one control can't hold another", "the link next to the button, not inside it"],
    ]);
    expect(found(`<label>Name <input></label><details><summary>More</summary><a href="/">x</a></details><a name="top"><button>x</button></a>`, undefined, ["keyboard"])).toEqual([]);
  });
});

describe("forms: autocomplete", () => {
  test("fields for your own details say which detail", () => {
    const r = found(
      [
        `<label>Email <input type="email"></label>`,
        `<label>Phone <input type="tel" autocomplete="tel"></label>`,
        `<label>First name <input name="first_name"></label>`,
        `<label>Postcode <input id="postcode"></label>`,
        `<label>Password <input type="password" name="new_password"></label>`,
        `<label>Search <input type="search" name="q"></label>`,
        `<label>Notes <input name="notes"></label>`,
      ].join("\n"),
      undefined,
      ["forms"],
    );
    expect(r).toEqual([
      [1, "forms", "warning", `<input type="email"> has no autocomplete: browsers can't fill it in`, `autocomplete="email"`],
      [3, "forms", "warning", `<input> has no autocomplete: browsers can't fill it in`, `autocomplete="given-name"`],
      [4, "forms", "warning", `<input> has no autocomplete: browsers can't fill it in`, `autocomplete="postal-code"`],
      [5, "forms", "warning", `<input type="password"> has no autocomplete: browsers can't fill it in`, `autocomplete="new-password"`],
    ]);
  });
});

describe("names: iframes", () => {
  test("an iframe needs a title", () => {
    expect(found(`<iframe src="/map"></iframe>\n<iframe src="/v" title="Intro video"></iframe><iframe src="/x" hidden></iframe>`, undefined, ["names"])).toEqual([
      [1, "names", "error", "<iframe> has no title: a screen reader announces it as just a frame", `title="what it shows", e.g. title="Map of the office"`],
    ]);
  });
});

describe("media: captions", () => {
  test("a video with controls and no captions is a warning; muted background loops aren't asked for captions", () => {
    expect(
      found(
        [`<video src="a.mp4" controls width="640" height="360"></video>`, `<video controls width="640" height="360"><track kind="captions" src="a.vtt" srclang="en"></video>`, `<video src="b.mp4" autoplay muted loop width="640" height="360"></video>`].join("\n"),
        undefined,
        ["media"],
      ),
    ).toEqual([
      [1, "media", "warning", "<video> has no captions: people who can't hear it miss what's said", `<track kind="captions" src="….vtt" srclang="en">, or ignore this if nobody speaks in it`],
      // ...but one that plays on its own needs a way to pause it.
      [3, "media", "warning", "<video> plays on its own with no way to pause it: moving pictures distract, and some people can't read beside them", "controls, or a pause button of your own"],
    ]);
  });
});

describe("media: autoplay", () => {
  test("sound that starts on its own is a warning until 0.13; muted without controls a warning", () => {
    expect(
      found(
        [
          `<video src="a.mp4" autoplay controls width="640" height="360"><track kind="captions" src="a.vtt" srclang="en"></video>`,
          `<audio src="a.mp3" autoplay></audio>`,
          `<video src="b.mp4" autoplay muted loop controls width="640" height="360"></video>`,
          `<video src="c.mp4" width="640" height="360"></video>`,
        ].join("\n"),
        undefined,
        ["media"],
      ),
    ).toEqual([
      [1, "media", "warning", "<video> plays sound on its own: it talks over screen readers, and people can't find where to stop it", "muted (and controls), or no autoplay"],
      [2, "media", "warning", "<audio> plays sound on its own: it talks over screen readers, and people can't find where to stop it", "no autoplay, and controls"],
      [3, "media", "warning", "<video> has no captions: people who can't hear it miss what's said", `<track kind="captions" src="….vtt" srclang="en">, or ignore this if nobody speaks in it`],
    ]);
  });
});

describe("whole pages: title, main, h1", () => {
  const doc = (head: string, body: string) => `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8">${head}</head>\n<body>${body}</body>\n</html>`;
  test("a page with no <title> is a warning until 0.13, no <main> or <h1> a warning", () => {
    expect(found(doc("", "<p>Hi</p>"), undefined, ["names", "landmarks", "headings"])).toEqual([
      [2, "names", "warning", "the page has no <title>: it's the first thing a screen reader says, and the name of the tab and the search result", "<title>What this page is · Site name</title> in <head>"],
      [4, "landmarks", "warning", "the page has no <main>: screen reader users can't jump past the header to the content", "<main> around the page's own content, not its header and footer"],
      [4, "headings", "warning", "the page has no <h1>: screen reader users often jump to it first, to hear what the page is", `<h1> with the page's title, and s="…" for its size`],
    ]);
  });
  test("a complete page passes; role=main counts", () => {
    expect(found(doc("<title>Home</title>", `<div role="main"><h1>Home</h1></div>`), undefined, ["names", "landmarks", "headings"])).toEqual([]);
  });
  test("an empty <title> doesn't count", () => {
    expect(found(doc("<title> </title>", "<main><h1>Hi</h1></main>"), undefined, ["names"])).toHaveLength(1);
  });
  test("fragments, and pages missing their end, are skipped", () => {
    expect(found("<p>Hi</p>", undefined, ["names", "landmarks", "headings"])).toEqual([]);
    expect(found(`<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"></head>\n<body>\n<header>Site</header>`, undefined, ["names", "landmarks", "headings"])).toEqual([]);
  });
});

describe("focus: sticky headers", () => {
  const doc = (html: string, body: string) => `<!doctype html>\n<html lang="en"${html}>\n<head><title>T</title></head>\n<body>${body}</body>\n</html>`;
  test("a sticky header without scroll-pad-t on <html> is a warning", () => {
    expect(found(doc("", `<header s="sticky top 0">Site</header><main><h1>Hi</h1></main>`), undefined, ["focus"])).toEqual([
      [4, "focus", "warning", "sticky header can cover the link or field that has keyboard focus when someone tabs back up the page", `s="scroll-pad-t 64" on <html>, the header's height or a little more`],
    ]);
    expect(found(doc(` s="scroll-pad-t 64"`, `<header s="sticky top 0">Site</header><main><h1>Hi</h1></main>`), undefined, ["focus"])).toEqual([]);
    expect(found(doc("", `<header s="md:sticky">Site</header><nav s="sticky">Side</nav><main><h1>Hi</h1></main>`), undefined, ["focus"])).toHaveLength(1);
    expect(found(doc("", `<nav s="sticky">Side</nav><main><h1>Hi</h1></main>`), undefined, ["focus"])).toEqual([]);
  });
});

describe("tap targets: small links", () => {
  const small = (rules = ["tap-target"]) => (src: string) => found(src, undefined, rules);
  const check = small();
  test("a list of small links packed together is one warning, with the fixes", () => {
    expect(check(`<ul s="sm"><li><a href="/a">Alpha</a></li><li><a href="/b">Beta</a></li></ul>`)).toEqual([
      [1, "tap-target", "warning", "links — tap targets 19.2px tall, 0px apart: too close to tap the right one (needs 24px tall, or 24px between their centres)", "pad-y 4 on the links, or stack 8 on the list, or a bigger text size"],
    ]);
    expect(check(`<ul s="row 16 gap-y 0 sm"><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>`)[0]![4]).toBe("pad-y 4 on the links, or gap-y 8 on the list, or a bigger text size");
  });

  test("enough room between them, or tall enough, passes (WCAG 2.5.8)", () => {
    expect(check(`<ul s="stack 8 sm"><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>`)).toEqual([]);
    expect(check(`<ul s="sm"><li><a href="/a" s="pad-y 4">A</a></li><li><a href="/b" s="pad-y 4">B</a></li></ul>`)).toEqual([]);
    expect(check(`<ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>`)).toEqual([]);
  });

  test("links in a sentence, buttons, menus, image links and a lone link are left alone", () => {
    expect(check(`<p s="sm">Read <a href="/x">the docs</a> or <a href="/y">the FAQ</a>.</p>`)).toEqual([]);
    expect(check(`<ul s="sm"><li>See <a href="/a">this</a></li><li><a href="/b">Beta</a> and more</li></ul>`)).toEqual([]);
    expect(check(`<ul s="sm"><li><a href="/a" s="button">A</a></li><li><a href="/b"><img src="i.png" alt="B" width="16" height="16"></a></li></ul>`)).toEqual([]);
    expect(check(`<button popovertarget="m" s="button">Menu</button><ul id="m" popover s="menu sm"><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>`)).toEqual([]);
    expect(check(`<ul s="sm"><li><a href="/solo">Only one</a></li></ul>`)).toEqual([]);
    expect(check(`<nav aria-label="More"><ul s="row 16 gap-y 0 sm"><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul></nav>`)).toEqual([]);
  });
});

describe("links: vague text", () => {
  test("text that says nothing on its own is a warning", () => {
    const r = found(`<a href="/a">Read more</a>\n<a href="/b">Click here.</a>\n<a href="/c">Read more<span class="k-visually-hidden"> about pricing</span></a>\n<a href="/d" aria-label="Read more about plans">Read more</a>\n<a href="/e">Pricing</a>`, undefined, ["links"]);
    expect(r.map((x) => [x[0], x[2], x[3]])).toEqual([
      [1, "warning", `link text "Read more" says nothing on its own: screen reader users often move from link to link`],
      [2, "warning", `link text "Click here." says nothing on its own: screen reader users often move from link to link`],
    ]);
  });

  test("template code in the link is left alone", () => {
    expect(found(`<a href="/a"><?= $label ?></a>`, "page.php", ["links"])).toEqual([]);
  });
});

describe("tables", () => {
  test("a table without header cells is a warning", () => {
    expect(found(`<table><tr><td>1</td><td>2</td></tr></table>\n<table><tr><th>A</th></tr><tr><td>1</td></tr></table>\n<table role="presentation"><tr><td>x</td></tr></table>`, undefined, ["tables"])).toEqual([
      [1, "tables", "warning", "<table> has no header cells: a screen reader can't say which column a value is in", `<th> for the header row (in a <thead>), or role="presentation" if it's only layout`],
    ]);
  });
});

describe("focus rings in your own CSS", () => {
  const css = (source: string) => compile(config, [], "kerf.config.js", [{ path: "src/site.css", source }]).diagnostics.filter((d) => d.rule === "focus").map((d) => [d.line, d.severity, d.message]);

  test("taking the outline away with nothing in its place is an error", () => {
    expect(css(`button:focus {\n  outline: none;\n}\na { outline: 0 }`)).toEqual([
      [2, "error", "outline: none on button:focus with nothing in its place: keyboard users can't see where they are"],
      [4, "error", "outline: 0 on a with nothing in its place: keyboard users can't see where they are"],
    ]);
  });

  test("a ring in its place, or a :focus-visible rule, passes", () => {
    expect(css(`button:focus { outline: none; box-shadow: 0 0 0 2px var(--k-accent) }`)).toEqual([]);
    expect(css(`a:focus { outline: none }\na:focus-visible { outline: 2px solid var(--k-accent) }`)).toEqual([]);
    expect(css(`:focus:not(:focus-visible) { outline: none }`)).toEqual([]);
    expect(css(`.card { outline: none }`)).toEqual([]);
    expect(css(`a:focus { outline: none } /* kerf-ignore */`)).toEqual([]);
  });

  test("removing it on :focus-visible itself is an error even with other rings", () => {
    expect(css(`a:focus-visible { outline: none }\nbutton:focus-visible { outline: 2px solid red }`).map((x) => x[0])).toEqual([1]);
  });

  test("inside @media and nested rules", () => {
    expect(css(`@media (hover: hover) {\n  .nav a:focus { outline: none; }\n}`).map((x) => x[0])).toEqual([2]);
  });
});
