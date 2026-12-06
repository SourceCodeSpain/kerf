import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string, path = "page.html") => {
  const r = compile(config, [{ path, source }]);
  return { ...r, html: r.files[0]?.html ?? "", found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message, d.suggestion]) };
};
const nav = (menu: string, button = `<button popovertarget="menu" s="button md:hide">Menu</button>`) =>
  `<nav aria-label="Site" s="row 24 justify between">\n<a href="/">Logo</a>\n${button}\n${menu}\n</nav>`;

describe("menu", () => {
  test("a popover panel on phones, a row from md up", () => {
    const r = one(nav(`<ul id="menu" popover s="menu md:row 24"><li><a href="/docs/">Docs</a></li></ul>`));
    expect(r.found).toEqual([]);
    // The panel gets the background the menu sits on, so its text reads the same open as inline.
    expect(r.html).toContain(`<ul id="menu" popover class="k-menu k-md-row-24 k-bg-surface">`);
    expect(r.css).toContain(".k-menu {\n  position: fixed;\n  inset: 0 0 auto 0;");
    expect(r.css).toContain("  color: inherit;");
    expect(r.css).toContain(".k-menu:popover-open {\n  display: flex;\n  flex-direction: column;\n}");
    expect(r.css).toContain(".k-menu::backdrop {\n  background-color: rgb(0 0 0 / 0.4);\n}");
    expect(r.css).toContain(":where(.k-menu a[href]) {\n  display: flex;\n  align-items: center;\n  min-height: 2.75rem;\n  text-decoration: none;\n}");
    // From md, the panel's positioning goes and the row takes over.
    expect(r.css).toMatch(/@media \(min-width: 48em\) \{\n  \.k-menu:is\(\.k-md-row-24\) \{\n    position: static;/);
    expect(r.css.indexOf(".k-menu:is(.k-md-row-24)")).toBeLessThan(r.css.indexOf("  .k-md-row-24 {"));
  });

  test("the panel takes a coloured header's background, and its contrast is checked", () => {
    const ok = one(`<header s="bg-accent on-accent">${nav(`<ul id="menu" popover s="menu md:row 24"><li><a href="/x" s="on-accent">X</a></li></ul>`).replace(`<a href="/">`, `<a href="/" s="on-accent">`)}</header>`);
    expect(ok.html).toContain(`class="k-menu k-md-row-24 k-bg-accent"`);
    expect(ok.found.filter((f) => f[1] === "contrast")).toEqual([]);
    // A background of its own is kept.
    expect(one(nav(`<ul id="menu" popover s="menu md:row 24 bg-surface-raised"></ul>`)).html).toContain(`class="k-menu k-md-row-24 k-bg-surface-raised"`);
    // Hand-written classes get it too.
    expect(one(nav(`<ul id="menu" popover class="k-menu k-md-row-24"></ul>`)).html).toContain(`class="k-menu k-md-row-24 k-bg-surface"`);
  });

  test("mistakes say what to write", () => {
    const r = one([`<ul s="menu stack 8"></ul>`, `<ul id="m" popover s="md:menu"></ul>`].join("\n"));
    expect(r.found).toEqual([
      [1, "menus", "error", "menu needs popover, so a button can open it and Escape or a tap outside closes it", `<ul id="menu" popover s="menu …">`],
      [1, "menus", "error", "stack 8 on a menu would show it while it's closed: open, it's a column already", "md:stack 8, for a layout from md up"],
      [2, "syntax", "error", "md:menu — a menu can't change by breakpoint; give it a layout there instead", "menu md:row 24"],
      [1, "menus", "warning", "nothing in this file opens this menu", `<button popovertarget="menu" s="button">Menu</button>, and id="menu" on the menu`],
    ]);
  });

  test("something opens the menu, and that button goes where the menu is a row", () => {
    const none = one(nav(`<ul id="menu" popover s="menu md:row 24"></ul>`, ""));
    expect(none.found).toEqual([[4, "menus", "warning", "nothing in this file opens this menu", `<button popovertarget="menu" s="button md:hide">Menu</button>`]]);

    const shows = one(nav(`<ul id="menu" popover s="menu lg:row 24"></ul>`, `<button popovertarget="menu" s="button">Menu</button>`));
    expect(shows.found).toEqual([[3, "menus", "warning", "the menu button still shows from lg, where the menu is already a row of links", "lg:hide"]]);

    // Hidden from an earlier breakpoint counts; a menu with no layout anywhere needs no hiding.
    expect(one(nav(`<ul id="menu" popover s="menu lg:row 24"></ul>`, `<button popovertarget="menu" s="button md:hide">Menu</button>`)).found).toEqual([]);
    expect(one(nav(`<ul id="menu" popover s="menu"></ul>`, `<button popovertarget="menu" s="button">Menu</button>`)).found).toEqual([]);
    expect(one(nav(`<ul id="menu" popover s="menu"></ul>`, `<button popovertarget="menu" s="button"></button>`)).found.map((f) => f[3])).toEqual(["<button> has no name"]);

    // A close button inside the menu, hidden by its list item from md: fine. It doesn't count as opening it.
    const close = `<li s="md:hide"><button popovertarget="menu" popovertargetaction="hide" s="button">Close</button></li>`;
    expect(one(nav(`<ul id="menu" popover s="menu md:row 24">${close}<li><a href="/a">A</a></li></ul>`)).found).toEqual([]);
    expect(one(nav(`<ul id="menu" popover s="menu md:row 24">${close}</ul>`, "")).found.map((f) => f[3])).toEqual(["nothing in this file opens this menu"]);
    expect(one(nav(`<ul id="menu" popover s="menu md:row 24"><li><button popovertarget="menu" popovertargetaction="hide" s="button">Close</button></li></ul>`)).found.map((f) => f[3])).toEqual([
      "the menu button still shows from md, where the menu is already a row of links",
    ]);
  });
});
