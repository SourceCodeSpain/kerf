import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { get } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { parseArgs, run } from "../src/cli/run.js";
import { injectLiveScript, liveScriptTag, startLiveServer } from "../src/node/live.js";

let cwd: string;
let out: string[];
let err: string[];

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "kerf-cli-"));
  out = [];
  err = [];
});
afterEach(() => rm(cwd, { recursive: true, force: true }));

const read = (p: string) => readFile(join(cwd, p), "utf8");

const kerf = (...argv: string[]) =>
  run(argv, { cwd, out: (t) => out.push(t), err: (t) => err.push(t) });

/** A config without `import "kerf"`, since the temp folder has no node_modules. */
async function project(config = `{ brand: { hue: 250 } }`, files: Record<string, string> = {}) {
  await writeFile(join(cwd, "kerf.config.js"), `export default ${config};\n`);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(cwd, path, ".."), { recursive: true });
    await writeFile(join(cwd, path), content);
  }
}

describe("arguments", () => {
  test("parse commands, flags and inline values", () => {
    expect(parseArgs(["build", "--config=a.js"])).toMatchObject({ command: "build", config: "a.js" });
    expect(parseArgs(["init", "--hue", "45", "--force"])).toMatchObject({ command: "init", hue: "45", force: true });
    expect(parseArgs(["check", "--nope"]).unknown).toEqual(["--nope"]);
    expect(parseArgs(["lsp", "--stdio", "--clientProcessId=42"])).toMatchObject({ command: "lsp", stdio: true, unknown: ["--clientProcessId=42"] });
  });

  test("help, version, unknown commands and options", async () => {
    expect(await kerf("--help")).toBe(0);
    expect(out.join()).toContain("kerf <command>");
    expect(await kerf()).toBe(1);
    expect(await kerf("-v")).toBe(0);
    expect(out.at(-1)).toMatch(/^\d+\.\d+\.\d+/);
    expect(await kerf("bild")).toBe(1);
    expect(err.at(-1)).toContain('did you mean "kerf build"');
    expect(await kerf("check", "--bogus")).toBe(1);
    expect(err.at(-1)).toContain("unknown option: --bogus");
  });
});

describe("kerf init", () => {
  test("writes a config and a starter page that builds cleanly", async () => {
    expect(await kerf("init", "--hue", "45")).toBe(0);
    // No "type": "module" package.json here, so .mjs (no Node warning).
    const config = await readFile(join(cwd, "kerf.config.mjs"), "utf8");
    expect(config).toContain('import { defineConfig } from "@kerfcss/kerf"');
    expect(config).toContain("hue: 45");
    expect(existsSync(join(cwd, "src/index.html"))).toBe(true);

    // The template imports "kerf", which a temp folder can't resolve; swap in a plain export.
    await writeFile(join(cwd, "kerf.config.mjs"), `export default { brand: { hue: 45 } };\n`);
    expect(await kerf("build")).toBe(0);
    expect(err).toEqual([]);
  });

  test("writes kerf.config.js in a \"type\": \"module\" project", async () => {
    await writeFile(join(cwd, "package.json"), `{ "type": "module" }`);
    expect(await kerf("init")).toBe(0);
    expect(existsSync(join(cwd, "kerf.config.js"))).toBe(true);
    expect(existsSync(join(cwd, "kerf.config.mjs"))).toBe(false);
  });

  test("won't overwrite without --force, and leaves an existing src/ alone", async () => {
    await project(undefined, { "src/a.html": "<p>mine</p>" });
    expect(await kerf("init")).toBe(1);
    expect(err.at(-1)).toContain("already exists");
    expect(await kerf("init", "--force")).toBe(0);
    expect(existsSync(join(cwd, "src/index.html"))).toBe(false);
  });

  test("writes AGENTS.md for AI coding agents, and leaves an existing one alone", async () => {
    expect(await kerf("init")).toBe(0);
    expect(await read("AGENTS.md")).toContain("npx kerf check --json");
    await writeFile(join(cwd, "AGENTS.md"), "mine");
    expect(await kerf("init", "--force")).toBe(0);
    expect(await read("AGENTS.md")).toBe("mine");
    expect(out.join("\n")).toContain("AGENTS.md exists");
  });

  test("in a Next.js app: input is the app folder, kerf-env.d.ts for TSX, and the next steps", async () => {
    await writeFile(join(cwd, "package.json"), `{ "dependencies": { "next": "16.5.0" } }`);
    await writeFile(join(cwd, "tsconfig.json"), `{}`);
    await mkdir(join(cwd, "app"));
    await writeFile(join(cwd, "app/globals.css"), "");
    expect(await kerf("init")).toBe(0);
    const config = await read("kerf.config.mjs");
    expect(config).toContain(`input: "app",`);
    expect(config).not.toContain("outDir");
    expect(await read("kerf-env.d.ts")).toBe(`/// <reference types="@kerfcss/kerf/jsx" />\n`);
    expect(existsSync(join(cwd, "src/index.html"))).toBe(false);
    expect(out.join("\n")).toContain("withKerf");
    expect(out.join("\n")).toContain("app/globals.css: @kerf;");
  });

  test("in a Vite app: input is src, src/kerf-env.d.ts for TSX, the plugin as the next step", async () => {
    await writeFile(join(cwd, "package.json"), `{ "type": "module", "devDependencies": { "vite": "8.0.0" } }`);
    await writeFile(join(cwd, "tsconfig.json"), `{}`);
    await mkdir(join(cwd, "src"));
    expect(await kerf("init")).toBe(0);
    const config = await read("kerf.config.js");
    expect(config).toContain(`input: "src",`);
    expect(config).not.toContain("outDir");
    expect(await read("src/kerf-env.d.ts")).toBe(`/// <reference types="@kerfcss/kerf/jsx" />\n`);
    expect(existsSync(join(cwd, "src/index.html"))).toBe(false);
    expect(out.join("\n")).toContain(`import kerf from "@kerfcss/kerf/vite"`);
  });

  test("the next step names npx kerf build", async () => {
    expect(await kerf("init")).toBe(0);
    expect(out.at(-1)).toContain("npx kerf build");
  });

  test("rejects a bad hue", async () => {
    expect(await kerf("init", "--hue", "400")).toBe(1);
    expect(existsSync(join(cwd, "kerf.config.js"))).toBe(false);
  });
});

describe("kerf check / build", () => {
  test("include tags outside .html are a warning, not silently copied", async () => {
    await project(undefined, { "src/a.php": `<?php $x = 1; ?>\n<kerf-layout src="_l.html"><p>x</p></kerf-layout>` });
    expect(await kerf("check")).toBe(0);
    expect(out.concat(err).join("\n")).toMatch(/src\/a\.php:2 .*only work in \.html files/);
  });

  const bad = `<div s="card">\n  <p s="pad 13">x</p>\n</div>\n`;
  const good = `<main s="stack 16">\n  <a s="button primary" href="#">Go</a>\n</main>\n`;

  test("check reports file:line diagnostics and exits 1", async () => {
    await project(undefined, { "src/a.html": bad });
    expect(await kerf("check")).toBe(1);
    expect(err.join("\n")).toContain("✗ src/a.html:2  pad 13 — not in space scale → nearest: 12 or 16");
    expect(err.at(-1)).toContain("1 HTML file, 1 error");
  });

  test(".js and .mjs that use s= in JSX are checked and built; other JavaScript is copied as it is", async () => {
    const util = `export const html = '<p s="pad 13">';\n`;
    await project(`{ brand: { hue: 250 }, input: "app", outDir: "out" }`, {
      "app/page.js": `export default function Page() {\n  return <main s="stack 16 pad 13">Hi</main>;\n}\n`,
      "app/util.js": util,
    });
    expect(await kerf("check")).toBe(1);
    expect(err.join("\n")).toContain("✗ app/page.js:2  pad 13 — not in space scale → nearest: 12 or 16");
    expect(err.join("\n")).not.toContain("util.js");
    await writeFile(join(cwd, "app/page.js"), `export default () => <main s="stack 16">Hi</main>;\n`);
    expect(await kerf("build")).toBe(0);
    expect(await read("out/page.js")).toBe(`export default () => <main className="k-stack-16">Hi</main>;\n`);
    expect(await read("out/util.js")).toBe(util);
  });

  test("--json prints one result an agent can read", async () => {
    await project(undefined, { "src/a.html": bad });
    expect(await kerf("check", "--json")).toBe(1);
    expect(err).toEqual([]);
    const r = JSON.parse(out.join(""));
    expect(r).toMatchObject({ ok: false, command: "check", errors: 1, warnings: 0 });
    expect(r.diagnostics[0]).toMatchObject({ line: 2, rule: "syntax", severity: "error", message: "pad 13 — not in space scale", suggestion: "nearest: 12 or 16" });
    expect(r.diagnostics[0].file).toMatch(/src[\\/]a\.html$/);
  });

  test("build --json lists what it wrote; --json with --watch is refused", async () => {
    await project(undefined, { "src/b.html": good });
    expect(await kerf("build", "--json")).toBe(0);
    const r = JSON.parse(out.join(""));
    expect(r).toMatchObject({ ok: true, command: "build", errors: 0, diagnostics: [] });
    expect(r.written.length).toBeGreaterThan(0);
    expect(await kerf("build", "--json", "--watch")).toBe(1);
    expect(err.at(-1)).toContain("--json can't be used with --watch");
  });

  test("build with errors writes nothing", async () => {
    await project(undefined, { "src/a.html": bad, "src/b.html": good });
    expect(await kerf("build")).toBe(1);
    expect(err.at(-1)).toContain("nothing written");
    expect(existsSync(join(cwd, "dist"))).toBe(false);
  });

  test("build writes kerf.js next to the stylesheet only when a page uses tabs", async () => {
    const page = (body: string) => `<!doctype html><html lang="en"><head><title>T</title><link rel="stylesheet" href="/kerf.css"><script src="/kerf.js" defer></script></head><body>${body}</body></html>`;
    await project(undefined, { "src/index.html": page(`<p>Hi</p>`) });
    expect(await kerf("build")).toBe(0);
    expect(existsSync(join(cwd, "dist/kerf.js"))).toBe(false);
    await writeFile(join(cwd, "src/index.html"), page(`<div s="tabs"><div aria-label="Plans"><button>A</button><button>B</button></div><p>a</p><p>b</p></div>`));
    expect(await kerf("build")).toBe(0);
    const js = await read("dist/kerf.js");
    expect(() => new Function(js)).not.toThrow();
    expect(js).toContain("tablist");
    expect(await read("dist/index.html")).toMatch(/src="\/kerf\.js\?v=[0-9a-f]{10}"/);
  });

  test("build writes HTML, copies assets, and writes the stylesheet", async () => {
    await project(undefined, { "src/b.html": good, "src/sub/c.html": `<p s="text-muted">x</p>`, "src/img/a.png": "PNG" });
    expect(await kerf("build")).toBe(0);
    expect(out.at(-1)).toMatch(/^✓ 2 HTML files → dist\/ \(4 files, dist\/kerf\.css [\d.]+ kB\)$/);
    expect(await readFile(join(cwd, "dist/b.html"), "utf8")).toContain(`class="k-button k-button--primary"`);
    expect(await readFile(join(cwd, "dist/sub/c.html"), "utf8")).toBe(`<p class="k-fg-text-muted">x</p>`);
    expect(await readFile(join(cwd, "dist/img/a.png"), "utf8")).toBe("PNG");
    const css = await readFile(join(cwd, "dist/kerf.css"), "utf8");
    expect(css).toContain(".k-button--primary {");
    expect(css).toContain(".k-fg-text-muted {");
  });

  test("your own CSS is checked and copied as written", async () => {
    const css = `.hero {\n  padding: 13px;\n}\n`;
    await project(undefined, { "src/b.html": good, "src/site.css": css });
    expect(await kerf("build")).toBe(0);
    expect([...out, ...err].join("\n")).toContain("src/site.css:2  padding: 13px — 13px not in space scale → try var(--k-space-12) or var(--k-space-16)");
    expect(await read("dist/site.css")).toBe(css);
  });

  test("stylesheet links get a content hash, which changes with the CSS", async () => {
    const head = `<link rel="stylesheet" href="/kerf.css"><link rel=stylesheet href='../kerf.css'>` +
      `<link rel="stylesheet" href="/mykerf.css"><link rel="stylesheet" href="/kerf.css?keep">`;
    await project(undefined, { "src/a.html": `${head}<p s="pad 8">x</p>` });
    expect(await kerf("build")).toBe(0);
    const first = await read("dist/a.html");
    const v = /href="\/kerf\.css\?v=([0-9a-f]{10})"/.exec(first)?.[1];
    expect(v).toBeDefined();
    expect(first).toContain(`href='../kerf.css?v=${v}'`);
    expect(first).toContain(`href="/mykerf.css"`);
    expect(first).toContain(`href="/kerf.css?keep"`);

    await writeFile(join(cwd, "src/a.html"), `${head}<p s="pad 16">x</p>`);
    expect(await kerf("build")).toBe(0);
    const second = /href="\/kerf\.css\?v=([0-9a-f]{10})"/.exec(await read("dist/a.html"))?.[1];
    expect(second).toBeDefined();
    expect(second).not.toBe(v);
  });

  test("templates are compiled and written too; the summary counts them", async () => {
    await project(undefined, {
      "src/index.html": good,
      "src/header.php": `<header s="row 16 justify between"><?php the_title(); ?></header>`,
      "src/views/a.blade.php": `<p s="text-muted">{{ $x }}</p>`,
      "src/views/b.edge": `@if(x)\n<p s="text-muted">{{ x }}</p>\n@end`,
      "src/app.ts": `export const a = 1;`,
    });
    expect(await kerf("build")).toBe(0);
    expect(out.at(-1)).toMatch(/^✓ 1 HTML file and 3 templates → dist\/ /);
    expect(await read("dist/header.php")).toBe(`<header class="k-row-16 k-justify-between"><?php the_title(); ?></header>`);
    expect(await read("dist/views/a.blade.php")).toBe(`<p class="k-fg-text-muted">{{ $x }}</p>`);
    expect(await read("dist/views/b.edge")).toBe(`@if(x)\n<p class="k-fg-text-muted">{{ x }}</p>\n@end`);
    expect(await read("dist/app.ts")).toBe(`export const a = 1;`);
    expect(await read("dist/kerf.css")).toContain(".k-justify-between {");
  });

  test("input, outDir and css names come from the config", async () => {
    await project(`{ brand: { hue: 250 }, input: "pages", outDir: "public", css: "site.css" }`, { "pages/i.html": good });
    expect(await kerf("build")).toBe(0);
    expect(existsSync(join(cwd, "public/i.html"))).toBe(true);
    expect(existsSync(join(cwd, "public/site.css"))).toBe(true);
  });

  test("--config points at another file", async () => {
    await writeFile(join(cwd, "other.mjs"), `export default { brand: { hue: 10 }, input: "." , outDir: "out" };\n`);
    await mkdir(join(cwd, "x"));
    expect(await kerf("check", "--config", "other.mjs")).toBe(0);
  });
});

describe("guards", () => {
  // Each case gets its own folder: Vitest's module loader caches config
  // imports by path and ignores the ?v= content hash that plain Node honours.
  const fresh = async () => {
    await rm(cwd, { recursive: true, force: true });
    cwd = await mkdtemp(join(tmpdir(), "kerf-cli-"));
  };

  test("missing config, missing input, bad hue, bad config shape", async () => {
    expect(await kerf("check")).toBe(1);
    expect(err.at(-1)).toMatch(/no kerf\.config\.js or kerf\.config\.mjs in .* — run "kerf init"/);

    await project();
    expect(await kerf("check")).toBe(1);
    expect(err.at(-1)).toContain("input folder not found: src");

    await fresh();
    await project(`{ brand: { hue: "orange" } }`, { "src/a.html": "" });
    expect(await kerf("check")).toBe(1);
    expect(err.at(-1)).toContain("brand.hue must be a number");

    await fresh();
    await writeFile(join(cwd, "kerf.config.js"), `export const x = 1;\n`);
    expect(await kerf("check")).toBe(1);
    expect(err.at(-1)).toContain("must export default defineConfig");
  });

  test("build refuses an outDir that overlaps input or the project", async () => {
    for (const outDir of [".", "src", "src/out", ".."]) {
      await fresh();
      await project(`{ brand: { hue: 250 }, outDir: ${JSON.stringify(outDir)} }`, { "src/a.html": "<p>x</p>" });
      expect(await kerf("build"), outDir).toBe(1);
    }
    expect(existsSync(join(cwd, "src/out"))).toBe(false);
  });

  test("config errors stop the build too", async () => {
    await project(`{ brand: { hue: 250 }, color: { accent: "brand.650" } }`, { "src/a.html": "<p>x</p>" });
    expect(await kerf("build")).toBe(1);
    expect(err.join("\n")).toContain('✗ kerf.config.js  "brand.650": 650 is not a palette step → try brand.600');
  });
});

describe("--watch", () => {
  /** Wait until `check` holds, polling: file events arrive asynchronously. */
  const until = async (check: () => boolean, what: string, ms = 5000) => {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}\nout: ${out.join("\n")}\nerr: ${err.join("\n")}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const lines = () => [...out, ...err].join("\n");
  const count = (re: RegExp) => (lines().match(re) ?? []).length;

  test("parses -w and --watch", () => {
    expect(parseArgs(["build", "-w"]).watch).toBe(true);
    expect(parseArgs(["check", "--watch"]).watch).toBe(true);
  });

  test("rebuilds on change, writes only what changed, keeps the last good build, removes deleted outputs", async () => {
    await project(undefined, { "src/a.html": `<p s="pad 8">a</p>`, "src/b.php": `<p s="pad 8"><?= $b ?></p>`, "src/x.png": "PNG" });
    const stop = new AbortController();
    const done = run(["build", "--watch"], { cwd, out: (t) => out.push(t), err: (t) => err.push(t), signal: stop.signal });
    try {
      await until(() => count(/^✓/gm) === 1, "first build");
      expect(out.join("\n")).toContain("4 of 4 files written");

      // One template changes: it and the stylesheet are rewritten, nothing else.
      await writeFile(join(cwd, "src/b.php"), `<p s="pad 16"><?= $b ?></p>`);
      await until(() => count(/^✓/gm) === 2, "rebuild");
      // macOS can also report, late, files written just before the watch began.
      expect(lines()).toMatch(/src\/b\.php\b.* changed/);
      expect(out.at(-1)).toContain("2 of 4 files written");
      expect(await read("dist/b.php")).toBe(`<p class="k-pad-16"><?= $b ?></p>`);

      // An error: reported, output left as it was.
      await writeFile(join(cwd, "src/b.php"), `<p s="pad 13"><?= $b ?></p>`);
      await until(() => /kept the last good build/.test(lines()), "error report");
      expect(lines()).toContain("pad 13 — not in space scale");
      expect(await read("dist/b.php")).toBe(`<p class="k-pad-16"><?= $b ?></p>`);

      // Fixed, and a file deleted: its output goes too.
      await writeFile(join(cwd, "src/b.php"), `<p s="pad 24"><?= $b ?></p>`);
      await rm(join(cwd, "src/x.png"));
      await until(() => count(/^✓/gm) === 3 && !existsSync(join(cwd, "dist/x.png")), "recovery");
      expect(await read("dist/b.php")).toBe(`<p class="k-pad-24"><?= $b ?></p>`);
    } finally {
      stop.abort();
    }
    expect(await done).toBe(0);
  }, 20_000); // several rebuilds; slow CI runners need more than the default 5s

  test("saves through a temp file renamed over the page are seen, and so are saves after them", async () => {
    await project(undefined, { "src/index.html": `<p s="pad 8">a</p>` });
    const stop = new AbortController();
    const done = run(["build", "--watch"], { cwd, out: (t) => out.push(t), err: (t) => err.push(t), signal: stop.signal });
    // How gedit and others save: write a dot-file, rename it over the page.
    const save = async (html: string) => {
      await writeFile(join(cwd, "src/.goutputstream-X1"), html);
      await rename(join(cwd, "src/.goutputstream-X1"), join(cwd, "src/index.html"));
    };
    try {
      await until(() => count(/^✓/gm) === 1, "first build");
      await save(`<p s="pad 16">a</p>`);
      await until(() => count(/^✓/gm) >= 2, "rebuild after a rename save");
      expect(await read("dist/index.html")).toContain("k-pad-16");
      // The page is named, not the temp file.
      expect(lines()).toMatch(/src\/index\.html changed/);
      expect(lines()).not.toContain("goutputstream");
      await save(`<p s="pad 24">a</p>`);
      await until(() => count(/^✓/gm) >= 3, "rebuild after a second rename save");
      await writeFile(join(cwd, "src/index.html"), `<p s="pad 32">a</p>`);
      await until(() => count(/^✓/gm) >= 4, "rebuild after a plain write");
      expect(await read("dist/index.html")).toContain("k-pad-32");
    } finally {
      stop.abort();
    }
    expect(await done).toBe(0);
  }, 20_000);

  test("a config change rebuilds everything; a broken config doesn't stop watching", async () => {
    await project(`{ brand: { hue: 250 } }`, { "src/a.html": `<p s="pad 8">a</p>` });
    const stop = new AbortController();
    const done = run(["check", "-w"], { cwd, out: (t) => out.push(t), err: (t) => err.push(t), signal: stop.signal });
    try {
      await until(() => count(/checked/g) === 1, "first check");
      await writeFile(join(cwd, "kerf.config.js"), `export default { brand: { hue: "x" } };\n`);
      await until(() => /brand\.hue must be a number/.test(lines()), "config error");
      await writeFile(join(cwd, "kerf.config.js"), `export default { brand: { hue: 250 }, space: [0, 4, 12] };\n`);
      await until(() => /pad 8 — not in space scale/.test(lines()), "recheck with the new scale");
    } finally {
      stop.abort();
    }
    expect(await done).toBe(0);
  });
});

describe("--live", () => {
  const tag = liveScriptTag(35729);

  test("parses --live (implies --watch) and --port", () => {
    expect(parseArgs(["build", "--live"])).toMatchObject({ live: true, watch: true });
    expect(parseArgs(["build", "--live", "--port", "4000"])).toMatchObject({ port: "4000" });
  });

  test("the script goes before the last </body>, or </html>, of pages only", () => {
    expect(injectLiveScript(`<html><body><p>a</p></body></html>`, "html", tag)).toBe(`<html><body><p>a</p>${tag}\n</body></html>`);
    expect(injectLiveScript(`<p>a</p></html>`, "php", tag)).toBe(`<p>a</p>${tag}\n</html>`);
    // Partials, components and pages that already have it are left alone.
    expect(injectLiveScript(`<p>a</p>`, "html", tag)).toBe(`<p>a</p>`);
    expect(injectLiveScript(`<div></body></div>`, "jsx", tag)).toBe(`<div></body></div>`);
    const once = injectLiveScript(`<body></body>`, "html", tag);
    expect(injectLiveScript(once, "html", tag)).toBe(once);
  });

  test("a page that connects while the build is broken gets the errors, and not after a fix", async () => {
    const server = await startLiveServer(0);
    /** Connect, and collect what arrives in the first 200ms. */
    const connect = () =>
      new Promise<string>((ok) => {
        get(`http://127.0.0.1:${server.port}/__kerf/events`, (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (c: string) => (body += c));
          setTimeout(() => (res.destroy(), ok(body)), 200);
        });
      });
    try {
      server.send({ type: "errors", lines: ["pad 13"] });
      expect(await connect()).toContain(`"errors"`);
      server.send({ type: "reload" });
      expect(await connect()).not.toContain(`"errors"`);
    } finally {
      await server.close();
    }
  });

  test("--live needs build; --port needs --live", async () => {
    await project();
    expect(await kerf("check", "--live")).toBe(1);
    expect(err.at(-1)).toContain("--live needs kerf build");
    expect(await kerf("build", "--port", "4000")).toBe(1);
    expect(err.at(-1)).toContain("--port is for --live");
  });

  test("tells open pages to swap CSS, reload or show errors; removes the script on stop", async () => {
    await project(undefined, {
      "src/index.html": `<!doctype html><html lang="en"><head><title>a</title></head><body><p s="pad 8">a</p></body></html>`,
      "src/_part.html": `<p s="pad 8">part</p>`,
      "src/own.css": `p { color: red; }`,
    });
    const stop = new AbortController();
    const done = run(["build", "--live", "--port", "0"], { cwd, out: (t) => out.push(t), err: (t) => err.push(t), signal: stop.signal });
    const messages: { type: string; lines?: string[] }[] = [];
    let close = () => {};
    const wait = async (check: () => boolean, what: string) => {
      const end = Date.now() + 10_000;
      while (!check()) {
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}\nmessages: ${JSON.stringify(messages)}\nout: ${out.join("\n")}\nerr: ${err.join("\n")}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    try {
      await wait(() => /localhost:\d+/.test(out.join("\n")) && out.some((l) => l.startsWith("✓")), "first build");
      const port = Number(/localhost:(\d+)/.exec(out.join("\n"))![1]);
      const html = await read("dist/index.html");
      expect(html).toContain(liveScriptTag(port) + "\n</body>");

      // The client script is served, and the events stream connects.
      const script = await new Promise<string>((ok) => get(`http://127.0.0.1:${port}/__kerf/live.js`, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => ok(body));
      }));
      expect(script).toContain("/__kerf/events");
      await new Promise<void>((ok) => {
        const req = get(`http://127.0.0.1:${port}/__kerf/events`, (res) => {
          let buffer = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => {
            buffer += chunk;
            for (let i; (i = buffer.indexOf("\n\n")) >= 0; buffer = buffer.slice(i + 2)) {
              const data = buffer.slice(0, i).split("\n").find((l) => l.startsWith("data: "));
              if (data) messages.push(JSON.parse(data.slice(6)));
            }
          });
          ok();
        });
        close = () => req.destroy();
      });

      // Only CSS changed: swap stylesheets.
      await writeFile(join(cwd, "src/own.css"), `p { color: blue; }`);
      await wait(() => messages.some((m) => m.type === "css"), "css");
      expect(messages.some((m) => m.type === "reload")).toBe(false);

      // The markup changed: reload.
      await writeFile(join(cwd, "src/index.html"), `<!doctype html><html lang="en"><head><title>a</title></head><body><p s="pad 8">b</p></body></html>`);
      await wait(() => messages.some((m) => m.type === "reload"), "reload");

      // A broken build: the errors.
      await writeFile(join(cwd, "src/index.html"), `<!doctype html><html lang="en"><head><title>a</title></head><body><p s="pad 13">b</p></body></html>`);
      await wait(() => messages.some((m) => m.type === "errors"), "errors");
      expect(messages.find((m) => m.type === "errors")!.lines!.join("\n")).toContain("pad 13");
      // A fragment without </body> doesn't get the script.
      expect(await read("dist/_part.html")).toBe(`<p class="k-pad-8">part</p>`);
    } finally {
      close();
      stop.abort();
    }
    expect(await done).toBe(0);
    // Stopped while broken: the warning says the script is still there.
    expect(err.join("\n")).toContain("still load the live reload script");

    // A clean stop after a good build removes it.
    await writeFile(join(cwd, "src/index.html"), `<!doctype html><html lang="en"><head><title>a</title></head><body><p s="pad 8">c</p></body></html>`);
    const again = new AbortController();
    const second = run(["build", "--live", "--port", "0"], { cwd, out: (t) => out.push(t), err: (t) => err.push(t), signal: again.signal });
    await wait(() => out.filter((l) => l.startsWith("✓")).length >= 3, "second session");
    expect(await read("dist/index.html")).toContain("/__kerf/live.js");
    again.abort();
    expect(await second).toBe(0);
    expect(await read("dist/index.html")).not.toContain("/__kerf/live.js");
  }, 30_000);
});
