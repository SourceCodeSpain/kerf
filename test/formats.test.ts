import { describe, expect, test } from "vitest";
import { compile, formatOf, maskTemplate, type KerfConfig } from "../src/index.js";
import { formatOfSource, jsxInJs } from "../src/compiler/formats.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (path: string, source: string, cfg: KerfConfig = config) => {
  const r = compile(cfg, [{ path, source }]);
  return { ...r, html: r.files[0]?.html ?? "", messages: r.diagnostics.map((d) => `${d.line}: ${d.message}`) };
};

describe("formats", () => {
  test("by extension, longest first", () => {
    expect(formatOf("a/b.blade.php")).toBe("blade");
    expect(formatOf("resources/views/home.edge")).toBe("edge");
    expect(formatOf("header.php")).toBe("php");
    expect(formatOf("base.html.twig")).toBe("twig");
    expect(formatOf("page.njk")).toBe("twig");
    expect(formatOf("App.tsx")).toBe("jsx");
    expect(formatOf("x.HTML")).toBe("html");
    expect(formatOf("main.ts")).toBeUndefined();
  });

  test(".js and .mjs are JSX only when they use s= in JSX", () => {
    expect(formatOf("page.js")).toBeUndefined();
    expect(formatOfSource("app/page.js", `export default () => <main s="pad 16">x</main>;`)).toBe("jsx");
    expect(formatOfSource("a.mjs", `export const L = ({ items }) => <ul>{items.map((i) => <li key={i} s='pad 8'>{i}</li>)}</ul>;`)).toBe("jsx");
    expect(formatOfSource("App.tsx", `export const x = 1;`)).toBe("jsx");
    expect(formatOfSource("a.cjs", `module.exports = () => <p s="pad 8" />;`)).toBeUndefined();
    // s= that isn't on a JSX element: strings, template literals, comments, code.
    expect(jsxInJs(`const html = '<div s="pad 16">';`)).toBe(false);
    expect(jsxInJs("const html = `<div s=\"pad 16\">`;")).toBe(false);
    expect(jsxInJs(`// <div s="pad 8">\nexport const x = 1;`)).toBe(false);
    expect(jsxInJs(`let s = 1; if (a<b) s ="x";`)).toBe(false);
    expect(jsxInJs(`export default () => <div className="x" />;`)).toBe(false);
  });

  test("masking keeps length and newlines", () => {
    const src = `<p s="pad 8"><?php\n echo $x; ?></p>`;
    const m = maskTemplate(src, "php");
    expect(m.text).toHaveLength(src.length);
    expect(m.text).toBe(`<p s="pad 8">_____\n${"_".repeat(" echo $x; ?>".length)}</p>`);
    expect(m.code).toEqual([[13, src.indexOf("</p>")]]);
  });
});

describe("server templates", () => {
  test("PHP: s= rewritten, code untouched, line numbers right", () => {
    const src = `<?php $items = get_items(); ?>\n<ul s="stack 8">\n<?php foreach ($items as $i): ?>\n  <li s="pad 13"><?= esc_html($i) ?></li>\n<?php endforeach; ?>\n</ul>`;
    const r = one("theme/list.php", src);
    expect(r.html).toBe(src.replace(`s="stack 8"`, `class="k-stack-8"`).replace(` s="pad 13"`, ""));
    expect(r.messages).toEqual(["4: pad 13 — not in space scale"]);
  });

  test("a class with code in it is extended in place", () => {
    const r = one("a.php", `<div class="<?= $extra ?> card-x" s="pad 16">x</div>`);
    expect(r.html).toBe(`<div class="<?= $extra ?> card-x k-pad-16">x</div>`);
  });

  test("k- classes in code get CSS and are checked; s= with code is an error", () => {
    const r = one("a.php", `<?php $c = $open ? 'k-show' : 'k-hide'; $x = 'k-pad-13'; ?>\n<nav class="<?= $c ?>" s="row 16">\n<p s="pad <?= $n ?>">x</p>`);
    expect(r.css).toContain(".k-show {");
    expect(r.css).toContain(".k-hide {");
    expect(r.messages).toEqual([
      "3: s= can't contain template code: Kerf reads it at build time",
      '1: class "k-pad-13": pad 13 — not in space scale',
    ]);
    expect(r.html).toContain(`<p s="pad <?= $n ?>">`); // left as written
  });

  test("WordPress: s= beside post_class() or body_class() is an error, with the fix", () => {
    const r = one("index.php", `<article <?php post_class(); ?> s="stack 16">x</article>\n<article <?php post_class(); ?>>y</article>\n<article class="<?= esc_attr(implode(' ', get_post_class())) ?>" s="stack 16">z</article>`);
    expect(r.messages).toEqual(["1: post_class() writes its own class attribute, so the browser ignores the classes s= adds"]);
    expect(r.diagnostics[0]?.suggestion).toBe(`class="<?= esc_attr(implode(' ', get_post_class())) ?>" instead of <?php post_class(); ?>`);
    expect(r.html).toContain(`class="<?= esc_attr(implode(' ', get_post_class())) ?> k-stack-16"`);
  });

  test("WordPress block markup: k- classes in a block's className are checked and get CSS", () => {
    const src = `<!-- wp:post-title {"isLink":true,"className":"k-text-2xl k-weight-bold"} /-->\n<!-- wp:post-date {"className":"k-pad-13"} /-->\n<!-- just a comment {"className":"k-pad-15"} -->`;
    const r = one("templates/index.html", src);
    expect(r.messages).toEqual([`2: class "k-pad-13": pad 13 — not in space scale`]);
    expect(r.css).toContain(".k-text-2xl");
    expect(r.html).toBe(src);
  });

  test("Blade, Twig, Edge, ERB and Handlebars", () => {
    const cases: Array<[string, string]> = [
      ["v.blade.php", `@if($user)\n<a href="{{ route('home') }}" s="button primary" @click="go">{{ $user->name }}</a>\n@endif {!! $html !!} {{-- <p s="pad 13"> --}}`],
      ["v.twig", `{% if user %}<a href="{{ path('home') }}" s="button primary">{{ user.name }}</a>{% endif %}{# <p s="pad 13"> #}`],
      ["v.edge", `@if(user)\n<a href="{{ route('home') }}" s="button primary" @click="go">{{ user.name }}</a>\n@end {{{ html }}} {{-- <p s="pad 13"> --}}`],
      ["v.erb", `<% if user %><a href="<%= root_path %>" s="button primary"><%= user.name %></a><% end %>`],
      ["v.hbs", `{{#if user}}<a href="{{url}}" s="button primary">{{user.name}}</a>{{/if}}{{!-- <p s="pad 13"> --}}`],
    ];
    for (const [path, src] of cases) {
      const r = one(path, src);
      expect(r.messages, path).toEqual([]);
      expect(r.html, path).toContain(`class="k-button k-button--primary"`);
      expect(r.html.replace(/ class="k-button k-button--primary"/, ""), path).toBe(src.replace(/ s="button primary"/, ""));
    }
  });

  test("Edge: braces in expressions, @{{ escapes, tags only at the start of a line", () => {
    const src = [
      `@layouts.app({ title: 'Outbox' })`,
      `  @!logo({ size: 28 })`,
      `  @form({`,
      `    action: route('outbox.approve', { id: item.id }),`,
      `    method: 'POST',`,
      `  })`,
      `  @end`,
      `<button type="button" s="button" @click="open = !open">{{ fmt({ a: '}}' }) }} @{{ raw }} {{-- <i s="pad 13"> --}}</button>`,
      `<b x-text="'@if(x)'">{{{ '<em s="pad 13">' }}}</b>`,
      `@end`,
    ].join("\n");
    const r = one("v.edge", src);
    expect(r.messages).toEqual([]);
    expect(r.html).toBe(src.replace(`s="button"`, `class="k-button"`));
    expect(r.html).not.toContain("k-pad-13");
  });

  test("code above the doctype or in <head> doesn't start the body early: the <body> keeps its s=", () => {
    const head = (code: string) => `${code}\n<!DOCTYPE html>\n<html lang="en">\n<head>\n<title>x</title>\n${code}\n</head>\n<body s="bg-surface">\n<main><h1>x</h1></main>\n</body>\n</html>`;
    const cases: Array<[string, string]> = [
      ["v.blade.php", `@vite(['resources/css/app.css'])`],
      ["v.edge", `@vite(['resources/css/app.css'])\n@stack('dumper')`],
      ["v.edge", `{{-- The layout --}}\n@let(theme = request.plainCookie('theme'))`],
      ["v.php", `<?php wp_head(); ?>`],
      ["v.twig", `{{ vite('app.css') }}`],
    ];
    for (const [path, code] of cases) {
      const r = one(path, head(code));
      expect(r.messages, path).toEqual([]);
      expect(r.html, path).toBe(head(code).replace(`s="bg-surface"`, `class="k-bg-surface"`));
    }
  });

  test("contrast is still followed through the template's tree", () => {
    const r = one("a.twig", `<section s="bg-accent">{% for x in xs %}<p s="text-muted">{{ x }}</p>{% endfor %}</section>`);
    expect(r.messages).toEqual([
      expect.stringMatching(/^1: fg:text on bg:accent/),
      expect.stringMatching(/^1: fg:text-muted on bg:accent/),
    ]);
  });
});

describe("components", () => {
  test("Vue: static s= rewritten; :class strings scanned; :s is an error", () => {
    const src = `<template>\n  <div s="pad 8" :class="{ 'k-hide': !open }">{{ msg }}</div>\n  <p :s="size">x</p>\n</template>\n<script setup>\nconst size = "k-text-lg";\n</script>`;
    const r = one("App.vue", src);
    expect(r.html).toContain(`<div class="k-pad-8" :class="{ 'k-hide': !open }"`);
    expect(r.css).toContain(".k-hide {");
    expect(r.css).toContain(".k-text-lg {");
    expect(r.messages).toEqual(["3: s= can't contain template code: Kerf reads it at build time"]);
  });

  test("Svelte: blocks and {expressions}; class={expr} keeps working", () => {
    const src = `<script>let n = {a: 1};</script>\n{#if n}<p s="pad 8" class={cls}>{n.a}</p>{:else}<p s="pad 16">x</p>{/if}`;
    const r = one("A.svelte", src);
    expect(r.messages).toEqual([]);
    expect(r.html).toContain(`<p class={["k-pad-8", cls].filter(Boolean).join(" ")}>{n.a}</p>{:else}<p class="k-pad-16">`);
  });

  test("Astro: frontmatter is code", () => {
    const r = one("index.astro", `---\nconst t = "k-weight-bold";\n---\n<h1 s="2xl">{title}</h1>`);
    expect(r.html).toBe(`---\nconst t = "k-weight-bold";\n---\n<h1 class="k-text-2xl">{title}</h1>`);
    expect(r.css).toContain(".k-weight-bold {");
  });

  test("Astro: markup inside {expressions} compiles, nested any depth; the code stays code", () => {
    const src = `---\nconst jobs = [];\n---\n<ol s="stack 0">\n  {jobs.map((j, i) => (\n    <li s="pad 8">\n      <a href={j.href} class="job" s="row 16">{i > 0 && <b s="pad 12">{j.n}</b>}</a>\n    </li>\n  ))}\n  {/* <li s="pad 13"> */}\n  {show && "<p s='pad 13'>"}\n</ol>`;
    const r = one("index.astro", src);
    expect(r.messages).toEqual([]);
    expect(r.html).toContain(`<li class="k-pad-8">`);
    expect(r.html).toContain(`<a href={j.href} class="job k-row-16">`);
    expect(r.html).toContain(`<b class="k-pad-12">{j.n}</b>`);
    expect(r.html).toContain(`{/* <li s="pad 13"> */}`);
    expect(r.html).toContain(`{show && "<p s='pad 13'>"}`);
    expect(r.css).not.toContain(".k-pad-13");
  });

  const app = `import { useState } from "react";
const re = /<a s="pad 13">/g;
export function List({ items, open }: Props) {
  const [n] = useState<number>(0);
  if (n < 1 && n > -1) {}
  return (
    <ul s="stack 8" className={open ? "k-show" : "k-hide"}>
      {items.map((i) => <li key={i} s="pad 8">{i}</li>)}
      {/* <li s="pad 13"> */}
      <Card s="pad 16" />
      <>{n}</>
    </ul>
  );
}`;

  test("JSX/TSX: className, nested JSX in expressions, comments, regexes and generics", () => {
    const r = one("List.tsx", app);
    expect(r.messages).toEqual([]);
    expect(r.html).toContain(`<ul className={["k-stack-8", open ? "k-show" : "k-hide"].filter(Boolean).join(" ")}>`);
    expect(r.html).toContain(`<li key={i} className="k-pad-8">`);
    expect(r.html).toContain(`<Card className="k-pad-16" />`);
    expect(r.html).toContain(`const re = /<a s="pad 13">/g;`);
    expect(r.css).toContain(".k-hide {");
  });

  test("JSX: s={…} is an error; a self-closing element doesn't swallow its siblings", () => {
    expect(one("A.jsx", `const a = <p s={size}>x</p>;`).messages).toEqual(["1: s= can't contain template code: Kerf reads it at build time"]);
    // Without the "/>" rule the <p> would be read as a child of the accent box.
    const r = one("A.jsx", `const a = (<div>\n  <Box s="bg-accent on-accent" />\n  <p s="text-muted">x</p>\n</div>);`);
    expect(r.messages).toEqual([]);
  });
});

describe("template code in an attribute's value", () => {
  test("only fills in the value: the element is still checked", () => {
    const r = one("a.php", `<img src="<?= $u ?>" alt="">\n<a href="<?= esc_url($u) ?>" s="button"></a>`);
    expect(r.messages).toEqual([
      "1: <img> has no width or height: the page jumps when it loads",
      "2: link to <?= esc_url($u) ?> has no name (a screen reader would read out the address)",
    ]);
    expect(one("a.blade.php", `<img src="{{ $u }}" alt="">`).messages).toEqual(["1: <img> has no width or height: the page jumps when it loads"]);
  });

  test("and fills in what it's given: alt, size, a name, a label's for", () => {
    const src = [
      `<img src="<?= $u ?>" alt="<?= $a ?>" width="<?= $w ?>" height="<?= $h ?>">`,
      `<a href="<?= $u ?>"><?= $title ?></a>`,
      `<a href="<?= $u ?>" aria-label="<?= $l ?>"></a>`,
      `<label for="f<?= $i ?>">Name</label><input id="f<?= $i ?>" autocomplete="name">`,
    ].join("\n");
    expect(one("a.php", src).messages).toEqual([]);
  });

  test("code that may change what the element is still means Kerf can't tell", () => {
    expect(one("a.php", `<img src="a.png" <?= $size ?> alt="">`).messages).toEqual([]);
    expect(one("a.php", `<input type="<?= $type ?>" name="x">`).messages).toEqual([]);
    expect(one("a.php", `<button class="<?= $c ?>">Save</button>`).messages).toEqual([]);
    expect(one("A.vue", `<template><img src="a.png" v-bind="size" alt=""></template>`).messages).toEqual([]);
    expect(one("A.vue", `<template><img :src="u" :width="w" :height="h" alt=""></template>`).messages).toEqual([]);
  });
});
