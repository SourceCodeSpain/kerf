import { describe, expect, test } from "vitest";
import { compile, type KerfConfig } from "../src/index.js";

const config: KerfConfig = { brand: { hue: 250, radius: 6 } };
const one = (source: string, path = "page.html") => {
  const r = compile(config, [{ path, source }]);
  return {
    ...r,
    html: r.files[0]?.html ?? "",
    found: r.diagnostics.map((d) => [d.line, d.rule, d.severity, d.message, d.suggestion]),
  };
};
const img = (s: string) => `<img src="a.jpg" alt="A" width="1600" height="900" s="${s}">`;

describe("media words", () => {
  test("ratio, cover, contain and round become classes and CSS", () => {
    const r = one(
      [
        img("ratio 16:9 cover round"),
        `<img src="me.jpg" alt="Me" width="96" height="96" s="ratio 1:1 cover round full">`,
        `<video src="v.mp4" s="ratio 4/3 contain"></video>`,
      ].join("\n"),
    );
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-ratio-16-9 k-cover k-round"`);
    expect(r.html).toContain(`class="k-ratio-1-1 k-cover k-round-full"`);
    expect(r.html).toContain(`class="k-ratio-4-3 k-contain"`);
    expect(r.css).toContain(".k-ratio-16-9 {\n  aspect-ratio: 16 / 9;\n}");
    expect(r.css).toContain(".k-cover {\n  object-fit: cover;\n}");
    expect(r.css).toContain(".k-contain {\n  object-fit: contain;\n}");
    expect(r.css).toContain(".k-round {\n  border-radius: var(--k-radius);\n}");
    expect(r.css).toContain(".k-round-full {\n  border-radius: 9999px;\n}");
    expect(r.css).toContain("--k-radius: 0.375rem");
    // Widest shape first, whatever order the page used them in.
    expect(r.css.indexOf(".k-ratio-16-9")).toBeLessThan(r.css.indexOf(".k-ratio-4-3"));
    expect(r.css.indexOf(".k-ratio-4-3")).toBeLessThan(r.css.indexOf(".k-ratio-1-1"));
  });

  test("round works on any element, and ratio can change by breakpoint", () => {
    const r = one(`<div s="card round"><img src="a.jpg" alt="A" width="800" height="800" s="ratio 1:1 md:ratio 16:9 cover"></div>`);
    expect(r.found).toEqual([]);
    expect(r.html).toContain(`class="k-ratio-1-1 k-md-ratio-16-9 k-cover"`);
    expect(r.css).toMatch(/@media \(min-width: 48em\) \{\n  \.k-md-ratio-16-9 \{\n    aspect-ratio: 16 \/ 9;/);
  });

  test("hand-written classes are read back", () => {
    const r = one(`<img src="a.jpg" alt="A" width="10" height="10" class="k-ratio-21-9 k-cover k-round-full">`);
    expect(r.found).toEqual([]);
    expect(r.css).toContain(".k-ratio-21-9 {\n  aspect-ratio: 21 / 9;\n}");
    expect(r.css).toContain(".k-round-full");
  });

  test("mistakes say what to write", () => {
    const r = one([img("ratio"), img("ratio 16x9"), img("16:9 cover"), img("round half"), img("cover contain")].join("\n"));
    expect(r.found).toEqual([
      [1, "syntax", "error", "ratio needs width:height, e.g. ratio 16:9", undefined],
      [2, "syntax", "error", `ratio "16x9" — not width:height in whole numbers`, "ratio 16:9"],
      [3, "syntax", "error", "16:9 — a ratio needs ratio before it", "ratio 16:9"],
      [3, "media", "warning", "cover without ratio does nothing: the image keeps its own shape", "ratio 16:9 cover"],
      [4, "syntax", "error", `unknown "half"`, "width half"],
      [5, "syntax", "error", "cover and contain together — pick one", undefined],
    ]);
  });
});

describe("media checks", () => {
  test("an <img> needs width and height", () => {
    const r = one([`<img src="a.jpg" alt="A">`, `<img src="b.jpg" alt="B" width="400">`, `<img src="c.jpg" alt="C" width="4" height="3" hidden>`].join("\n"));
    expect(r.found).toEqual([
      [1, "media", "error", "<img> has no width or height: the page jumps when it loads", `width="…" height="…" (the file's size in px; s="ratio …" to show it in another shape)`],
      [2, "media", "error", "<img> has no height: the page jumps when it loads", `width="…" height="…" (the file's size in px; s="ratio …" to show it in another shape)`],
    ]);
    expect(r.ok).toBe(false);
  });

  test("template code may supply the size", () => {
    expect(one(`<img src="<?= $src ?>" alt="A" width="<?= $w ?>" height="<?= $h ?>">`, "a.php").found).toEqual([]);
    expect(one(`<img src="a.png" alt="A" <?= $size ?>>`, "a.php").found).toEqual([]);
  });

  test("cover and contain only fit media into a shape", () => {
    const r = one([`<div s="cover">x</div>`, `<img src="a.jpg" alt="A" width="4" height="3" s="contain">`, `<video src="v.mp4" s="screen cover"></video>`].join("\n"));
    expect(r.found).toEqual([
      [1, "media", "warning", "cover on <div> does nothing: it fits an image or video into its box", "cover on the <img> or <video> itself"],
      [2, "media", "warning", "contain without ratio does nothing: the image keeps its own shape", "ratio 16:9 contain"],
    ]);
    expect(r.ok).toBe(true);
  });
});
