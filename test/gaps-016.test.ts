import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";
import { axeFindings, ignoredFindings, type PageReport } from "../src/studio/merge.js";

const config: KerfConfig = { brand: { hue: 250 } };
const page = (body: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body><main><h1>T</h1>${body}</main></body></html>`;
const run = (source: string, cfg: KerfConfig = config, path = "page.html", options = {}) =>
  compile(cfg, [{ path, source }], "kerf.config.js", [], options);
const rules = (r: ReturnType<typeof run>) => r.diagnostics.map((d) => d.rule);

describe("kerf-ignore in markup", () => {
  const bad = `<p s="text-muted bg-accent">low</p>`;

  test("the check it names is left out for the element and what's in it, and kept on record", () => {
    expect(rules(run(page(`<div>${bad}</div>`)))).toContain("contrast");
    const r = run(page(`<div kerf-ignore="contrast: brand colours from the client">${bad}</div>`));
    expect(rules(r)).not.toContain("contrast");
    expect(r.ok).toBe(true);
    expect(r.ignored).toEqual([{ file: "page.html", line: 1, rules: ["contrast"], reason: "brand colours from the client", count: 1 }]);
    // A normal build leaves the attribute out; Studio's keeps it for the browser checks.
    expect(r.files[0]!.html).not.toContain("kerf-ignore");
    expect(run(page(`<div kerf-ignore="contrast: x">${bad}</div>`), config, "page.html", { sourceAttrs: true }).files[0]!.html).toContain('kerf-ignore="contrast: x"');
  });

  test("other checks still run inside it, and outside it nothing changes", () => {
    const r = run(page(`<div kerf-ignore="contrast: embed"><img src="a.png">${bad}</div>${bad}`));
    expect(rules(r)).toContain("names");
    expect(r.diagnostics.filter((d) => d.rule === "contrast")).toHaveLength(1);
  });

  test("it names several checks, separated by commas", () => {
    const r = run(page(`<div kerf-ignore="contrast, names: a widget we don't control"><img src="a.png">${bad}</div>`));
    expect(rules(r)).not.toContain("contrast");
    expect(rules(r)).not.toContain("names");
    expect(r.ignored[0]!.count).toBe(2);
  });

  test("without a reason, with an unknown check, or with nothing to ignore, it warns", () => {
    const none = run(page(`<div kerf-ignore="contrast">${bad}</div>`));
    expect(rules(none)).toContain("contrast");
    expect(none.diagnostics.find((d) => d.message.includes("gives no reason"))?.severity).toBe("warning");
    const typo = run(page(`<div kerf-ignore="contrst: x">${bad}</div>`));
    expect(typo.diagnostics.find((d) => d.message.includes("isn't a check"))?.message).toContain("did you mean contrast?");
    expect(run(page(`<div kerf-ignore="syntax: x"><p s="pad 13">a</p></div>`)).diagnostics.some((d) => d.message.includes("isn't a check"))).toBe(true);
    const unused = run(page(`<div kerf-ignore="contrast: old">fine</div>`));
    expect(unused.diagnostics.find((d) => d.message.includes("ignores nothing here"))?.severity).toBe("warning");
  });

  test("in Studio, axe's findings inside it are left out for the same check, and it is listed for review", () => {
    const report: PageReport = {
      url: "/",
      files: ["page.html"],
      violations: [{ id: "color-contrast", help: "contrast", nodes: [{ target: ["p"], html: "<p>", src: "page.html:1", ignore: ["contrast: embed"] }, { target: ["b"], html: "<b>", src: "page.html:1" }] }],
      incomplete: [],
    };
    expect(axeFindings(report, []).map((f) => f.html)).toEqual(["<b>"]);
    const listed = ignoredFindings([{ file: "page.html", line: 3, rules: ["contrast"], reason: "embed", count: 2 }], ["page.html"]);
    expect(listed[0]).toMatchObject({ severity: "review", rule: "ignored", line: 3 });
    expect(listed[0]!.message).toContain("embed");
  });
});

describe("class names made at runtime", () => {
  test("keep writes their CSS, with or without the k-", () => {
    const r = run(page(`<p>a</p>`), { ...config, keep: ["k-fg-text-success", "pad-16"] });
    expect(r.css).toContain(".k-fg-text-success");
    expect(r.css).toContain(".k-pad-16");
    expect(r.ok).toBe(true);
  });

  test("a name in keep that isn't one is a config error", () => {
    const r = run(page(`<p>a</p>`), { ...config, keep: ["pad-13"] });
    expect(r.diagnostics.find((d) => d.message.startsWith("keep"))?.rule).toBe("config");
    expect(r.ok).toBe(false);
  });

  test("a k- name put together in code gets a warning; whole names don't", () => {
    const built = run(page(`<script>el.className = "k-text-" + status;</script>`));
    expect(built.diagnostics.find((d) => d.rule === "classes")?.message).toContain('"k-text-…"');
    expect(run(page("<script>el.className = `k-text-${status}`;</script>")).diagnostics.some((d) => d.rule === "classes")).toBe(true);
    expect(run(`<p class="k-text-<?= $status ?>">a</p>`, config, "page.php").diagnostics.some((d) => d.rule === "classes")).toBe(true);
    expect(run(page(`<script>el.classList.toggle("k-hide");</script>`)).diagnostics.some((d) => d.rule === "classes")).toBe(false);
  });
});

describe("cascade layers", () => {
  test("off by default", () => {
    expect(run(page(`<p s="pad 16">a</p>`)).css).not.toContain("@layer");
  });

  test("layer: true puts base, components and utilities in layers, in that order", () => {
    const css = run(page(`<button s="button">b</button><p s="pad 16">a</p>`), { ...config, layer: true }).css;
    expect(css.startsWith("@layer kerf.base, kerf.components, kerf.utilities;")).toBe(true);
    const [b, c, u] = ["@layer kerf.base {", "@layer kerf.components {", "@layer kerf.utilities {"].map((h) => css.indexOf(h)) as [number, number, number];
    expect(b).toBeGreaterThan(0);
    expect(c).toBeGreaterThan(b);
    expect(u).toBeGreaterThan(c);
    expect(css.slice(c, u)).toContain(".k-button");
    expect(css.slice(u)).toContain(".k-pad-16");
  });

  test("a name of your own, and fonts stay outside", () => {
    const cfg: KerfConfig = { ...config, layer: "vendor.kerf", fonts: { inter: { family: "Inter", files: [{ src: "/inter.woff2" }] } } as KerfConfig["fonts"] };
    const css = run(page(`<p s="font inter">a</p>`), cfg).css;
    expect(css).toContain("@layer vendor.kerf.base, vendor.kerf.components, vendor.kerf.utilities;");
    expect(css.indexOf("@font-face")).toBeLessThan(css.indexOf("@layer vendor.kerf.base {"));
  });

  test("a name that isn't one is a config error", () => {
    expect(run(page(`<p>a</p>`), { ...config, layer: "1 bad" }).ok).toBe(false);
  });
});
