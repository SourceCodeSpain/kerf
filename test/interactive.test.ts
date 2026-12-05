import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const found = (source: string, rule: string, path = "page.html") =>
  compile(config, [{ path, source }])
    .diagnostics.filter((d) => d.rule === rule)
    .map((d) => [d.line, d.severity, d.message, d.suggestion]);

describe("commands: buttons that open things without JavaScript", () => {
  test("working popovers and dialogs pass", () => {
    const src = [
      `<button popovertarget="p">Open</button><button popovertarget="p" popovertargetaction="hide">Close</button><div id="p" popover>Hi</div>`,
      `<button command="show-modal" commandfor="d">Open</button>`,
      `<dialog id="d" aria-label="Help"><button command="close" commandfor="d">Close</button></dialog>`,
      `<button command="toggle-popover" commandfor="p">Toggle</button><button command="--spin" commandfor="p">Spin</button>`,
    ].join("\n");
    expect(found(src, "commands")).toEqual([]);
  });

  test("popovertarget at something without popover", () => {
    expect(found(`<button popovertarget="m">Menu</button>\n<ul id="m"></ul>`, "commands")).toEqual([
      [1, "error", `popovertarget="m" opens <ul id="m">, which has no popover attribute: the button does nothing`, `popover on <ul id="m">`],
    ]);
  });

  test("a mistyped popovertargetaction or command", () => {
    expect(found(`<button popovertarget="p" popovertargetaction="close">x</button><div id="p" popover></div>`, "commands")).toEqual([
      [1, "error", `popovertargetaction="close" isn't one: toggle, show or hide`, `popovertargetaction="hide"`],
    ]);
    expect(found(`<button command="show-model" commandfor="d">Open</button><dialog id="d" aria-label="x"></dialog>`, "commands").map((d) => d[3])).toEqual([`command="show-modal"`]);
  });

  test("command and commandfor need each other", () => {
    expect(found(`<dialog id="d" aria-label="x"><button command="close">Close</button></dialog>`, "commands")).toEqual([
      [1, "error", `command="close" needs commandfor: the id of what it acts on`, `commandfor="<its id>"`],
    ]);
    expect(found(`<button commandfor="d">Open</button><dialog id="d" aria-label="x"></dialog>`, "commands").map((d) => d[2])).toEqual([`commandfor="d" needs a command`]);
  });

  test("the wrong kind of target", () => {
    expect(found(`<button command="show-modal" commandfor="p">Open</button>\n<div id="p" popover></div>`, "commands")).toEqual([
      [1, "error", `command="show-modal" works on a <dialog>, and #p is a <div>`, `command="show-popover"`],
    ]);
    expect(found(`<button command="toggle-popover" commandfor="d">Open</button><dialog id="d" aria-label="x"></dialog>`, "commands").map((d) => d[3])).toEqual([`command="show-modal"`]);
  });

  test("template code and components are left alone", () => {
    expect(found(`<button popovertarget="<?= $id ?>">x</button><button command="<?= $c ?>" commandfor="d">y</button>`, "commands", "page.php")).toEqual([]);
    expect(found(`export const A = () => <><button popovertarget="m">x</button><Menu id="m" /></>;`, "commands", "a.jsx")).toEqual([]);
  });
});

describe("tabs", () => {
  const page = (body: string, head = `<script src="/kerf.js" defer></script>`) => `<!doctype html><html lang="en"><head><title>T</title>${head}</head><body>\n${body}\n</body></html>`;
  const tabs = `<div s="tabs"><div aria-label="Plans"><button>Monthly</button><button>Yearly</button></div><section>a</section><section>b</section></div>`;

  test("a row of named buttons and a panel for each passes, and the CSS has the tab styles", () => {
    expect(found(page(tabs), "tabs")).toEqual([]);
    const { css } = compile(config, [{ path: "page.html", source: page(tabs) }]);
    expect(css).toContain(".k-tabs > [role=\"tablist\"]");
    expect(compile(config, [{ path: "page.html", source: page("<p>x</p>") }]).css).not.toContain("tablist");
  });

  test("the shape: buttons first, a panel for each", () => {
    expect(found(page(`<div s="tabs"><section>a</section><section>b</section></div>`), "tabs").map((d) => d[2])).toEqual(["tabs needs a row of buttons first, then a panel for each"]);
    expect(found(page(`<div s="tabs"><div aria-label="P"><button>A</button><button>B</button></div><section>a</section></div>`), "tabs").map((d) => [d[2], d[3]])).toEqual([
      ["tabs has 2 buttons and 1 panel: each button shows one panel", "a panel for each button, after the row of buttons"],
    ]);
  });

  test("an unnamed row of tabs is a warning", () => {
    expect(found(page(`<div s="tabs"><div><button>A</button></div><section>a</section></div>`), "tabs").map((d) => [d[1], d[2]])).toEqual([
      ["warning", "the row of tabs has no name: a screen reader announces it as just a tab list"],
    ]);
  });

  test("a page with tabs loads kerf.js, or a module script that may import it", () => {
    expect(found(page(tabs, ""), "tabs").map((d) => [d[0], d[2]])).toEqual([[1, "this page has tabs but doesn't load kerf.js: without it the buttons stay hidden and every panel shows"]]);
    expect(found(page(tabs, `<script type="module" src="/main.js"></script>`), "tabs")).toEqual([]);
    // A partial or component can't know: the page that includes it is checked.
    expect(found(tabs, "tabs", "_partials/plans.html")).toEqual([]);
  });

  test("tabs filled in by template code are left alone", () => {
    expect(found(`<div s="tabs"><div aria-label="P"><?php foreach ($plans as $p): ?><button><?= $p ?></button><?php endforeach ?></div><section>a</section></div>`, "tabs", "page.php")).toEqual([]);
  });

  test("tabs can't change by breakpoint", () => {
    const r = compile(config, [{ path: "a.html", source: `<div s="md:tabs"></div>` }]);
    expect(r.diagnostics.map((d) => d.message)).toContain("md:tabs — tabs can't change by breakpoint");
  });

  test("hidden hides an element with a layout, so only the open panel shows", () => {
    const { css } = compile(config, [{ path: "a.html", source: `<section hidden s="stack 8">x</section>` }]);
    expect(css).toContain(`[hidden]:not([hidden="until-found"]) {\n  display: none !important;\n}`);
  });
});
