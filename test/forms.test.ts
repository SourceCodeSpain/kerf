import { describe, expect, test } from "vitest";
import { compile, generatePalettes, resolveTheme, contrastRatio, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string, path = "page.html", cfg: KerfConfig = config) => {
  const r = compile(cfg, [{ path, source }]);
  return { ...r, html: r.files[0]?.html ?? "", messages: r.diagnostics.map((d) => `${d.line}: ${d.message}`) };
};

describe("labels", () => {
  test("every way of labelling a field passes", () => {
    const r = one(
      [
        `<label>Name <input name="n"></label>`,
        `<label for="e">Email</label><input id="e" type="email" autocomplete="email">`,
        `<input id="late"><label for="late">After the field</label>`,
        `<input aria-label="Search" type="search">`,
        `<span id="l">Notes</span><textarea aria-labelledby="l"></textarea>`,
        `<select title="Country"><option>UK</option></select>`,
        `<input type="hidden" name="t"><input type="submit" value="Send" s="button">`,
        `<label><input type="checkbox"> Remember me</label>`,
      ].join("\n"),
    );
    expect(r.messages).toEqual([]);
  });

  test("a field without one is an error; a placeholder doesn't count", () => {
    const r = one(`<form>\n<input type="email" placeholder="Email" autocomplete="email">\n<select id="c"></select>\n<label for="other">x</label><input id="other"><textarea></textarea>\n</form>`);
    expect(r.diagnostics.map((d) => [d.line, d.rule, d.message, d.suggestion])).toEqual([
      [2, "forms", `<input type="email"> has no label (a placeholder isn't a label: it disappears as you type)`, "<label> around it, or an id and <label for>"],
      [3, "forms", "<select> has no label", `<label for="c">…</label>`],
      [4, "forms", "<textarea> has no label", "<label> around it, or an id and <label for>"],
    ]);
    expect(r.ok).toBe(false);
  });

  test("aria-invalid without a message is a warning", () => {
    const r = one(`<label>Email <input aria-invalid="true"></label>\n<label>Name <input aria-invalid="true" aria-describedby="m"></label><p id="m">Required</p>`);
    expect(r.diagnostics.map((d) => [d.line, d.severity, d.message])).toEqual([[1, "warning", "<input> is aria-invalid but doesn't say why"]]);
    expect(r.ok).toBe(true);
  });

  test("templates: JSX htmlFor and handlers, components, spreads, dynamic ids", () => {
    expect(
      one(`const F = () => (<form>\n<label htmlFor="e">Email</label>\n<input id="e" onChange={(e) => set(e.target.value)} />\n<Input />\n<input {...rest} />\n</form>);`, "F.jsx").messages,
    ).toEqual([]);
    expect(one(`const F = () => <input onChange={go} />;`, "F.jsx").messages).toEqual(["1: <input> has no label"]);
    expect(one(`<label for="<?= $id ?>">A</label><input id="<?= $id ?>">`, "f.php").messages).toEqual([]);
    expect(one(`<template><label :for="id">A</label><input :id="id"></template>`, "F.vue").messages).toEqual([]);
  });
});

describe("field styles", () => {
  test("only when a page has fields", () => {
    expect(one(`<p>x</p>`).css).not.toContain("::placeholder");
    const { css } = one(`<label>A <input></label>`);
    expect(css).toContain("min-height: 2.75rem;"); // the 44px tap target
    expect(css).toContain("border: 1px solid var(--k-border-field);");
    expect(css).toContain(":where(input, textarea)::placeholder {\n  color: var(--k-text-muted);\n  opacity: 1;\n}");
    expect(css).toContain(":where(input, select, textarea):focus-visible {\n  outline: 2px solid var(--k-accent);");
    expect(css).toContain('[aria-invalid="true"] {\n  border-color: var(--k-text-danger);\n  box-shadow: inset 0 0 0 1px var(--k-text-danger);');
    expect(css).toContain("accent-color: var(--k-accent);");
  });

  test("fields in a component file count too (dev server and build merge usage)", () => {
    expect(one(`export const F = () => <label>A <input /></label>;`, "F.tsx").css).toContain("::placeholder");
  });
});

describe("theme", () => {
  test("field edges and danger text pass on every surface, for every hue", () => {
    for (let hue = 0; hue < 360; hue += 15) {
      const theme = resolveTheme({ brand: { hue } });
      for (const s of ["surface", "surface-raised"]) {
        for (const mode of ["light", "dark"] as const) {
          const bg = theme.roles[s]![mode].oklch;
          expect(contrastRatio(theme.roles["border-field"]![mode].oklch, bg), `${hue} ${s} ${mode}`).toBeGreaterThanOrEqual(3);
          expect(contrastRatio(theme.roles["text-danger"]![mode].oklch, bg), `${hue} ${s} ${mode}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    expect(generatePalettes({ hue: 250 }).danger).toBeDefined();
  });

  test("a weak field border is a config error at 3:1", () => {
    const r = compile({ brand: { hue: 250 }, color: { "border-field": "neutral.200" } }, []);
    expect(r.diagnostics[0]?.message).toMatch(/^border-field on surface — contrast .*needs 3:1$/);
  });
});

describe("images", () => {
  test("media never overflows its container", () => {
    const { css } = one(`<img src="a.png" alt="">`);
    expect(css).toContain(":where(img, video) {\n  max-width: 100%;\n  height: auto;\n}");
    expect(css).toContain(":where(svg, canvas) {\n  max-width: 100%;\n}");
    expect(css).toContain(":where(figure) {\n  margin-inline: 0;\n}");
  });

  test("an iframe has no browser border, and a border word still adds one", () => {
    const { css } = one(`<iframe src="/a" title="A map" s="border-border"></iframe>`);
    expect(css).toContain(":where(iframe) {\n  max-width: 100%;\n  border: 0;\n}");
    // Zero specificity: the word's rule wins, wherever it is in the file.
    expect(css).toMatch(/\.k-border-border \{\n  border: 1px solid var\(--k-border\);\n\}/);
  });
});

test("interactive components are at least the tap target, so an icon-only button is too", async () => {
  const { compile } = await import("../src/index.js");
  const { css } = compile({ brand: { hue: 250 } }, [{ path: "a.html", source: `<button s="button" aria-label="Close"><svg aria-hidden="true"></svg></button>` }]);
  expect(css).toMatch(/\.k-button \{[^}]*min-height: 2\.75rem;[^}]*min-width: 2\.75rem;/);
});
