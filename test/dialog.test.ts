import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string) => {
  const r = compile(config, [{ path: "page.html", source }]);
  return { ...r, found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message]) };
};

describe("dialog", () => {
  const good = `<dialog id="d" aria-labelledby="t" s="stack 16"><h2 id="t">Delete?</h2><form method="dialog"><button s="button">Close</button></form></dialog>`;

  test("a named dialog with a close button passes, and gets a panel and backdrop", () => {
    const r = one(good);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(":where(dialog) {");
    expect(r.css).toContain("box-shadow: var(--k-shadow-3)");
    expect(r.css).toContain(":where(dialog)::backdrop {");
    // stack 16 on it mustn't show it while closed, or stop it being centred inside a stack.
    expect(r.css).toContain("dialog:not([open]) {\n  display: none !important;\n}");
    expect(r.css).toContain("dialog:modal {\n  margin: auto;\n}");
    expect(one(`<p>x</p>`).css).not.toContain("dialog");
  });

  test("a dialog needs a name", () => {
    expect(one(`<dialog><form method="dialog"><button s="button">Close</button></form></dialog>`).found).toEqual([
      [1, "dialogs", "error", "<dialog> has no name: a screen reader announces it when it opens"],
    ]);
  });

  test("a dialog with no close button is a warning", () => {
    expect(one(`<dialog aria-label="Help"><p>Hi</p></dialog>`).found).toEqual([
      [1, "dialogs", "warning", "<dialog> has no close button: Escape works, but touch and mouse users need one"],
    ]);
    expect(one(`<dialog id="d" aria-label="Help"><button command="close" commandfor="d" s="button">Close</button></dialog>`).found).toEqual([]);
    expect(one(`<dialog aria-label="Help"><form><button formmethod="dialog" s="button">OK</button></form></dialog>`).found).toEqual([]);
  });

  test("its content is checked on its own surface, not the section it sits in", () => {
    // fg-text-muted on accent fails, but the dialog's panel is the surface.
    const r = one(`<section s="bg-accent on-accent"><dialog aria-label="x"><p s="text-muted">Hi</p><form method="dialog"><button s="button">Close</button></form></dialog></section>`);
    expect(r.found).toEqual([]);
  });
});

describe("dialog colours", () => {
  test("a dialog's own background is used for its content", () => {
    const r = compile(config, [{ path: "p.html", source: `<dialog aria-label="x" s="bg-accent"><p>Hi</p><form method="dialog"><button s="button">Close</button></form></dialog>` }]);
    expect(r.diagnostics.map((d) => d.message)).toEqual([expect.stringContaining("fg:text on bg:accent")]);
  });
});
