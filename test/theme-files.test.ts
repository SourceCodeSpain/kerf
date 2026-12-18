import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import postcss from "postcss";
import { build } from "vite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { KERF_VERSION, buildSystem, compile, satisfies } from "../src/index.js";
import { checkRequires } from "../src/check/theme.js";
import { fontFilePath } from "../src/compiler/system.js";
import { loadConfig, runProject } from "../src/node/project.js";
import kerfPostcss from "../src/postcss.js";
import kerfVite from "../src/vite.js";

describe("version ranges", () => {
  test("npm style", () => {
    const cases: [string, string, boolean][] = [
      ["0.17.0", ">=0.17.0", true],
      ["0.16.3", ">=0.17.0", false],
      ["0.17.4", "^0.17.0", true],
      ["0.18.0", "^0.17.0", false],
      ["1.4.0", "^1.2.0", true],
      ["2.0.0", "^1.2.0", false],
      ["0.0.4", "^0.0.3", false],
      ["0.17.9", "~0.17.1", true],
      ["0.18.0", "~0.17.1", false],
      ["0.17.2", "0.17.x", true],
      ["0.17.2", "0.17", true],
      ["0.18.0", "0.17", false],
      ["0.17.0", ">= 0.17.0 < 1.0.0", true],
      ["1.0.0", ">=0.17.0 <1.0.0", false],
      ["2.1.0", "^0.17.0 || ^2.0.0", true],
      ["3.0.0", "*", true],
      ["0.17.0", "<=0.17", true],
      ["0.17.5", ">0.17", false],
      ["0.18.0", ">0.17", true],
    ];
    for (const [v, range, want] of cases) expect([v, range, satisfies(v, range)]).toEqual([v, range, want]);
    expect(satisfies("0.17.0", "latest")).toBeUndefined();
    expect(satisfies("0.17.0", "")).toBeUndefined();
  });

  test("this Kerf knows its version", () => {
    expect(KERF_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  test("outside the range says which Kerf to get", () => {
    const d = checkRequires(">=0.18.0", "theme warm-local", "kerf.config.js", "0.17.2");
    expect(d?.message).toBe("theme warm-local — made for Kerf >=0.18.0; this is Kerf 0.17.2");
    expect(d?.suggestion).toContain(`@kerfcss/kerf@">=0.18.0"`);
    expect(checkRequires("^0.17.0", "x", "kerf.config.js", "0.17.2")).toBeUndefined();
    expect(checkRequires("soon", "x")?.message).toContain(`isn't a range of versions`);
  });

  test("a theme must say; a template (the config) may", () => {
    const theme = { kerf: "1", meta: { id: "t", name: "T", version: "1.0.0", author: { name: "a" }, license: "free" }, brand: { hue: 10 } };
    const errors = (c: object) => buildSystem(c as never).diagnostics.filter((d) => d.severity === "error");
    expect(errors({ theme }).map((d) => d.message)).toEqual([expect.stringContaining("theme t — no requires")]);
    expect(errors({ theme: { ...theme, requires: ">=99.0.0" } })[0]?.message).toMatch(/^theme t — made for Kerf >=99\.0\.0; this is Kerf \d/);
    expect(errors({ theme: { ...theme, requires: ">=0.1.0" } })).toEqual([]);
    const config = errors({ brand: { hue: 10 }, requires: ">=99.0.0" });
    expect(config[0]).toMatchObject({ rule: "config", message: expect.stringMatching(/^kerf\.config\.js — made for Kerf >=99\.0\.0/) });
    expect(errors({ brand: { hue: 10 }, requires: `>=${KERF_VERSION}` })).toEqual([]);
  });
});

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "kerf-fonts-")));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const FONT = "wOF2 not really a font";
const page = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="/kerf.css"></head><body><main><h1>Hi</h1></main></body></html>\n`;

/** A theme in its own folder (as in node_modules) with its font next to it. */
async function themeWithFont(): Promise<string> {
  await mkdir(join(root, "theme/fonts"), { recursive: true });
  await writeFile(join(root, "theme/fonts/Serif Display.woff2"), FONT);
  await writeFile(
    join(root, "theme/index.mjs"),
    `export default {
  kerf: "1", requires: ">=0.1.0",
  meta: { id: "t", name: "T", version: "1.0.0", author: { name: "a" }, license: "free" },
  brand: { hue: 30, headings: "display" },
  fonts: { display: { family: "Serif Display", generic: "serif", files: [{ file: new URL("./fonts/Serif Display.woff2", import.meta.url), weight: "400 800" }] } },
};\n`,
  );
  return join(root, "theme/index.mjs");
}

describe("font files", () => {
  test("a file: URL or an absolute path, on any OS", () => {
    expect(fontFilePath(new URL("file:///home/a/fonts/x%20y.woff2"))).toBe("/home/a/fonts/x y.woff2");
    expect(fontFilePath("file:///C:/fonts/x.woff2")).toBe("C:/fonts/x.woff2");
    expect(fontFilePath("C:\\fonts\\x.woff2")).toBe("C:\\fonts\\x.woff2");
    expect(fontFilePath("/fonts/x.woff2")).toBe("/fonts/x.woff2");
    expect(fontFilePath("fonts/x.woff2")).toBeUndefined();
    expect(fontFilePath("https://cdn/x.woff2")).toBeUndefined();
  });

  test("compile names them and points @font-face at kerf-fonts/", () => {
    const r = compile(
      { brand: { hue: 30 }, fonts: { display: { family: "D", files: [{ file: "/x/fonts/D.woff2" }, { file: "/y/D.woff2", style: "italic" }] } } },
      [{ path: "a.html", source: page }],
    );
    expect(r.fonts).toEqual([{ path: "/x/fonts/D.woff2", name: "display-D.woff2" }, { path: "/y/D.woff2", name: "display-2-D.woff2" }]);
    expect(r.css).toContain(`src: url("kerf-fonts/display-D.woff2") format("woff2")`);
    expect(r.css).toContain(`src: url("kerf-fonts/display-2-D.woff2") format("woff2")`);
  });

  test("mistakes are errors", () => {
    const errors = buildSystem({ brand: { hue: 30 }, fonts: { d: { family: "D", files: [{ file: "fonts/D.woff2" }, { file: "/D.woff2", src: "/D.woff2" }] } } })
      .diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
    expect(errors).toEqual([
      expect.stringContaining("fonts.d.files[0].file — the font file: a file: URL or an absolute path"),
      expect.stringContaining("fonts.d.files[1] — src or file, not both"),
    ]);
  });

  test("kerf build copies a theme's font next to the stylesheet", async () => {
    const theme = await themeWithFont();
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src/index.html"), page);
    await writeFile(join(root, "kerf.config.mjs"), `import theme from ${JSON.stringify(pathToFileURL(theme).href)};\nexport default { theme };\n`);
    const r = await runProject(root, await loadConfig(root), { write: true });
    expect(r.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(await readFile(join(root, "dist/kerf-fonts/display-Serif-Display.woff2"), "utf8")).toBe(FONT);
    const css = await readFile(join(root, "dist/kerf.css"), "utf8");
    expect(css).toContain(`src: url("kerf-fonts/display-Serif-Display.woff2") format("woff2")`);
    expect(css).toContain("font-family: var(--k-font-headings)");
  });

  test("a missing font file fails the build", async () => {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src/index.html"), page);
    await writeFile(join(root, "kerf.config.mjs"), `export default { brand: { hue: 30 }, fonts: { d: { family: "D", files: [{ file: ${JSON.stringify(join(root, "nope.woff2"))} }] } } };\n`);
    const r = await runProject(root, await loadConfig(root), { write: true });
    expect(r.result.ok).toBe(false);
    expect(r.result.diagnostics.map((d) => d.message)).toContain(`fonts — a font file isn't there: ${join(root, "nope.woff2")}`);
  });

  test("Vite bundles it like any url() in a stylesheet", async () => {
    const theme = await themeWithFont();
    await writeFile(join(root, "index.html"), page.replace(`<link rel="stylesheet" href="/kerf.css">`, ""));
    await writeFile(join(root, "kerf.config.js"), `import theme from ${JSON.stringify(pathToFileURL(theme).href)};\nexport default { theme };\n`);
    await build({ root, configFile: false, logLevel: "silent", plugins: [kerfVite()], build: { outDir: "dist", assetsInlineLimit: 0, rollupOptions: { input: [join(root, "index.html")] } } });
    const assets = await readdir(join(root, "dist/assets"));
    const font = assets.find((f) => f.endsWith(".woff2"));
    expect(font).toBeDefined();
    expect(await readFile(join(root, "dist/assets", font!), "utf8")).toBe(FONT);
    const css = await readFile(join(root, "dist/assets", assets.find((f) => f.endsWith(".css"))!), "utf8");
    expect(css).toContain(`url(/assets/${encodeURI(font!)})`);
  });

  test("PostCSS (Next.js and others) gets a path from the stylesheet, for its bundler", async () => {
    const theme = await themeWithFont();
    await mkdir(join(root, "app"));
    await writeFile(join(root, "app/page.html"), page);
    await writeFile(join(root, "kerf.config.js"), `import theme from ${JSON.stringify(pathToFileURL(theme).href)};\nexport default { theme, input: "app" };\n`);
    const from = join(root, "app/globals.css");
    const out = await postcss([kerfPostcss({ root })]).process("@kerf;\n", { from });
    expect(out.css).toContain(`src: url("../theme/fonts/Serif Display.woff2") format("woff2")`);
  });
});
