import { describe, expect, test } from "vitest";
import { buildSystem, compile, formatDiagnostics, parseS, type KerfConfig } from "../src/index.js";
import { fontStack } from "../src/compiler/css.js";

const config: KerfConfig = { brand: { hue: 250 } };
const one = (source: string, cfg: KerfConfig = config) => {
  const r = compile(cfg, [{ path: "page.html", source }]);
  return { ...r, html: r.files[0]?.html ?? "" };
};
const sys = buildSystem(config).system!;

describe("parseS", () => {
  test("components, variants and every utility kind", () => {
    const { items, problems } = parseS("button primary pad-x 24 stack 8 lg semibold text-muted bg-accent border-border", sys);
    expect(problems).toEqual([]);
    expect(items).toEqual([
      { kind: "component", name: "button", variants: ["primary"] },
      { kind: "atom", atom: { prop: "pad-x", value: 24 } },
      { kind: "atom", atom: { prop: "stack", value: 8 } },
      { kind: "atom", atom: { prop: "text", value: "lg" } },
      { kind: "atom", atom: { prop: "weight", value: "semibold" } },
      { kind: "atom", atom: { prop: "fg", value: "text-muted" } },
      { kind: "atom", atom: { prop: "bg", value: "accent" } },
      { kind: "atom", atom: { prop: "border", value: "border" } },
    ]);
  });

  test("variants only bind straight after their component", () => {
    expect(parseS("pad 8 primary", sys).problems[0]?.message).toBe('unknown "primary"');
  });

  test("problems: off-scale, missing value, stray number, typos, prototype names", () => {
    const msg = (s: string) => parseS(s, sys).problems.map((p) => [p.message, p.suggestion]);
    expect(msg("pad 13")).toEqual([["pad 13 — not in space scale", "nearest: 12 or 16"]]);
    expect(msg("pad 100")).toEqual([["pad 100 — not in space scale", "nearest: 64"]]);
    expect(msg("gap")[0]![0]).toMatch(/^gap needs a value from the space scale/);
    expect(msg("16")[0]![0]).toMatch(/^16 — a number needs a property/);
    expect(msg("buton")).toEqual([['unknown "buton"', "button"]]);
    expect(msg("bg-acent")).toEqual([['bg "acent" — not a colour role', "accent"]]);
    expect(msg("constructor")[0]![0]).toBe('unknown "constructor"');
    expect(msg("bg-toString")[0]![0]).toBe('bg "toString" — not a colour role');
  });
});

describe("rewriting markup", () => {
  test("s= becomes class=, and the rest is untouched", () => {
    const src = `<div class="x"\n     s="button primary">a</div><p s='pad 16'>b</p><!-- <p s="pad 99"> --><i s=sm>c</i>`;
    expect(one(src).html).toBe(
      `<div class="x k-button k-button--primary">a</div><p class="k-pad-16">b</p><!-- <p s="pad 99"> --><i class="k-text-sm">c</i>`,
    );
  });

  test("repeating the same item is harmless and doesn't repeat the class", () => {
    const r = one(`<p s="on-accent bg-accent on-accent">x</p>`);
    expect(r.html).toBe(`<p class="k-fg-on-accent k-bg-accent">x</p>`);
    expect(r.diagnostics).toEqual([]);
  });

  test("an s= with nothing valid is removed, along with its leading space", () => {
    expect(one(`<p id="a" s="nope">x</p>`).html).toBe(`<p id="a">x</p>`);
  });

  test("full documents and <template> content are handled", () => {
    const r = one(`<!doctype html><html><head></head><body><template><b s="bold">x</b></template></body></html>`);
    expect(r.html).toContain(`<b class="k-weight-bold">`);
    expect(r.css).toContain(".k-weight-bold");
  });

  test("existing class values are escaped, not broken", () => {
    expect(one(`<p class="a&amp;b" s="pad 8">x</p>`).html).toBe(`<p class="a&amp;b k-pad-8">x</p>`);
  });
});

describe("diagnostics from markup", () => {
  test("point at the line of the s= attribute, in the brief's format", () => {
    const r = one(`<main>\n  <p>ok</p>\n  <div s="pad 13">x</div>\n</main>`);
    expect(formatDiagnostics(r.diagnostics)).toBe("✗ page.html:3  pad 13 — not in space scale → nearest: 12 or 16");
    expect(r.ok).toBe(false);
  });

  test("duplicate props and two components on one element", () => {
    const r = one(`<p s="pad 8 pad 16">a</p>\n<p s="button card">b</p>`);
    expect(r.diagnostics.map((d) => [d.line, d.message])).toEqual([
      [1, "pad set twice (8 and 16)"],
      [2, "one component per element, found button and card"],
    ]);
  });

  test("hand-written k- classes are checked too", () => {
    const r = one(`<p class="k-pad-13 k-pdd-16">a</p>\n<p class="k-button--primary">b</p>`);
    expect(r.diagnostics.map((d) => [d.line, d.message, d.suggestion])).toEqual([
      [1, 'class "k-pad-13": pad 13 — not in space scale', "nearest: 12 or 16"],
      [1, 'unknown class "k-pdd-16"', "k-pad-16"],
      [2, '"k-button--primary" without "k-button"', 'class="k-button k-button--primary"'],
    ]);
  });
});

describe("contrast through the tree", () => {
  test("text inherits the nearest background (the brief's example)", () => {
    const r = one(`<div s="bg-accent">\n  <p s="text-muted">a</p>\n  <p s="on-accent">b</p>\n</div>`);
    const lines = r.diagnostics.map((d) => `${d.line}: ${d.message} → ${d.suggestion}`);
    expect(lines).toEqual([
      expect.stringMatching(/^1: fg:text on bg:accent — contrast \d\.\d:1, needs 4\.5:1 → on-accent$/),
      expect.stringMatching(/^2: fg:text-muted on bg:accent — contrast \d\.\d:1, needs 4\.5:1 → on-accent$/),
    ]);
  });

  test("a component with its own background is fine anywhere; its config check isn't repeated", () => {
    expect(one(`<div s="bg-accent on-accent"><a s="button">x</a><a s="button primary">y</a></div>`).diagnostics).toEqual([]);
  });

  test("large text gets the lower threshold", () => {
    const cfg: KerfConfig = { brand: { hue: 250 }, color: { subtle: "neutral.500" } };
    // neutral.500 on the surfaces is 3.3:1 (light) and 4.4:1 (dark): fails body text, passes large.
    expect(one(`<p s="subtle">x</p>`, cfg).diagnostics.some((d) => d.line === 1 && d.rule === "contrast")).toBe(true);
    expect(one(`<h1 s="2xl subtle">x</h1>`, cfg).diagnostics.filter((d) => d.file === "page.html")).toEqual([]);
  });
});

describe("links", () => {
  test("plain links take the text-link role in CSS", () => {
    const { css } = one(`<a href="/">x</a>`);
    expect(css).toContain(":where(a[href]) {\n  color: var(--k-text-link);\n}");
    expect(css).toContain("--k-text-link:");
  });

  test("plain links on a non-surface background are checked", () => {
    const r = one(`<div s="bg-accent on-accent">\n  <a href="/">x</a>\n  <a href="/" s="on-accent">y</a>\n  <a href="/" s="button">z</a>\n</div>`);
    expect(r.diagnostics.map((d) => [d.line, d.message.replace(/\d\.\d:1/, "N")])).toEqual([
      [2, "fg:text-link on bg:accent — contrast N, needs 4.5:1"],
    ]);
    expect(r.diagnostics[0]!.suggestion).toBe("on-accent");
  });

  test("links on the page surfaces pass for every hue (checked once, in config)", () => {
    for (let hue = 0; hue < 360; hue += 10) {
      expect(one(`<a href="/">x</a><div s="card"><a href="/">y</a></div>`, { brand: { hue } }).diagnostics).toEqual([]);
    }
  });
});

describe("words that take no number or need a colour", () => {
  test("round takes no number", () => {
    const d = one(`<div s="round 8">x</div>`).diagnostics;
    expect(d.map((x) => [x.message, x.suggestion])).toEqual([
      ["round 8 — round takes no number: the corner radius is brand.radius in the config", "round, or round full for a circle"],
    ]);
  });

  test("words from other frameworks without a Kerf word name their CSS, not a lookalike", () => {
    const d = one(`<p s="text-justify lowercase text-left md:text-right">x</p>`).diagnostics;
    expect(d.map((x) => [x.message, x.suggestion])).toEqual([
      ['unknown "text-justify" — no Kerf word for this: write it in your own CSS (text-align: justify)', undefined],
      ['unknown "lowercase" — no Kerf word for this: write it in your own CSS (text-transform: lowercase)', undefined],
      ['unknown "text-left" — Kerf follows the reading direction (start is left in English)', "text-start"],
      ['unknown "md:text-right" — Kerf follows the reading direction (start is left in English)', "md:text-end"],
    ]);
  });

  test("a bare border role asks for border-<role>", () => {
    const d = one(`<div s="border">x</div>`).diagnostics;
    expect(d.map((x) => x.suggestion)).toEqual(["border-border"]);
    expect(d[0]?.message).toContain("a border needs its colour");
  });

  test("shadow alpha is rounded", () => {
    const shadows = one(`<div s="shadow 2">x</div>`).css.split("\n").filter((l) => l.includes("--k-shadow-"));
    expect(shadows.length).toBeGreaterThan(0);
    for (const l of shadows) expect(l).not.toMatch(/\/ \d\.\d{3,}/);
  });
});

describe("text and flex words", () => {
  test("text-start|center|end, truncate, clamp, italic, uppercase, grow, no-shrink", () => {
    const r = one(`<div s="row 8"><p s="grow truncate italic md:text-center">a</p><span s="no-shrink uppercase sm">b</span><p s="clamp 3 text-align end">c</p></div>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.html).toContain(`class="k-grow k-truncate k-italic k-md-text-align-center"`);
    expect(r.html).toContain(`class="k-no-shrink k-uppercase k-text-sm"`);
    expect(r.html).toContain(`class="k-clamp-3 k-text-align-end"`);
    expect(r.css).toContain(".k-grow {\n  flex: 1 1 0;\n}");
    expect(r.css).toContain(".k-no-shrink {\n  flex-shrink: 0;\n}");
    expect(r.css).toContain("text-overflow: ellipsis");
    expect(r.css).toContain("-webkit-line-clamp: 3;");
    expect(r.css).toContain("text-align: center");
    expect(r.css).toContain("font-style: italic");
    expect(r.css).toContain("text-transform: uppercase");
  });

  test("clamp takes 1 to 10 lines; hover: can't take them", () => {
    const d = one(`<p s="clamp 11">a</p><p s="clamp">b</p><p s="hover:italic">c</p>`).diagnostics;
    expect(d.map((x) => x.message)).toEqual([
      "clamp needs a number of lines, 1 to 10 (got 11)",
      "clamp needs a number of lines, 1 to 10",
      expect.stringContaining("hover: changes colours, corners and shadows only"),
    ]);
  });

  test("they work in recipes and as hand-written classes", () => {
    const r = one(`<a href="/" s="tag">x</a><p class="k-text-align-center k-clamp-2">y</p>`, {
      brand: { hue: 250 },
      components: { tag: { base: { uppercase: true, "text-align": "center", truncate: true, clamp: 2, grow: true, "no-shrink": true, italic: true } } },
    });
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toMatch(/\.k-tag \{[^}]*text-transform: uppercase;[^}]*\}/);
  });
});

describe("layout flags: screen and center", () => {
  test("take no value, become k-screen / k-center, and work as hand-written classes", () => {
    const r = one(`<!doctype html><body s="screen center">\n<main class="k-center">x</main>\n<p s="screen 16">y</p>\n</body>`);
    expect(r.html).toContain(`<body class="k-screen k-center">`);
    expect(r.diagnostics.map((d) => [d.line, d.message])).toEqual([
      [3, "16 — a number needs a property before it (pad, pad-x, pad-y, pad-t, pad-b, gap, stack, row, gap-x, gap-y, top, bottom, start, end, scroll-pad-t, max, height, min-height, grid, span, col-start, row-span, clamp, shadow, size, fit, delay, duration)"],
    ]);
    expect(r.css).toContain(".k-screen {\n  min-height: 100vh;\n  min-height: 100dvh;\n}");
    expect(r.css).toContain(".k-center {\n  display: grid;\n  place-items: center;\n}");
    expect(parseS("centre", sys).problems[0]?.suggestion).toBe("center");
  });

  test("usable in component recipes; false means not applied", () => {
    const r = one(`<div s="hero">x</div>`, {
      brand: { hue: 250 },
      components: { hero: { base: { screen: true, center: false, pad: 32 } } },
    });
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toMatch(/\.k-hero \{\n {2}min-height: 100vh;\n {2}min-height: 100dvh;\n {2}padding: 2rem;\n\}/);
  });

  test("the base layer removes the body margin so screen doesn't scroll", () => {
    expect(one(`<p>x</p>`).css).toMatch(/:where\(body\) \{\n {2}margin: 0;/);
  });
});

describe("text scale", () => {
  const wide = buildSystem({ brand: { hue: 250 }, text: { steps: ["sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl"] } }).system!;

  test("line height and letter spacing tighten as text grows", () => {
    const step = (n: string) => wide.text.get(n)!;
    expect([step("base").lineHeight, step("base").tracking]).toEqual([1.5, 0]);
    expect([step("2xl").lineHeight, step("2xl").tracking]).toEqual([1.25, -0.01]);
    expect([step("3xl").lineHeight, step("3xl").tracking]).toEqual([1.1, -0.02]); // 39px
    expect([step("4xl").lineHeight, step("4xl").tracking]).toEqual([1, -0.03]); // 48.8px
    expect([step("6xl").lineHeight, step("6xl").tracking]).toEqual([1, -0.03]);
  });

  test("display steps get letter-spacing in CSS; body steps don't", () => {
    const { css } = one(`<h1 s="3xl">a</h1><p s="sm">b</p>`);
    expect(css).toMatch(/\.k-text-3xl \{\n {2}font-size: 2\.4413rem;\n {2}line-height: 1\.1;\n {2}letter-spacing: -0\.02em;\n\}/);
    expect(css).toMatch(/\.k-text-sm \{\n {2}font-size: 0\.8rem;\n {2}line-height: 1\.5;\n\}/);
  });

  test("fixed sizes unless mobileRatio is set", () => {
    expect(one(`<h1 s="3xl">a</h1>`).css).not.toContain("clamp(");
  });

  test("mobileRatio makes steps above base fluid between 360px and 1280px", () => {
    const fluid: KerfConfig = { brand: { hue: 250 }, text: { mobileRatio: 1.2 } };
    const { css } = one(`<h1 s="3xl">a</h1><p s="base">b</p><small s="sm">c</small>`, fluid);
    // 3xl: 16·1.2⁴ = 33.18px at 360px → 16·1.25⁴ = 39.06px at 1280px.
    expect(css).toContain("font-size: clamp(2.0737rem, 1.9299rem + 0.6391vw, 2.4413rem)");
    expect(css).toMatch(/\.k-text-base \{\n {2}font-size: 1rem;/);
    expect(css).toMatch(/\.k-text-sm \{\n {2}font-size: 0\.8rem;/);
  });

  test("checks use the mobile size: large text on desktop may not be large on a phone", () => {
    const color = { subtle: "neutral.500" }; // 3.3:1 light: passes only as large text
    const fixed = one(`<h2 s="xl subtle">a</h2>`, { brand: { hue: 250 }, color });
    expect(fixed.diagnostics).toEqual([]); // xl = 25px ≥ 24px: large
    const fluid = one(`<h2 s="xl subtle">a</h2>`, { brand: { hue: 250 }, color, text: { mobileRatio: 1.2 } });
    expect(fluid.diagnostics[0]?.message).toMatch(/^fg:subtle on bg:surface .*needs 4\.5:1$/); // 23.04px on phones
  });
});

describe("brand.font", () => {
  test("one family gets a fallback stack; a full stack is used as written", () => {
    expect(fontStack()).toMatch(/^system-ui/);
    expect(fontStack("Inter")).toMatch(/^Inter, system-ui/);
    expect(fontStack("IBM Plex Sans")).toMatch(/^"IBM Plex Sans", system-ui/);
    expect(fontStack(`ui-monospace, "SF Mono", monospace`)).toBe(`ui-monospace, "SF Mono", monospace`);
  });
});

describe("component recipes in config", () => {
  test("bad values, tap targets and hover states are reported against the config", () => {
    const r = compile(
      {
        brand: { hue: 250 },
        color: { "chip-bg": "neutral.200", "chip-text": "neutral.700" },
        components: {
          chip: { interactive: true, base: { "pad-y": 12, bg: "chip-bg", fg: "chip-text" } },
          tiny: { interactive: true, base: { "pad-y": 4, text: "sm", border: "border" } },
          bad: { base: { pad: 13, text: "huge" } },
          accent: { base: { pad: 8 } },
        },
      },
      [],
    );
    const lines = formatDiagnostics(r.diagnostics).split("\n");
    expect(lines).toContain(
      "✗ kerf.config.js  chip: hover (chip-bg +1 shade = neutral.300), light — fg:chip-text contrast 4.2:1, needs 4.5:1",
    );
    expect(lines).toContain(
      "✗ kerf.config.js  chip: active (chip-bg +2 shades = neutral.600), dark — fg:chip-text contrast 3.1:1, needs 4.5:1",
    );
    expect(lines).toContain("✗ kerf.config.js  tiny — tap target 29.2px tall, needs 44px → try pad-y 12");
    expect(lines).toContain("✗ kerf.config.js  components.bad.base: pad 13 — not in space scale → nearest: 12 or 16");
    expect(lines.some((l) => l.includes('components.accent — "accent" can\'t be a component name'))).toBe(true);
    expect(r.files).toEqual([]);
  });

  test("unknown keys, breakpoints, hover: and s=-only words in a recipe are errors", () => {
    const r = compile(
      {
        brand: { hue: 250 },
        components: {
          chip: {
            base: { pad: 8, bogus: 3, padd: 16, "md:pad": 16, "hover:shadow": 2, round: "full", shadow: 1 } as never,
            variants: { nav: { menu: true, "lg:row": 8 } as never },
          },
        },
      },
      [],
    );
    expect(r.diagnostics.map((d) => [d.rule, d.message, d.suggestion])).toEqual([
      ["config", 'components.chip — unknown "bogus"', undefined],
      ["config", 'components.chip — unknown "padd"', "pad"],
      ["config", 'components.chip — "md:pad": recipes can\'t take a breakpoint', 's="chip md:pad 16"'],
      ["config", 'components.chip — "hover:shadow": recipes can\'t take hover:', 's="chip hover:shadow 2"'],
      ["config", 'components.chip.variants.nav — "menu" only works in s=, not in a recipe', 's="chip menu"'],
      ["config", 'components.chip.variants.nav — "lg:row": recipes can\'t take a breakpoint', 's="chip lg:row 8"'],
    ]);
    expect(r.ok).toBe(false);
  });

  test("recipe suggestions use the s= form of each word", () => {
    const r = compile(
      {
        brand: { hue: 250 },
        components: { chip: { base: { "hover:bg": "accent", "md:fg": "text-muted", "md:border": "border" } as never } },
      },
      [],
    );
    expect(r.diagnostics.map((d) => d.suggestion)).toEqual([
      's="chip hover:bg-accent"',
      's="chip md:text-muted"',
      's="chip md:border-border"',
    ]);
  });

  test("component settings other than base, variants, interactive and hover are errors", () => {
    const r = compile({ brand: { hue: 250 }, components: { chip: { pad: 8, bogus: 1 } as never } }, []);
    expect(r.diagnostics.map((d) => [d.message, d.suggestion])).toEqual([
      ['components.chip — "pad" isn\'t a component setting (base, variants, interactive, hover): words like pad go in base', "chip: { base: { pad: 8 } }"],
      ['components.chip — "bogus" isn\'t a component setting (base, variants, interactive, hover)', undefined],
    ]);
    expect(r.ok).toBe(false);
  });

  test("every utility but menu, prose and visually-hidden works in a recipe", () => {
    const r = compile(
      { brand: { hue: 250 }, components: { thumb: { base: { ratio: "16:9", cover: true, round: "full", shadow: 2, "no-underline": true, hide: true } } } },
      [{ path: "a.html", source: `<!doctype html><html lang="en"><img s="thumb" src="a.png" alt="A" width="16" height="9"></html>` }],
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toContain("aspect-ratio: 16 / 9;\n  object-fit: cover;");
    expect(r.css).toContain("box-shadow: var(--k-shadow-2)");
    expect(r.css).toContain("border-radius: 9999px");
  });

  test("the default components pass every check for every hue", () => {
    for (let hue = 0; hue < 360; hue += 10) {
      expect(compile({ brand: { hue } }, []).diagnostics, `hue ${hue}`).toEqual([]);
    }
  });
});

describe("generated CSS", () => {
  const { css } = one(`<a s="button primary pad-x 24">x</a><p s="text-muted pad 8">y</p><span class="k-gap-4">z</span>`);

  test("only what is used", () => {
    expect(css).toContain(".k-button {");
    expect(css).toContain(".k-button--primary {");
    expect(css).toContain(".k-pad-x-24 {");
    expect(css).toContain(".k-gap-4 {");
    expect(css).not.toContain(".k-card");
    expect(css).not.toContain(".k-pad-16");
  });

  test("variants after their base, utilities after components", () => {
    expect(css.indexOf(".k-button {")).toBeLessThan(css.indexOf(".k-button--primary {"));
    expect(css.indexOf(".k-button--primary {")).toBeLessThan(css.indexOf(".k-pad-8 {"));
    expect(css.indexOf(".k-pad-8 {")).toBeLessThan(css.indexOf(".k-pad-x-24 {"));
  });

  test("roles and derived states as custom properties, light and dark", () => {
    expect(css).toMatch(/:root \{\n {2}color-scheme: light dark;\n {2}--k-surface: oklch\(97\.5% /);
    // A page forced light opts out of the browser darkening it on its own.
    expect(css).toContain(':root[data-theme="light"] {\n  color-scheme: light only;\n}');
    expect(css).toContain(':root[data-theme="dark"] {\n  color-scheme: dark;');
    expect(css).toContain(":root:not([data-theme=\"light\"])");
    expect(css).toContain(":root[data-theme=\"dark\"]");
    expect(css).toContain("--k-accent-shade-1:");
    expect(css).toContain(".k-button--primary:hover {\n  background-color: var(--k-accent-shade-1);\n}");
    expect(css).toContain(".k-button:focus-visible {\n  outline: 2px solid var(--k-accent);");
  });

  test("interactive components are boxes without underline; stacks own their spacing", () => {
    expect(css).toMatch(/\.k-button \{\n {2}display: inline-flex;[\s\S]*?text-decoration: none;[\s\S]*?font: inherit;[\s\S]*?background-color: transparent;[\s\S]*?border: 0;/);
    expect(css).not.toMatch(/\.k-button--primary \{\n {2}display/);
    const { css: stack } = one(`<main s="stack 16"><h1>a</h1><p>b</p></main>`);
    expect(stack).toContain(".k-stack-16 > * {\n  margin-block: 0;\n}");
  });

  test("sizes in rem from the scales", () => {
    expect(css).toContain(".k-pad-x-24 {\n  padding-inline: 1.5rem;\n}");
    expect(css).toContain("padding-block: 0.75rem");
  });
});

describe("responsive breakpoints", () => {
  test("bp: prefix applies a utility from that width up", () => {
    const { items, problems } = parseS("stack 16 md:row 24 lg:pad 32 md:center sm:3xl", sys);
    expect(problems).toEqual([]);
    expect(items).toEqual([
      { kind: "atom", atom: { prop: "stack", value: 16 } },
      { kind: "atom", atom: { prop: "row", value: 24 }, bp: "md" },
      { kind: "atom", atom: { prop: "pad", value: 32 }, bp: "lg" },
      { kind: "atom", atom: { prop: "center", value: true }, bp: "md" },
      { kind: "atom", atom: { prop: "text", value: "3xl" }, bp: "sm" },
    ]);
    expect(one(`<div s="stack 16 md:row 24">x</div>`).html).toBe(`<div class="k-stack-16 k-md-row-24">x</div>`);
  });

  test("problems: unknown breakpoint, empty prefix, colours, components, off-scale", () => {
    const msg = (s: string) => parseS(s, sys).problems.map((p) => [p.message, p.suggestion]);
    expect(msg("mdd:pad 16")).toEqual([['unknown breakpoint "mdd" (sm, md, lg, xl)', "md:pad"]]);
    expect(msg("md:")[0]![0]).toBe('"md:" needs a utility after it, e.g. md:pad 32');
    expect(msg("md:bg-accent")[0]![0]).toBe("md:bg-accent — colours can't change by breakpoint (contrast is checked once per element)");
    expect(msg("md:text-muted")[0]![0]).toMatch(/colours can't change by breakpoint/);
    expect(msg("md:button")[0]![0]).toBe("md:button — components can't change by breakpoint; use md: on utilities");
    expect(msg("md:pad 13")).toEqual([["md:pad 13 — not in space scale", "nearest: 12 or 16"]]);
    expect(msg("md:pdd 16")).toEqual([['unknown "md:pdd"', "md:pad"]]);
  });

  test("set twice only counts within the same breakpoint", () => {
    expect(one(`<p s="pad 8 md:pad 16 lg:pad 32">a</p>`).diagnostics).toEqual([]);
    expect(one(`<p s="md:pad 8 md:pad 16">a</p>`).diagnostics.map((d) => d.message)).toEqual(["md:pad set twice (8 and 16)"]);
  });

  test("gap with stack or row at the same breakpoint: the layout sets the gap", () => {
    const found = (s: string) => one(`<div s="${s}">a</div>`).diagnostics.map((d) => [d.rule, d.message, d.suggestion]);
    expect(found("stack 16 gap 24")).toEqual([["syntax", "gap 24 with stack 16 — stack already sets the gap", "stack 24"]]);
    expect(found("gap 8 row 16")).toEqual([["syntax", "gap 8 with row 16 — row already sets the gap", "row 8"]]);
    expect(found("md:stack 16 md:gap 24")).toEqual([["syntax", "md:gap 24 with md:stack 16 — stack already sets the gap", "md:stack 24"]]);
    expect(found("stack 16 md:grid 3 md:gap 24")).toEqual([]);
    expect(found("stack 16 md:gap 24")).toEqual([]);
    expect(found("md:stack 16 gap 24")).toEqual([]);
    expect(found("grid 3 gap 24")).toEqual([]);
    expect(one(`<div class="k-stack-16 k-gap-24">a</div>`).diagnostics.map((d) => d.message)).toEqual(["gap 24 with stack 16 — stack already sets the gap"]);
  });

  test("hand-written k-<bp>- classes", () => {
    const r = one(`<p class="k-md-pad-16 k-md-bg-accent k-mdd-pad-16">a</p>`);
    expect(r.diagnostics.map((d) => [d.message, d.suggestion])).toEqual([
      [`class "k-md-bg-accent": colours can't change by breakpoint (contrast is checked once per element)`, undefined],
      ['unknown class "k-mdd-pad-16"', "k-md-pad-16"],
    ]);
    expect(r.css).toContain(".k-md-pad-16 {");
  });

  test("CSS: media queries in em after the base utilities, smallest first", () => {
    const { css } = one(`<div s="stack 16 xl:pad 64 md:row 24 lg:row 32 md:pad 32">x</div>`);
    const at = (s: string) => css.indexOf(s);
    expect(at(".k-stack-16 {")).toBeGreaterThan(-1);
    expect(at("@media (min-width: 48em)")).toBeGreaterThan(at(".k-stack-16 {"));
    expect(at("@media (min-width: 64em)")).toBeGreaterThan(at("@media (min-width: 48em)"));
    expect(at("@media (min-width: 80em)")).toBeGreaterThan(at("@media (min-width: 64em)"));
    expect(css).not.toContain("40em"); // sm unused
    expect(css).toContain("@media (min-width: 48em) {\n  .k-md-pad-32 {\n    padding: 2rem;\n  }\n\n  .k-md-row-24 {");
    expect(css).toContain("  .k-md-row-24 > * {\n    margin-block: 0;\n  }");
  });

  test("stack and row set the same properties, so one can replace the other", () => {
    const { css } = one(`<div s="stack 16 md:row 24">x</div>`);
    const decls = (cls: string) =>
      [...new RegExp(`\\.${cls} \\{([^}]*)\\}`).exec(css)![1]!.matchAll(/([a-z-]+):/g)].map((m) => m[1]).sort();
    expect(decls("k-stack-16")).toEqual(decls("k-md-row-24"));
  });

  test("custom breakpoints, sorted; bad names and widths are config errors", () => {
    const cfg: KerfConfig = { brand: { hue: 250 }, breakpoints: { wide: 1440, tablet: 700 } };
    const r = one(`<p s="tablet:pad 16 wide:pad 32">a</p>`, cfg);
    expect(r.diagnostics).toEqual([]);
    expect(r.css.indexOf("43.75em")).toBeLessThan(r.css.indexOf("90em"));
    expect(parseS("md:pad 16", buildSystem(cfg).system!).problems[0]!.message).toBe('unknown breakpoint "md" (tablet, wide)');

    const bad = buildSystem({ brand: { hue: 250 }, breakpoints: { pad: 700, "Big-1": 900, zero: 0 } });
    expect(bad.diagnostics.map((d) => d.message)).toEqual([
      expect.stringMatching(/^breakpoints\.zero — must be a width/),
      expect.stringMatching(/^breakpoints\.pad — use lowercase/),
      expect.stringMatching(/^breakpoints\.Big-1 — use lowercase/),
    ]);
  });

  test("large text has to be large at every width", () => {
    const cfg: KerfConfig = { brand: { hue: 250 }, color: { subtle: "neutral.500" } };
    expect(one(`<h1 s="2xl subtle">x</h1>`, cfg).diagnostics).toEqual([]);
    // Grows to 2xl on md, but is body size on phones: needs body contrast.
    expect(one(`<h1 s="md:2xl subtle">x</h1>`, cfg).diagnostics[0]?.message).toMatch(/needs 4\.5:1$/);
    // Large from bold on desktop only isn't enough either.
    expect(one(`<h1 s="lg md:bold subtle">x</h1>`, cfg).diagnostics[0]?.message).toMatch(/needs 4\.5:1$/);
  });
});

describe("width, grid, alignment, hide/show", () => {
  test("parse into atoms and classes", () => {
    const { items, problems } = parseS("max 1024 measure grid 3 span 2 align start justify between hide md:show", sys);
    expect(problems).toEqual([]);
    expect(items.map((i) => i.kind === "atom" && [i.atom.prop, i.atom.value, i.bp])).toEqual([
      ["max", 1024, undefined],
      ["measure", true, undefined],
      ["grid", 3, undefined],
      ["span", 2, undefined],
      ["align", "start", undefined],
      ["justify", "between", undefined],
      ["hide", true, undefined],
      ["show", true, "md"],
    ]);
    expect(one(`<div s="stack 16 md:grid 3 align start">x</div>`).html).toBe(
      `<div class="k-stack-16 k-md-grid-3 k-align-start">x</div>`,
    );
  });

  test("off-scale widths, bad column counts and alignment words", () => {
    const msg = (s: string) => parseS(s, sys).problems.map((p) => [p.message, p.suggestion]);
    expect(msg("max 1040")).toEqual([["max 1040 — not in width scale", "nearest: 1024 or 1280"]]);
    expect(msg("max")[0]![0]).toBe("max needs a value from the width scale (320, 480, 640, 768, 1024, 1280)");
    expect(msg("grid 13")[0]![0]).toBe("grid needs a number of columns, 1 to 12 (got 13)");
    expect(msg("span 0")[0]![0]).toBe("span needs a number of columns to span, 1 to 12 (got 0)");
    expect(msg("justify betwen")).toEqual([['justify "betwen" — not one of start, center, end, between', "between"]]);
    // A missing value doesn't swallow the next item.
    expect(parseS("align text-muted", sys)).toMatchObject({
      items: [{ kind: "atom", atom: { prop: "fg", value: "text-muted" } }],
      problems: [{ message: "align needs one of start, center, end, stretch, baseline" }],
    });
    expect(one(`<p class="k-max-1040 k-grid-4 k-md-align-top">a</p>`).diagnostics.map((d) => d.suggestion)).toEqual([
      "nearest: 1024 or 1280",
      "start",
    ]);
    expect(parseS("row 16 align top justify space-between", sys).problems.map((p) => p.suggestion)).toEqual(["start", "between"]);
  });

  test("custom width scale; bad widths are config errors", () => {
    const cfg: KerfConfig = { brand: { hue: 250 }, widths: [600, 1040] };
    expect(one(`<main s="max 1040">x</main>`, cfg).css).toContain(
      ".k-max-1040 {\n  max-width: 65rem;\n  width: 100%;\n  margin-inline: auto;\n}",
    );
    expect(buildSystem({ brand: { hue: 250 }, widths: [0] }).diagnostics[0]?.message).toMatch(/^widths — every width/);
  });

  test("CSS: grid columns, spans, alignment, measure, hide/show", () => {
    const { css } = one(`<div s="grid 3 gap 24 justify between"><p s="span 2 measure">a</p><p s="hide md:show">b</p></div>`);
    expect(css).toContain("grid-template-columns: repeat(3, minmax(0, 1fr));");
    expect(css).toContain(".k-span-2 {\n  grid-column: span 2 / span 2;\n}");
    expect(css).toContain(".k-justify-between {\n  justify-content: space-between;\n}");
    expect(css).toContain(".k-measure {\n  max-width: 65ch;\n}");
    expect(css).toContain(".k-hide {\n  display: none;\n}");
    expect(css).toContain("@media (min-width: 48em) {\n  .k-md-show {\n    display: revert;\n  }");
    // Border-box, so "max 1024 pad 24" is 1024 wide in total, not 1072.
    expect(css).toContain(":where(*, ::before, ::after) {\n  box-sizing: border-box;\n}");
    // hide comes after the layout props, so it wins on the same element.
    expect(css.indexOf(".k-hide {")).toBeGreaterThan(css.indexOf(".k-grid-3 {"));
  });

  test("stack, row and grid switch cleanly; an explicit align survives the switch", () => {
    const { css } = one(`<div s="stack 16 md:row 24 lg:grid 3 align start">x</div>`);
    expect(css).toContain("align-items: var(--k-align, stretch)");
    expect(css).toContain("align-items: var(--k-align, center)");
    expect(css).toContain(".k-align-start {\n  --k-align: start;\n  align-items: start;\n}");
    // Registered so it doesn't leak into nested rows.
    expect(css).toMatch(/^@property --k-align \{\n {2}syntax: "\*";\n {2}inherits: false;\n\}/);
    expect(one(`<div s="row 16">x</div>`).css).not.toContain("@property");
  });

  test("show on a stack/row/grid would undo it: use the layout at the breakpoint instead", () => {
    const r = one(`<nav s="row 16 hide md:show">a</nav>`);
    expect(r.diagnostics.map((d) => [d.message, d.suggestion])).toEqual([["md:show resets display, which would undo row 16", "md:row 16"]]);
    expect(one(`<nav s="row 16 hide md:row 16">a</nav>`).diagnostics).toEqual([]);
    expect(one(`<p s="hide md:show">a</p>`).diagnostics).toEqual([]);
  });

  test("usable in component recipes", () => {
    const r = compile({ brand: { hue: 250 }, components: { shell: { base: { max: 1024, "pad-x": 16 } } } }, [
      { path: "a.html", source: `<main s="shell">x</main>` },
    ]);
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toContain(".k-shell {\n  max-width: 64rem;");
  });
});

describe("code, tables and scroll", () => {
  test("code blocks scroll inside themselves; inline code is tinted; only when used", () => {
    expect(one(`<p>x</p>`).css).not.toContain(":where(pre)");
    const { css } = one(`<pre><code>long line</code></pre><p>Run <code>kerf</code></p>`);
    expect(css).toContain(":where(pre) {\n  overflow-x: auto;\n  max-width: 100%;\n  padding: 1rem;\n  background-color: var(--k-surface-raised);");
    expect(css).toContain(":where(:not(pre) > code) {\n  background-color: var(--k-surface-raised);");
    expect(css).toContain(":where(code, kbd, samp, pre) {\n  font-family: var(--k-font-mono);");
    expect(css).toMatch(/--k-font-mono: ui-monospace, SFMono-Regular/);
  });

  test("lists in a nav are menus", () => {
    expect(one(`<nav><ul><li>a</li></ul></nav>`).css).toContain(":where(nav ul, nav ol) {\n  list-style: none;\n  padding: 0;\n  margin: 0;\n}");
  });

  test("tables get cell padding and row rules; scroll keeps a wide one inside the page", () => {
    const { css, html } = one(`<div s="scroll"><table><tr><th>a</th><td>b</td></tr></table></div>`);
    expect(html).toContain(`<div class="k-scroll">`);
    expect(css).toContain(".k-scroll {\n  overflow-x: auto;\n  max-width: 100%;\n}");
    expect(css).toContain(":where(table) {\n  border-collapse: collapse;\n  width: 100%;\n}");
    expect(css).toContain("border-bottom: 1px solid var(--k-border);");
  });
});

describe("fonts, side borders, sticky and links", () => {
  test("brand.mono sets the monospace font for code and the mono utility", () => {
    const r = one(`<h1 s="mono 2xl">x</h1><code>y</code>`, { brand: { hue: 250, mono: "JetBrains Mono" } });
    expect(r.html).toContain(`class="k-mono k-text-2xl"`);
    expect(r.css).toContain(".k-mono {\n  font-family: var(--k-font-mono);\n}");
    expect(r.css).toContain("--k-font-mono: \"JetBrains Mono\", ui-monospace,");
  });

  test("border-t- and border-b- take a role, like border-; borders can start at a breakpoint, other colours can't", () => {
    const r = one(`<header s="border-b-border">a</header><footer class="k-border-t-border">b</footer>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toContain(".k-border-t-border {\n  border-top: 1px solid var(--k-border);\n}");
    expect(r.css).toContain(".k-border-b-border {\n  border-bottom: 1px solid var(--k-border);\n}");
    expect(parseS("md:border-b-border", sys).problems).toEqual([]);
    expect(parseS("md:bg-accent", sys).problems[0]!.message).toMatch(/colours can't change by breakpoint/);
    expect(parseS("border-b-bordr", sys).problems.map((p) => p.suggestion)).toEqual(["border"]);
  });

  test("sticky stays in view, and works inside a grid", () => {
    const { css } = one(`<nav s="md:sticky">x</nav>`);
    expect(css).toContain(".k-md-sticky {\n    position: sticky;\n    top: 0;\n    align-self: start;\n    z-index: var(--k-z, 1);\n  }");
  });

  test("links: offset underline; nav links plain until hovered; the current page stands out", () => {
    const { css } = one(`<p>x</p>`);
    expect(css).toContain(":where(a[href]) {\n  text-decoration-thickness: 1px;\n  text-underline-offset: 0.2em;\n}");
    expect(css).toContain(":where(nav a[href]) {\n  text-decoration: none;\n}");
    expect(css).toContain(':where(nav a[aria-current="page"]) {\n  color: var(--k-text);\n  font-weight: 600;\n}');
  });
});

describe("one-sided padding: pad-t and pad-b", () => {
  test("pad the top or bottom only, after pad and pad-y so they override them", () => {
    const r = one(`<section s="pad-y 48 pad-b 0 md:pad-t 64">x</section>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.html).toContain(`class="k-pad-y-48 k-pad-b-0 k-md-pad-t-64"`);
    expect(r.css).toContain(".k-pad-b-0 {\n  padding-block-end: 0;\n}");
    expect(r.css).toContain("padding-block-start: 4rem;");
    expect(r.css.indexOf(".k-pad-y-48")).toBeLessThan(r.css.indexOf(".k-pad-b-0"));
    expect(parseS("pad-b 13", sys).problems[0]?.message).toBe("pad-b 13 — not in space scale");
  });

  test("count towards a component's tap target", () => {
    const r = buildSystem({
      brand: { hue: 250 },
      components: { tab: { interactive: true, base: { "pad-y": 12, "pad-b": 0 } } },
    });
    expect(r.diagnostics.map((d) => d.message)).toContain("tab — tap target 36px tall, needs 44px");
  });
});

describe("lists with a layout", () => {
  test("lose their bullets and indent, at zero specificity", () => {
    const r = one(`<ul s="row 8"><li>a</li></ul>\n<ol s="stack 8 md:grid 2 pad-x 16"><li>b</li></ol>\n<ul><li>c</li></ul>`);
    expect(r.css).toContain(
      ":where(ul, ol):where(.k-row-8, .k-stack-8, .k-md-grid-2) {\n  list-style: none;\n  padding-inline-start: 0;\n}",
    );
  });

  test("no rule when no layout is used", () => {
    expect(one(`<ul s="pad 16"><li>a</li></ul>`).css).not.toContain(":where(ul, ol):where(");
  });

  test("only for layouts on a list: a stacked form has no list rule", () => {
    const form = `<main s="pad 24 stack 16">\n<form s="stack 12"><label>Email <input type="email" autocomplete="email"></label></form>\n</main>`;
    expect(one(form).css).not.toContain(":where(ul, ol):where(");
    const r = one(`<main s="stack 16"><ul s="stack 8"><li>a</li></ul></main>`);
    expect(r.css).toContain(":where(ul, ol):where(.k-stack-8) {");
    expect(r.css).toContain(".k-stack-16 {");
  });

  test("kept where the element can't be seen: components, custom elements, classes in template code", () => {
    const components = compile(config, [{ path: "List.tsx", source: `export const L = () => <Items s="row 8" />;` }]);
    expect(components.css).toContain(":where(ul, ol):where(.k-row-8) {");
    expect(one(`<my-list s="stack 8"></my-list>`).css).toContain(":where(ul, ol):where(.k-stack-8) {");
    const php = compile(config, [{ path: "list.php", source: `<?php $c = "k-stack-12"; ?><ul class="<?= $c ?>"><li>a</li></ul>` }]);
    expect(php.css).toContain(":where(ul, ol):where(.k-stack-12) {");
  });
});

describe("visually-hidden", () => {
  test("hidden but read aloud, and shown while it has keyboard focus", () => {
    const r = one(`<a href="#main" s="visually-hidden pad 12">Skip to content</a>\n<main id="main">x</main>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.html).toContain(`class="k-visually-hidden k-pad-12"`);
    expect(r.css).toMatch(/\.k-visually-hidden:not\(:focus, :focus-within\) \{\n {2}position: absolute;[^}]*clip-path: inset\(50%\);/);
    expect(parseS("visualy-hidden", sys).problems[0]?.suggestion).toBe("visually-hidden");
  });

  test("works at a breakpoint and as a hand-written class", () => {
    const r = one(`<span s="md:visually-hidden">a</span><span class="k-visually-hidden">b</span>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toContain(".k-md-visually-hidden:not(:focus, :focus-within) {");
  });
});

describe("links and controls for touch and keyboard", () => {
  test("links in a nav are as tall as a tap target", () => {
    expect(one(`<nav><a href="/">Home</a></nav>`).css).toContain(
      ":where(nav a[href]) {\n  display: inline-flex;\n  align-items: center;\n  min-height: 2.75rem;\n}",
    );
  });

  test("links get the accent focus ring", () => {
    expect(one(`<a href="/">x</a>`).css).toContain(
      ":where(a[href]):focus-visible {\n  outline: 2px solid var(--k-accent);",
    );
  });

  test("a summary gets a tap target and focus ring, only when a page has one", () => {
    expect(one(`<details><summary>More</summary>x</details>`).css).toContain(
      ":where(summary) {\n  min-height: 2.75rem;\n  align-content: center;\n  cursor: pointer;\n}",
    );
    expect(one(`<p>x</p>`).css).not.toContain("summary");
  });

  test("code blocks are a step smaller than the text around them", () => {
    expect(one(`<pre><code>x</code></pre>`).css).toMatch(/:where\(pre\) \{[^}]*font-size: 0\.875em;/);
  });
});

describe("position, one gap of two, height and wrap", () => {
  test("absolute inside relative, with offsets from the space scale in the reading direction", () => {
    const r = one(`<div s="relative"><button s="button sm absolute top 8 end 8">Copy</button></div>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.html).toContain(`class="k-button k-text-sm k-absolute k-top-8 k-end-8"`);
    expect(r.css).toContain(".k-relative {\n  position: relative;\n}");
    expect(r.css).toContain(".k-absolute {\n  position: absolute;\n}");
    expect(r.css).toContain(".k-top-8 {\n  inset-block-start: 0.5rem;\n}");
    expect(r.css).toContain(".k-end-8 {\n  inset-inline-end: 0.5rem;\n}");
    expect(parseS("top 13", sys).problems[0]?.message).toBe("top 13 — not in space scale");
  });

  test("an offset after sticky moves where it sticks", () => {
    const r = one(`<nav s="sticky top 64">x</nav>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.css.indexOf(".k-sticky")).toBeLessThan(r.css.indexOf(".k-top-64"));
  });

  test("an offset without a position does nothing: an error, with the fix", () => {
    const r = one(`<p s="top 8 md:end 16">x</p>`);
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      "top 8 moves only a positioned element — add absolute, relative, sticky or fixed",
      "md:end 16 moves only a positioned element — add absolute, relative, sticky or fixed",
    ]);
    expect(r.diagnostics[0]!.suggestion).toBe("absolute top 8");
  });

  test("gap-x and gap-y set one gap: a row's lines, or a grid's columns", () => {
    const r = one(`<ul s="row 16 gap-y 0"><li>a</li></ul><div s="grid 2 gap-x 16 md:gap-y 24">b</div>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toContain(".k-gap-y-0 {\n  row-gap: 0;\n}");
    expect(r.css).toContain(".k-gap-x-16 {\n  column-gap: 1rem;\n}");
    expect(r.css.indexOf(".k-row-16 {")).toBeLessThan(r.css.indexOf(".k-gap-y-0 {"));
  });

  test("the gap a layout already sets is changed with its number", () => {
    const r = one(`<ul s="row 16 gap-x 8"><li>a</li></ul><div s="stack 8 gap-y 16 gap-x 8">b</div>`);
    expect(r.diagnostics.map((d) => [d.message, d.suggestion])).toEqual([
      ["gap-x 8 with row 16 — row already sets the space between items", "row 8"],
      ["gap-y 16 with stack 8 — stack already sets the space between children", "stack 16"],
      ["gap-x 8 with stack 8 — a stack is one column, with no space across to set", "stack 8"],
    ]);
  });

  test("height takes the width scale", () => {
    const r = one(`<iframe title="Preview" s="height 480"></iframe>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toContain(".k-height-480 {\n  height: 30rem;\n}");
    expect(parseS("height 400", sys).problems[0]).toEqual({ message: "height 400 — not in width scale", suggestion: "nearest: 320 or 480" });
  });

  test("wrap: long lines wrap instead of scrolling, after truncate", () => {
    const r = one(`<pre s="wrap"><code>a long prompt</code></pre>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.css).toContain(".k-wrap {\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}");
  });

  test("anything made focusable gets the focus ring", () => {
    const { css } = one(`<p>x</p>`);
    expect(css).toContain(':where([tabindex]:not([tabindex="-1"])):focus-visible {\n  outline: 2px solid var(--k-accent);\n  outline-offset: 2px;\n}');
  });
});

describe("strict: what s= can't get around", () => {
  const messages = (src: string) => one(src).diagnostics.map((d) => d.message);

  test("absolute needs a positioned parent, at any depth", () => {
    expect(messages(`<div><span s="absolute top 8">x</span></div>`)).toEqual([
      "absolute has no relative parent: it would be placed against the page",
    ]);
    expect(messages(`<div s="relative"><p><span s="absolute top 8">x</span></p></div>`)).toEqual([]);
    expect(messages(`<nav s="sticky"><span s="absolute end 0">x</span></nav>`)).toEqual([]);
  });

  test("a button needs a component; a tab list's buttons are styled by tabs", () => {
    const r = one(`<button>Go</button><input type="submit" value="Send"><button s="button">Ok</button>`);
    expect(r.diagnostics.map((d) => [d.rule, d.message, d.suggestion])).toEqual([
      ["tap-target", "<button> has no component: it isn't themed or tall enough to tap (44px)", `s="button"`],
      ["tap-target", `<input type="submit"> has no component: it isn't themed or tall enough to tap (44px)`, `s="button"`],
    ]);
    const tabs = `<div s="tabs"><div aria-label="Plans"><button>A</button><button>B</button></div><section>a</section><section>b</section></div>`;
    expect(one(tabs).diagnostics.filter((d) => d.rule === "tap-target")).toEqual([]);
  });

  test("a checkbox or radio sits inside its label, which is the tap target", () => {
    const r = one(`<input type="checkbox" id="a" name="a"><label for="a">News</label><label><input type="radio" name="b"> Yes</label>`);
    expect(r.diagnostics.filter((d) => d.rule === "tap-target").map((d) => d.message)).toEqual([
      `<input type="checkbox"> isn't inside its <label>: the box alone is too small to tap (44px)`,
    ]);
    expect(r.css).toContain("label:has(> input[type=checkbox], > input[type=radio])");
    expect(r.css).toMatch(/input\[type=range\]\)\s*\{[^}]*min-height: 2\.75rem/);
  });

  test("padding or text in s= that makes a component too short to tap is an error, at any width", () => {
    expect(messages(`<button s="button sm">Copy</button>`)).toEqual([]);
    const r = one(`<button s="button sm pad-y 4">Copy</button><a href="/" s="button md:pad-y 8">Go</a>`);
    expect(r.diagnostics.map((d) => [d.message, d.suggestion])).toEqual([
      ["button — tap target 29.2px tall, needs 44px", "pad-y 12"],
      ["button — tap target 42px tall, needs 44px", "pad-y 12"],
    ]);
  });

  test("code takes its text colour from around it but has a background of its own", () => {
    const r = one(`<section s="bg-accent on-accent"><pre><code>npm i</code></pre><p>Run <code>kerf</code></p></section>`);
    expect(r.diagnostics.map((d) => d.message.split(":")[0])).toEqual([
      "<pre> has the raised surface behind it but takes its text colour from around it",
      "<code> has the raised surface behind it but takes its text colour from around it",
    ]);
    expect(r.diagnostics[0]!.suggestion).toMatch(/^s="bg-surface-raised text" on the <pre>/);
    expect(messages(`<section s="bg-accent on-accent"><pre s="bg-surface-raised text"><code>npm i</code></pre></section>`)).toEqual([]);
  });

  test("current: colours on the element marked aria-current, checked like hover", () => {
    const r = one(`<nav><a href="/" aria-current="page" s="current:bg-surface-raised">Home</a></nav>`);
    expect(r.diagnostics).toEqual([]);
    expect(r.html).toContain(`class="k-current-bg-surface-raised"`);
    expect(r.css).toContain('.k-current-bg-surface-raised[aria-current]:not([aria-current="false"]) {\n  background-color: var(--k-surface-raised);\n}');
    // Windows high contrast would hide which one is chosen.
    expect(r.css).toMatch(/@media \(forced-colors: active\) \{\s+\.k-current-bg-surface-raised\[aria-current\][^{]+\{\s+forced-color-adjust: none;\s+background-color: Highlight;/);
    expect(messages(`<a href="/" s="current:bg-accent">x</a>`)[0]).toMatch(/^current: fg:text on bg:accent/);
    expect(parseS("current:pad 8", sys).problems[0]!.message).toMatch(/current: changes colours, corners and shadows only/);
    expect(parseS("md:current:bg-accent", sys).problems[0]!.message).toMatch(/current can't change by breakpoint/);
  });
});
