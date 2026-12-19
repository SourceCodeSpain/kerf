import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = {
  brand: { hue: 250, radius: 4, font: "display" },
  widths: [320, 480, 640, 768, 1024],
  fonts: {
    display: {
      family: "Archivo",
      files: [{ src: "/fonts/archivo.woff2", weight: "400 800", stretch: "100% 125%", unicodeRange: "U+0000-00FF" }],
      fallback: { local: ["Arial", "Liberation Sans"], sizeAdjust: 98.1, ascent: 89.5, descent: 21.4, lineGap: 0 },
    },
    serif: { family: "Newsreader", files: [{ src: "/fonts/newsreader-italic.woff2", style: "italic", weight: 400 }], generic: "serif" },
  },
};
const one = (source: string, cfg: KerfConfig = config) => {
  const r = compile(cfg, [{ path: "page.html", source }]);
  return {
    ...r,
    html: r.files[0]?.html ?? "",
    found: r.diagnostics.map((d) => [d.line, d.severity, d.message, d.suggestion]),
  };
};

describe("layout words", () => {
  test("cols: shares, auto and widths", () => {
    const r = one(`<div s="cols 3:2 md:cols 1:auto:320"><p>a</p><p>b</p></div>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-cols-3-2 k-md-cols-1-auto-320"`);
    expect(r.css).toContain("grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);");
    expect(r.css).toContain("grid-template-columns: minmax(0, 1fr) auto 20rem;");
  });

  test("cols mistakes", () => {
    expect(one(`<div s="cols 3/2">x</div>`).found[0]?.[2]).toContain(`cols "3/2" — columns are shares`);
    expect(one(`<div s="cols 1:300">x</div>`).found[0]?.[2]).toBe("cols 1:300 — 300 is neither a share (1 to 12) nor in the width scale");
    expect(one(`<div s="cols">x</div>`).found[0]?.[2]).toBe("cols needs its columns, e.g. cols 3:2 or cols 1:auto");
  });

  test("fit: as many columns as fit", () => {
    const r = one(`<ul s="fit 320"><li>a</li></ul>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain("grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));");
    expect(one(`<ul s="fit 300"><li>a</li></ul>`).found[0]?.[2]).toBe("fit 300 — not in width scale");
  });

  test("size, width, self, order", () => {
    const r = one(`<div s="row 8"><span s="size 32 self start order last">1</span><img src="a.jpg" alt="A" width="9" height="18" s="width quarter"></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-size-32 {\n  width: 2rem;\n  height: 2rem;\n  flex-shrink: 0;\n}");
    expect(r.css).toContain(".k-width-quarter {\n  width: 25%;\n}");
    expect(r.css).toContain(".k-self-start {\n  align-self: start;\n  margin-inline-start: 0;\n}");
    expect(r.css).toContain(".k-order-last {\n  order: 1;\n}");
    expect(one(`<span s="size 30">x</span>`).found[0]?.[2]).toBe("size 30 — not in space scale");
  });

  test("clip, scroll-y, nowrap, tabular, strike", () => {
    const r = one(`<div s="clip"><div s="scroll-y height 480"><b s="nowrap tabular">1</b><s s="strike">2</s></div></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-clip {\n  overflow: clip;\n}");
    expect(r.css).toContain(":where(.k-clip) {\n  min-width: 0;\n  min-height: 0;\n}");
    expect(r.css).toContain(".k-scroll-y {\n  overflow-x: hidden;\n  overflow-y: auto;\n}");
    expect(r.css).toContain(".k-tabular {\n  font-variant-numeric: tabular-nums;\n}");
    expect(r.css).toContain(".k-strike {\n  text-decoration-line: line-through;\n}");
  });

  test("round lg", () => {
    const r = one(`<div s="round lg bg-surface-raised">x</div>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain("k-round-lg");
    expect(r.css).toContain("border-radius: calc(var(--k-radius) * 3);");
  });
});

describe("SVG colours", () => {
  test("fill and stroke take a role, also on hover", () => {
    const r = one(`<svg viewBox="0 0 10 10"><a href="/x" aria-label="X"><path s="fill-accent stroke-border hover:fill-text" d="M0 0h1"/></a></svg>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-fill-accent {\n  fill: var(--k-accent);\n}");
    expect(r.css).toContain(".k-stroke-border {\n  stroke: var(--k-border);\n}");
    expect(r.css).toContain(".k-hover-fill-text:hover");
    expect(one(`<svg aria-hidden="true"><path s="fill-acent" d="M0 0"/></svg>`).found[0]?.slice(2)).toEqual([`fill "acent" — not a colour role`, "accent"]);
  });
});

describe("motion", () => {
  test("enter, delay, reveal and lift move only without reduced motion", () => {
    const r = one(`<h1 s="enter rise">A</h1><p s="enter fade delay 150">b</p><section s="reveal">c</section><a href="/" s="lift">d</a>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain("@keyframes k-rise");
    expect(r.css).toContain(".k-delay-150 {\n  --k-delay: 150ms;\n}");
    const moving = r.css.slice(r.css.indexOf("@media (prefers-reduced-motion: no-preference) {\n  .k-enter"));
    expect(moving).toContain("animation: k-rise var(--k-duration, 0.9s)");
    expect(moving).toContain("animation-timeline: view()");
    expect(moving).toContain("translate: 0 -4px");
    // It fades in as it rises, as entrances usually do.
    expect(r.css).toMatch(/@keyframes k-rise \{[^}]*opacity: 0/);
  });

  test("delay steps and breakpoints", () => {
    expect(one(`<p s="enter fade delay 120">x</p>`).found[0]?.slice(2)).toEqual(["delay needs milliseconds, 0 to 3000 in steps of 50 (got 120)", "delay 100"]);
    expect(one(`<p s="md:enter rise">x</p>`).found[0]?.[2]).toBe("md:enter — enter can't change by breakpoint: it's the same at every width");
  });

  test("draw", () => {
    const r = one(`<svg viewBox="0 0 10 10" aria-hidden="true"><path pathLength="1" s="enter draw delay 200" d="M0 0h9"/></svg>`);
    expect(r.css).toContain("stroke-dasharray: 1;");
  });
});

describe("until-target", () => {
  test("hidden until the URL names it", () => {
    const r = one(`<div id="done" s="until-target">Thanks</div>`);
    expect(r.css).toContain(".k-until-target:not(:target) {\n  display: none;\n}");
  });
});

describe("fonts", () => {
  test("@font-face, a resized fallback, and font <name>", () => {
    const r = one(`<p>a</p><blockquote s="font serif italic">b</blockquote>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(`@font-face {\n  font-family: "Archivo";\n  src: url("/fonts/archivo.woff2") format("woff2");\n  font-weight: 400 800;\n  font-stretch: 100% 125%;\n  font-display: swap;\n  unicode-range: U+0000-00FF;\n}`);
    expect(r.css).toContain(`font-family: "Archivo fallback";\n  src: local("Arial"), local("Liberation Sans");\n  size-adjust: 98.1%;\n  ascent-override: 89.5%;\n  descent-override: 21.4%;\n  line-gap-override: 0%;`);
    expect(r.css).toContain(`--k-font-display: "Archivo", "Archivo fallback", system-ui`);
    expect(r.css).toContain(`--k-font-serif: "Newsreader", Georgia, "Times New Roman", serif;`);
    // brand.font names one of them.
    expect(r.css).toMatch(/:where\(body\) \{[^}]*font-family: "Archivo", "Archivo fallback"/);
    expect(r.css).toContain(".k-font-serif {\n  font-family: var(--k-font-serif);\n}");
  });

  test("mistakes", () => {
    expect(one(`<p s="font serf">x</p>`).found[0]?.slice(2)).toEqual([`font "serf" — not in fonts (display, serif)`, "serif"]);
    const bad = compile({ brand: { hue: 1 }, fonts: { Serif: { family: "", files: [{ src: "" }] } } as never }, []);
    expect(bad.diagnostics.map((d) => d.message)).toEqual([
      "fonts.Serif — a font name is lowercase letters, digits and hyphens, starting with a letter (it's the word after font in s=)",
      `fonts.Serif.family — the font's family name, e.g. "Archivo", got ""`,
      `fonts.Serif.files[0].src — the URL the file is served at, e.g. "/fonts/archivo.woff2" (or file, the font file itself), got ""`,
    ]);
  });
});

describe("base", () => {
  test("the focus ring uses the focus role when there is one", () => {
    const r = one(`<a href="/">x</a>`, { brand: { hue: 250 }, color: { focus: "#1663b0" } });
    expect(r.css).toContain(":where(a[href]):focus-visible {\n  outline: 2px solid var(--k-focus);");
  });

  test("long words in headings break instead of widening the page", () => {
    expect(one(`<h1>x</h1>`).css).toContain(":where(h1, h2, h3, h4, h5, h6) {\n  overflow-wrap: break-word;\n}");
  });
});

describe("border-s", () => {
  test("a rule on the start side", () => {
    const r = one(`<blockquote s="border-s-accent pad-x 16">x</blockquote>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-border-s-accent {\n  border-inline-start: 2px solid var(--k-accent);\n}");
  });
});

describe("decoration", () => {
  test("hidden symbols aren't held to text contrast; hidden words still are", () => {
    const cfg: KerfConfig = { brand: { hue: 250 }, color: { mark: "#33a9ff" } };
    expect(one(`<p>SourceCode<span s="mark" aria-hidden="true">.</span> <b s="mark" aria-hidden="true">★★★★★</b></p>`, cfg).found).toEqual([]);
    expect(one(`<p><span s="mark" aria-hidden="true">New</span></p>`, cfg).found.length).toBe(1);
  });
});

describe("focus role", () => {
  test("is held to 3:1 on every surface, and draws the ring", () => {
    const pale = compile({ brand: { hue: 250 }, color: { focus: "neutral.200" } }, []);
    expect(pale.diagnostics[0]?.message).toMatch(/^focus on surface — contrast .*needs 3:1$/);
    const ok = compile({ brand: { hue: 250 }, color: { focus: "brand.700" } }, []);
    expect(ok.diagnostics).toEqual([]);
    expect(ok.css).toContain("outline: 2px solid var(--k-focus)");
  });
});

describe("gaps found moving a whole site onto Kerf", () => {
  test("grid items, a quote and a definition lose the browser's margins", () => {
    const r = one(`<div s="cols 1:1"><h2>a</h2><blockquote><p>q</p></blockquote></div><dl s="fit 320"><dt>t</dt><dd>d</dd></dl><ul s="cols 1:1"><li>a</li></ul>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-cols-1-1 > * {\n  margin-block: 0;\n}");
    expect(r.css).toContain(".k-fit-320 > * {\n  margin-block: 0;\n}");
    expect(r.css).toContain(":where(blockquote) {\n  margin-inline: 0;\n}");
    expect(r.css).toContain(":where(dd) {\n  margin-inline-start: 0;\n}");
    // A list laid out with cols or fit loses its bullets, like one with stack.
    expect(r.css).toMatch(/:where\(ul, ol\):where\([^)]*\.k-cols-1-1/);
  });

  test("a row that scrolls stays on one line", () => {
    const r = one(`<div s="row 16 scroll" tabindex="0" role="region" aria-label="Work"><p>a</p><p>b</p></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-row-16:where(.k-scroll) {\n  flex-wrap: nowrap;\n}");
  });

  test("a row on a checkbox's label keeps the text beside the box", () => {
    const r = one(`<form><label s="row 8"><input type="checkbox" name="ok" required> I accept the terms of service and the privacy policy</label></form>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-row-8:where(label:has(> input[type=checkbox], > input[type=radio])) {\n  flex-wrap: nowrap;\n}");
    expect(r.css).toMatch(/:where\(input\[type=checkbox\], input\[type=radio\]\) \{[^}]*flex-shrink: 0;/);
  });

  test("col-start, row-span and min-height", () => {
    const r = one(`<div s="grid 12 min-height 480"><p s="span 5 col-start 8 md:row-span 2">a</p></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain("grid-column-start: 8;");
    expect(r.css).toContain("grid-row: span 2 / span 2;");
    expect(r.css).toContain("min-height: 30rem;");
    expect(one(`<p s="col-start 13">a</p>`).found[0]?.[2]).toBe("col-start needs the column to start at, 1 to 12 (got 13)");
    expect(one(`<p s="min-height 500">a</p>`).found[0]?.[2]).toBe("min-height 500 — not in width scale");
  });

  test("max with self start keeps the cap and drops the centring", () => {
    const r = one(`<div s="stack 16"><h1 s="max 640 self start">A long headline</h1></div>`);
    expect(r.found).toEqual([]);
    const css = r.css;
    expect(css.indexOf(".k-self-start {")).toBeGreaterThan(css.indexOf(".k-max-640 {"));
  });

  test("tracking and upright", () => {
    const r = one(`<p s="uppercase tracking wider">a</p><cite s="upright">b</cite>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-tracking-wider {\n  letter-spacing: 0.1em;\n}");
    expect(r.css).toContain(".k-upright {\n  font-style: normal;\n}");
    expect(r.css.indexOf(".k-tracking-wider {")).toBeGreaterThan(r.css.indexOf(".k-uppercase {"));
  });

  test("fixed: pinned, above sticky things, and offsets need no relative parent", () => {
    const r = one(`<div s="fixed bottom 16 end 16"><a href="/chat">Chat</a></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-fixed {\n  position: fixed;\n  z-index: 3;\n}");
  });

  test("a sticky header stays above a sticky sidebar", () => {
    const r = one(`<header s="sticky bg-surface"><a href="/">Home</a></header><main><nav s="sticky top 96"><a href="#a">A</a></nav></main>`);
    expect(r.css).toContain(":where(header) {\n  --k-z: 2;\n}");
    expect(r.css).toContain("z-index: var(--k-z, 1);");
  });

  test("borders can start at a breakpoint; text and background colours can't", () => {
    const r = one(`<div s="grid 1 md:cols 1:1"><p>a</p><p s="md:border-s-border md:pad-x 24">b</p></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toMatch(/@media \(min-width: [^)]+\) \{[\s\S]*\.k-md-border-s-border \{\n    border-inline-start: 2px solid var\(--k-border\);/);
    expect(one(`<p s="md:text-muted">a</p>`).found[0]?.[2]).toMatch(/colours can't change by breakpoint/);
  });
});

describe("a coloured box with nothing to read", () => {
  const cfg: KerfConfig = { brand: { hue: 250 }, color: { device: "#1a1a1a" } };
  const astro = (body: string) => compile(cfg, [{ path: "p.astro", source: `---\nconst n = "x";\n---\n${body}` }]).diagnostics.map((d) => d.message);
  test("isn't checked: a frame around a screenshot", () => {
    expect(astro(`<div s="bg-device pad 8"><img src="a.png" alt="" width="10" height="10"></div><a href="/x" aria-label={\`Open \${n}\`}>Open</a>`)).toEqual([]);
  });
  test("is checked once it holds text, code where text goes, or a field", () => {
    expect(astro(`<div s="bg-device pad 8">Hi</div>`)).toHaveLength(1);
    expect(astro(`<div s="bg-device pad 8">{n}</div>`)).toHaveLength(1);
    expect(astro(`<div s="bg-device pad 8"><label>Name <input name="n"></label></div>`).length).toBeGreaterThanOrEqual(1);
  });
});

describe("menu", () => {
  test("opens from the bottom of its header, with the page dimmed below it", () => {
    const r = one(`<header s="sticky"><nav id="m" popover s="menu md:row 24"><a href="/">Home</a></nav><button popovertarget="m" s="button md:hide">Menu</button></header>`);
    expect(r.css).toContain("@supports (position-anchor: --k-menu) {");
    expect(r.css).toContain(":where(header:has(.k-menu)) {\n    anchor-name: --k-menu;\n  }");
    expect(r.css).toContain("top: anchor(bottom, 0px);");
    expect(r.css).toContain(".k-menu::backdrop {\n    position-anchor: --k-menu;");
  });
});

describe("open and drift", () => {
  test("enter open and drift move only without reduced motion; drift takes no breakpoint", () => {
    const r = one(`<img src="a.jpg" alt="Calpe" width="4" height="3" s="enter open delay 300"><div s="scroll" tabindex="0" role="region" aria-label="Work"><div s="row 16 drift"><img src="b.jpg" alt="B" width="4" height="3"><img src="b.jpg" alt="" aria-hidden="true" width="4" height="3"></div></div><label><input type="checkbox" s="drift-pause"> Pause</label>`);
    expect(r.found).toEqual([]);
    const motion = r.css.slice(r.css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(motion).toContain("animation: k-open var(--k-duration, 1.2s)");
    expect(motion).toContain("animation: k-drift 80s linear infinite");
    expect(motion).toContain(".k-scroll:has(> .k-drift) {\n    overflow-x: hidden;");
    expect(r.css).toContain("@keyframes k-drift {\n  to { translate: -50% 0; }\n}");
    expect(one(`<div s="md:drift">x</div>`).found[0]?.[2]).toMatch(/can't change by breakpoint/);
  });
});

describe("reveal survives a minifier", () => {
  test("plays once on scroll where it can, follows the scroll where it can't; longhands only", () => {
    const r = one(`<p s="reveal delay 100">a</p>`);
    const motion = r.css.slice(r.css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(motion).toContain("@supports (animation-trigger: --k-in play-forwards) {\n    .k-reveal {\n      trigger-scope: --k-in;\n      timeline-trigger: --k-in view() entry 15% exit 100%;");
    expect(motion).toContain("animation-delay: var(--k-delay, 0s);");
    expect(motion).toContain("@supports (animation-timeline: view()) and (not (animation-trigger: --k-in play-forwards)) {");
    expect(motion).toContain("animation-timeline: view();");
    expect(motion).not.toMatch(/\.k-reveal \{[^}]*animation: /);
  });
});

describe("enter words and reveal open", () => {
  test("enter words splits a headline into words, read whole by screen readers", () => {
    const r = one(`<h1 s="3xl enter words delay 100">Websites, built in <i>Calpe</i> by someone</h1>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`aria-label="Websites, built in Calpe by someone"`);
    expect(r.html).toContain(`<span class="k-word" aria-hidden="true"><span>Websites,</span></span> <span class="k-word k-w1" aria-hidden="true"><span>built</span></span>`);
    expect(r.html).toContain(`<i><span class="k-word k-w3" aria-hidden="true"><span>Calpe</span></span></i>`);
    const motion = r.css.slice(r.css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(motion).toContain("animation-delay: calc(var(--k-delay, 0s) + var(--k-wi, 0) * 45ms);");
    expect(r.css).toContain(".k-w3 {\n  --k-wi: 3;\n}");
  });

  test("text with a link or template code isn't split, with a warning", () => {
    expect(one(`<h1 s="enter words">Hi <a href="/">there</a></h1>`).found[0]?.[2]).toBe("enter words can't split text with a <a> in it, so it doesn't move");
    const astro = compile(config, [{ path: "p.astro", source: `---\nconst n = "x";\n---\n<h1 s="enter words">Hi {n}</h1>` }]);
    expect(astro.diagnostics.map((d) => d.message)).toEqual(["enter words can't split text with template code in it, so it doesn't move"]);
  });

  test("reveal open: a picture opens as it scrolls into view", () => {
    const r = one(`<img src="a.jpg" alt="A" width="4" height="3" s="reveal open">`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-reveal-open"`);
    // A mask, not clip-path: an image clipped to nothing isn't lazy-loaded.
    expect(r.css).toContain("@keyframes k-reveal-open {\n  from { mask-size: 100% 0%; }\n}");
    expect(r.css).toContain("mask-position: bottom;");
    expect(r.css).not.toContain("inset(100% 0 0 0)");
    expect(r.css).toContain("animation-timeline: view();");
  });
});

describe("reveal line, parallax, and two motions on one element", () => {
  test("reveal line wipes the row in, then its children rise on the same trigger", () => {
    const r = one(`<div s="row 16 pad-t 12 border-t-text reveal line"><h2 s="sm">Who it's for</h2></div>`);
    expect(r.found).toEqual([]);
    const motion = r.css.slice(r.css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(motion).toContain(".k-reveal-line {\n      trigger-scope: --k-in;");
    expect(motion).toMatch(/\.k-reveal-line > \* \{\n      animation-name: k-reveal;[^}]*animation-delay: calc\(var\(--k-delay, 0s\) \+ 0\.35s\);[^}]*animation-trigger: --k-in play-forwards;/);
    expect(motion).not.toMatch(/\.k-reveal-line > \* \{[^}]*timeline-trigger/);
  });
  test("parallax moves a picture with the scroll", () => {
    const r = one(`<div s="clip"><img src="a.jpg" alt="Calpe" width="16" height="9" s="ratio 16:9 cover parallax"></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain("animation-name: k-parallax;");
    expect(r.css).toContain("scale: 1.14;");
  });
  test("parallax 12 moves it further, enlarged by twice that so its edges stay hidden", () => {
    const r = one(`<div s="clip"><img src="a.jpg" alt="Calpe" width="16" height="9" s="ratio 16:9 cover parallax 12"></div>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-ratio-16-9 k-cover k-parallax-12"`);
    expect(r.css).toContain("@keyframes k-parallax-12 {\n  from { translate: 0 -12%; }\n  to { translate: 0 12%; }\n}");
    expect(r.css).toMatch(/\.k-parallax-12 \{\n\s+scale: 1\.26;\n\s+animation-name: k-parallax-12;/);
    expect(r.css).not.toContain("@keyframes k-parallax {");
  });
  test("parallax alone is 6, as before, and each amount used gets its own rule", () => {
    const r = one(`<div s="clip"><img src="a.jpg" alt="A" width="4" height="3" s="parallax"></div><div s="clip"><img src="b.jpg" alt="B" width="4" height="3" s="parallax 16"></div>`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain("@keyframes k-parallax {\n  from { translate: 0 -6%; }\n  to { translate: 0 6%; }\n}");
    expect(r.css).toMatch(/\.k-parallax \{\n\s+scale: 1\.14;/);
    expect(r.css).toMatch(/\.k-parallax-16 \{\n\s+scale: 1\.34;/);
  });
  test("parallax amount mistakes", () => {
    const found = (s: string) => one(`<div s="clip"><img src="a.jpg" alt="A" width="4" height="3" s="${s}"></div>`).found.map((f) => f.slice(2));
    expect(found("parallax 13")).toEqual([["parallax 13 — how far the picture moves, in % of its height: 2 to 16 in steps of 2 (parallax alone is 6)", "parallax 14"]]);
    expect(found("parallax 40")[0]?.[1]).toBe("parallax 16");
    // The number goes with the word, so it isn't reported again as stray.
    expect(found("md:parallax 12")).toHaveLength(1);
  });
  test("a k-parallax-12 class written by hand is read back", () => {
    const r = one(`<div class="clip"><img src="a.jpg" alt="A" width="4" height="3" class="k-parallax-12"></div>`);
    expect(r.css).toContain("@keyframes k-parallax-12");
  });
  test("two motions on one element: a warning", () => {
    expect(one(`<img src="a.jpg" alt="A" width="4" height="3" s="reveal open parallax">`).found.map((f) => f[2])).toEqual(["reveal open and parallax on one element: only one of them plays"]);
  });
});

describe("reveal inside an SVG", () => {
  test("lets the SVG watch the page for its letters", () => {
    const r = one(`<svg viewBox="0 0 100 20" role="presentation" s="clip"><text x="0" y="18" s="reveal">A</text><text x="20" y="18" s="reveal delay 50">B</text></svg>`);
    const css = r.css.replace(/\s+/g, " ");
    expect(css).toContain(":where(svg:has(.k-reveal)) { trigger-scope: --k-in; timeline-trigger: --k-in view() entry 15% exit 100%; }");
    expect(css).toContain("svg .k-reveal { trigger-scope: none; timeline-trigger: none; }");
    expect(css).toContain("svg .k-reveal { animation-timeline: --k-svg; }");
  });
});

describe("duration", () => {
  test("sets how long enter and reveal play", () => {
    const r = one(`<h2 s="reveal delay 300 duration 1600">A</h2>`);
    expect(r.css).toContain("--k-duration: 1600ms;");
    expect(r.css).toContain("animation-duration: var(--k-duration, 0.9s);");
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
  test("takes milliseconds in steps of 50, 200 to 3000", () => {
    const r = one(`<h2 s="reveal duration 125">A</h2>`);
    expect(r.diagnostics.some((d) => d.message.includes("duration needs milliseconds"))).toBe(true);
  });
  test("can't change by breakpoint", () => {
    const r = one(`<h2 s="reveal md:duration 1200">A</h2>`);
    expect(r.diagnostics.length).toBeGreaterThan(0);
  });
});
