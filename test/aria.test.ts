import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";
import { badAutocomplete, badLang } from "../src/compiler/aria.js";
import { formatDiagnostics } from "../src/diagnostics.js";

const config: KerfConfig = { brand: { hue: 250 } };
const RULES = ["aria", "lists", "timing", "keyboard", "names", "forms", "lang", "landmarks"];
const found = (source: string, path = "page.html") =>
  compile(config, [{ path, source }])
    .diagnostics.filter((d) => RULES.includes(d.rule))
    .map((d) => `${d.line} ${d.severity[0]} ${d.rule}: ${d.message}`);

const BAD = "<!doctype html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\"><title>t</title><meta http-equiv=\"refresh\" content=\"30;url=/x\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"></head>\n<body><main>\n<h1>Gaps</h1>\n<div role=\"buton\">T01</div>\n<div aria-lable=\"x\">T02</div>\n<a href=\"/a\" aria-hidden=\"true\">T03</a>\n<div onclick=\"go()\">T04</div>\n<span role=\"button\">T05</span>\n<ul><div>T06</div></ul>\n<li>T07</li>\n<label>T08 <input type=\"email\" autocomplete=\"emial\"></label>\n<input type=\"radio\" name=\"r\" id=\"r1\"><label for=\"r1\">T09</label><input type=\"radio\" name=\"r\" id=\"r2\"><label for=\"r2\">T09</label>\n<img src=\"a.jpg\" alt=\"photo.jpg\" width=\"1\" height=\"1\">\n<img src=\"a.jpg\" alt=\"Image of a dog\" width=\"1\" height=\"1\">\n<svg role=\"img\" viewBox=\"0 0 1 1\"></svg>\n<span aria-label=\"T14\">x</span>\n<nav><a href=\"/\">T15a</a></nav><nav><a href=\"/b\">T15b</a></nav>\n<p lang=\"english\">T17</p><p lang=\"en_GB\">T17b</p>\n<details><summary><a href=\"/c\">T19</a></summary>x</details>\n<object data=\"x.pdf\"></object>\n<button type=\"button\" s=\"button\" aria-label=\"Close\">Open menu</button>\n<label>Pw <input type=\"password\" autocomplete=\"off\" onpaste=\"return false\"></label>\n<div tabindex=\"0\">T31</div>\n<div aria-hidden=\"true\"><button type=\"button\" s=\"button\">T32 inside hidden</button></div>\n</main></body></html>\n";
const OK = "<!doctype html>\n<html lang=\"en-GB\"><head><meta charset=\"utf-8\"><title>ok</title><meta http-equiv=\"refresh\" content=\"0;url=/new\"></head>\n<body><main><h1 lang=\"zh-Hant-TW\">OK</h1>\n<ul onclick=\"pick(event)\"><li><button type=\"button\" s=\"button\">A</button></li></ul>\n<div role=\"tablist\" aria-label=\"x\"><button role=\"tab\" s=\"button\">a</button></div>\n<button type=\"button\" s=\"button\" aria-label=\"Next page\">Next \u2192</button>\n<button type=\"button\" s=\"button\" aria-label=\"Close\">\u00d7</button>\n<a href=\"/x\" aria-label=\"Pricing, compare plans\">Pricing</a>\n<button type=\"button\" s=\"button\"><span s=\"visually-hidden\">Close</span><span aria-hidden=\"true\">X</span></button>\n<div aria-hidden=\"true\"><a href=\"/y\" tabindex=\"-1\">copy</a><button disabled>x</button></div>\n<div hidden aria-hidden=\"true\"><a href=\"/z\">gone</a></div>\n<fieldset><legend>Size</legend><label><input type=\"radio\" name=\"s\"> S</label><label><input type=\"radio\" name=\"s\"> M</label></fieldset>\n<label>Code <input type=\"text\" autocomplete=\"one-time-code\"></label>\n<label>Tel <input type=\"tel\" autocomplete=\"shipping work tel\"></label>\n<label>Key <input type=\"text\" autocomplete=\"username webauthn\"></label>\n<form autocomplete=\"off\"><label>Q <input type=\"search\"></label></form>\n<nav aria-label=\"Main\"><a href=\"/\">a</a></nav><nav aria-label=\"Footer\"><a href=\"/\">b</a></nav>\n<svg role=\"img\" aria-label=\"Logo\" viewBox=\"0 0 1 1\"></svg><svg role=\"img\" viewBox=\"0 0 1 1\"><title>Logo</title></svg>\n<object data=\"x.pdf\"><a href=\"x.pdf\">The report</a></object>\n<div role=\"group\" aria-label=\"Filters\"><span>x</span></div>\n<div role=\"region\" aria-label=\"Log\" tabindex=\"0\">x</div>\n<ul role=\"tablist\"><button role=\"tab\" s=\"button\">x</button></ul>\n<img src=\"a.jpg\" alt=\"Photo of the team at the 2024 offsite\" width=\"1\" height=\"1\">\n<img src=\"a.jpg\" alt=\"Photograph by Ann\" width=\"1\" height=\"1\">\n<div contenteditable=\"true\" role=\"textbox\" aria-label=\"Note\"></div>\n<p lang=\"x-klingon\">x</p>\n</main></body></html>\n";

describe("ARIA, keyboard, lists and more: problems the browser hides", () => {
  test("each problem is found, on its line", () => {
    const got = found(BAD);
    const expectAt = (line: number, rule: string, text: string) =>
      expect(got.some((g) => g.startsWith(`${line} `) && g.includes(` ${rule}: `) && g.includes(text)), `${line} ${rule} ${text}\n${got.join("\n")}`).toBe(true);
    expectAt(3, "timing", "moves on after 30 seconds");
    expectAt(6, "aria", `role="buton" isn't a role`);
    expectAt(7, "aria", "aria-lable isn't an ARIA attribute");
    expectAt(8, "aria", `aria-hidden="true" on a link`);
    expectAt(9, "keyboard", "has a click handler");
    expectAt(10, "keyboard", `role="button" on a <span> the keyboard can't reach`);
    expectAt(11, "lists", "<div> directly in a <ul>");
    expectAt(12, "lists", "<li> outside a list");
    expectAt(13, "forms", `"emial" isn't a value browsers know`);
    expectAt(14, "forms", `radio buttons name="r" aren't in a <fieldset>`);
    expectAt(15, "names", "is a file name");
    expectAt(16, "names", `starts with "Image of"`);
    expectAt(17, "names", `<svg role="img"> has no name`);
    expectAt(18, "aria", "aria-label on a <span> with no role");
    expectAt(19, "landmarks", "2 <nav>s here");
    expectAt(20, "lang", `lang="english"`);
    expectAt(20, "lang", `lang="en_GB"`);
    expectAt(21, "keyboard", "a link inside a <summary>");
    expectAt(22, "names", "<object> has no text");
    expectAt(23, "names", `aria-label="Close" doesn't have the words on screen, "Open menu"`);
    expectAt(24, "forms", `autocomplete="off" on <input type="password">`);
    expectAt(24, "forms", "blocks pasting");
    expectAt(25, "keyboard", `tabindex="0" on a <div> with no role`);
    expectAt(26, "aria", `a <button> inside aria-hidden="true"`);
  });

  test("suggestions name the likely fix", () => {
    const s = compile(config, [{ path: "page.html", source: BAD }]).diagnostics.map((d) => d.suggestion);
    expect(s).toContain(`role="button"`);
    expect(s).toContain("aria-label");
    expect(s).toContain(`autocomplete="email"`);
    expect(s).toContain(`lang="en"`);
    expect(s).toContain(`lang="en-GB"`);
    expect(s).toContain(`alt="A dog"`);
    expect(s).toContain(`autocomplete="current-password"`);
  });

  test("correct markup passes", () => {
    expect(found(OK).filter((g) => !g.includes("Photo of the team"))).toEqual([]);
  });

  test("template code that could make it right isn't flagged", () => {
    expect(found("<ul><?php foreach ($items as $i): ?><li><?= $i ?></li><?php endforeach; ?></ul>\n<div role=\"<?= $role ?>\" aria-<?= $a ?>=\"x\"><?= $x ?></div>\n<p lang=\"<?= $lang ?>\">x</p>\n<li><?= $one ?></li>\n<input type=\"text\" name=\"n\" aria-label=\"Name\" autocomplete=\"<?= $ac ?>\">\n<button type=\"button\" class=\"k-button\" aria-label=\"<?= $l ?>\">Open</button>\n<button type=\"button\" class=\"k-button\" aria-label=\"Close\"><?= $t ?></button>\n<?php foreach ($o as $v): ?><label><input type=\"radio\" name=\"opt\" value=\"<?= $v ?>\"> <?= $v ?></label><?php endforeach; ?>\n", "t.php")).toEqual([]);
    expect(found("<template>\n  <ul><template v-for=\"i in items\"><li>{{ i }}</li></template></ul>\n  <ul><Item v-for=\"i in items\" :key=\"i\" /></ul>\n  <div :role=\"r\" :aria-label=\"l\">x</div>\n  <span role=\"button\" tabindex=\"0\" @click=\"go\" @keydown.enter=\"go\">Go</span>\n  <MyCard @click=\"go\" />\n  <div @click=\"close\"><button type=\"button\" class=\"k-button\">x</button></div>\n</template>\n", "C.vue")).toEqual([]);
    expect(found("export const X = ({ items, onGo }) => (\n  <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>\n);\nexport const Y = () => <div role=\"button\" tabIndex={0} onClick={go} onKeyDown={key}>Go</div>;\nexport const Z = () => <div onClick={go}>Go</div>;\n", "X.jsx")).toEqual(["5 w keyboard: <div> has a click handler, but a keyboard can't reach or press it"]);
  });

  test("Kerf's own tabs row keeps its aria-label", () => {
    expect(found(`<div s="tabs"><div aria-label="Plan"><button>A</button><button>B</button></div><section>a</section><section>b</section></div>`)).toEqual([]);
  });
});

describe("new checks are warnings first", () => {
  const all = (source: string, path = "page.html") => compile(config, [{ path, source }]).diagnostics;
  test("0.12's new errors are warnings that say when they become errors", () => {
    const ds = all(BAD).filter((d) => RULES.includes(d.rule));
    expect(ds.filter((d) => d.severity === "error")).toEqual([]);
    const typo = ds.find((d) => d.message.startsWith(`role="buton"`))!;
    expect(typo).toMatchObject({ severity: "warning", becomesError: "0.13" });
    // Checks that were warnings anyway stay plain warnings.
    expect(ds.find((d) => d.message.includes("has a click handler"))!.becomesError).toBeUndefined();
  });
  test("the printed line says so", () => {
    expect(formatDiagnostics(all(`<div role="buton">x</div>`).filter((d) => d.rule === "aria"))).toBe(
      `! page.html:1  role="buton" isn't a role: the browser ignores it (an error from 0.13) → try role="button"`,
    );
  });
  test("older checks that now reach template elements are warnings too; elsewhere they're still errors", () => {
    const ds = all(`<img src="<?= $url ?>" alt="x">\n<img src="a.jpg" alt="y">`, "t.php").filter((d) => d.rule === "media");
    expect(ds.map((d) => [d.line, d.severity, d.becomesError])).toEqual([
      [1, "warning", "0.13"],
      [2, "error", undefined],
    ]);
  });
  test("a link in a button is still an error; a link in a summary is a warning for now", () => {
    const ds = all(`<button><a href="/a">a</a></button>\n<details><summary><a href="/b">b</a></summary>x</details>`).filter((d) => d.rule === "keyboard");
    expect(ds.map((d) => [d.line, d.severity])).toEqual([[1, "error"], [2, "warning"]]);
  });
});

describe("autocomplete and lang values", () => {
  test("lang on <style> and <script> is the code's language, not a spoken one", () => {
    const astro = `<main><h1>x</h1></main>\n<style lang="scss">p { color: red; }</style>\n<script lang="ts">let a = 1;</script>\n`;
    expect(found(astro, "Page.astro")).toEqual([]);
    expect(found(`<main><h1>x</h1><p lang="scss">x</p></main>\n`, "Page.astro").some((g) => g.includes(`lang="scss"`))).toBe(true);
  });

  test("autocomplete grammar", () => {
    for (const ok of ["on", "off", "email", "section-a shipping street-address", "billing work tel", "username webauthn", "one-time-code"]) expect(badAutocomplete(ok)).toBeUndefined();
    expect(badAutocomplete("emial")).toEqual({ token: "emial" });
    expect(badAutocomplete("nope")).toEqual({ token: "nope" });
    expect(badAutocomplete("work name")).toEqual({ token: "name" });
    expect(badAutocomplete("shipping email extra")).toEqual({ token: "email" });
  });
  test("language tags", () => {
    for (const ok of ["en", "en-GB", "zh-Hant-TW", "es-419", "sr-Latn", "x-klingon", "de-CH-1996"]) expect(badLang(ok)).toBeUndefined();
    expect(badLang("english")).toEqual({ fix: "en" });
    expect(badLang("en_GB")).toEqual({ fix: "en-GB" });
    expect(badLang("e")).toEqual({});
  });
});
