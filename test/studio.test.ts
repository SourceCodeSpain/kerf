import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { compile } from "../src/compiler/index.js";
import { parseArgs, run } from "../src/cli/run.js";
import { startLiveServer, type LiveServer } from "../src/node/live.js";
import { axeSource, axeVersion } from "../src/studio/axe.js";
import { dashboard, dashboardDiagnostics } from "../src/studio/dashboard.js";
import { findEditor } from "../src/studio/editor.js";
import { Studio, axeFindings, builtPages, kerfFindings, pageKey, type PageReport } from "../src/studio/index.js";

const config = { brand: { hue: 250 } };
const html = (source: string, path = "src/index.html", sourceAttrs = false) => {
  const r = compile(config, [{ path, source }], "kerf.config.js", [], { sourceAttrs });
  return { html: r.files[0]?.html ?? "", diagnostics: r.diagnostics };
};
const page = (body: string, head = "<title>a</title>") => `<!doctype html><html lang="en"><head>${head}</head><body><main><h1>a</h1>${body}</main></body></html>`;

describe("html: what the browser has to repair", () => {
  test("a missing doctype, <div/>, duplicate attributes", () => {
    const d = html(`<html lang="en"><head><title>a</title></head><body><main><h1>a</h1>\n<div/>\n<p class="a" class="b">x</p></main></body></html>`).diagnostics.filter((d) => d.rule === "html");
    expect(d.map((x) => [x.severity, x.line, x.message.slice(0, 30)])).toEqual([
      ["warning", 1, "the page has no <!doctype html"],
      ["warning", 2, `"/>" doesn't close an HTML ele`],
      ["warning", 3, "the same attribute twice in on"],
    ]);
  });

  test("clean pages, fragments and templates say nothing", () => {
    expect(html(page(`<p>a &amp; b &copy; <img src="a.png" alt="" width="1" height="1"></p>`)).diagnostics.filter((d) => d.rule === "html")).toEqual([]);
    // A partial has no doctype, and that's fine.
    expect(html(`<footer><p>x</p></footer>`, "src/_partials/f.html").diagnostics.filter((d) => d.rule === "html")).toEqual([]);
    // In a template, code can be what looks wrong.
    expect(html(`<div class="a" class="<?= $b ?>"></div>`, "src/a.php").diagnostics.filter((d) => d.rule === "html")).toEqual([]);
  });

  test("unclosed elements, end tags with nothing to close, and </p> after a block", () => {
    const d = html(page(`\n<section><div><span>x</section>\n</article>\n<p><div>a</div></p>\n<ul><li>a<li>b</ul><table><tr><td>1</table>`)).diagnostics.filter((d) => d.rule === "html");
    expect(d.map((x) => [x.line, x.message.slice(0, 40)])).toEqual([
      [2, "<div> isn't closed: the browser closes i"],
      [2, "<span> isn't closed: the browser closes "],
      [3, "</article> doesn't close anything open h"],
      [4, "</p> with no paragraph open (a <div>, li"],
    ]);
    // Comments, scripts and attribute values can hold "</div>".
    expect(html(page(`<!-- </div> --><script>let a = "</div>";</script><p title="</b>">x</p>`)).diagnostics.filter((d) => d.rule === "html")).toEqual([]);
  });
});

describe("data-kerf-src (Studio only)", () => {
  test("off by default", () => {
    expect(html(page(`<p>a</p>`)).html).not.toContain("data-kerf-src");
  });

  test("each element of the page gets its file and line; the head, scripts and SVG's insides don't", () => {
    const out = html(page(`\n<p s="pad 8">a</p>\n<svg viewBox="0 0 1 1" aria-hidden="true"><path d="M0 0"/></svg><script>1</script>`, `<title>a</title><meta charset="utf-8">`), "src/index.html", true).html;
    expect(out).toContain(`<body data-kerf-src="src/index.html:1">`);
    expect(out).toContain(`<p data-kerf-src="src/index.html:2" class="k-pad-8">a</p>`);
    expect(out).toContain(`<svg data-kerf-src="src/index.html:3" viewBox`);
    expect(out).toContain(`<path d="M0 0"/>`);
    expect(out).toContain(`<script>1</script>`);
    expect(out).toContain(`<title>a</title><meta charset="utf-8">`);
    expect(out).toContain(`<html lang="en">`);
  });

  test("tags written by code, and components, are left alone", () => {
    const php = html(`<div><?php if ($a): ?><p>a</p><?php endif; ?><span <?= $x ?>>b</span></div>`, "src/a.php", true).html;
    expect(php).toContain(`<div data-kerf-src="src/a.php:1">`);
    expect(php).toContain(`<p data-kerf-src="src/a.php:1">a</p>`);
    expect(php).toContain(`<span <?= $x ?>>b</span>`);
    // JSX isn't a page Studio loads.
    expect(html(`export default () => <div s="pad 8">a</div>;`, "src/a.jsx", true).html).not.toContain("data-kerf-src");
  });

  test("an element from a partial names the partial", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "kerf-studio-"));
    try {
      await mkdir(join(cwd, "src/_partials"), { recursive: true });
      await writeFile(join(cwd, "kerf.config.js"), `export default { brand: { hue: 250 } };\n`);
      await writeFile(join(cwd, "src/index.html"), page(`\n<kerf-include src="_partials/foot.html"></kerf-include>`));
      await writeFile(join(cwd, "src/_partials/foot.html"), `<footer>\n  <p>foot</p>\n</footer>`);
      const { runProject, loadConfig } = await import("../src/node/project.js");
      const r = await runProject(cwd, await loadConfig(cwd), { write: true, sourceAttrs: true });
      const out = await readFile(join(cwd, "dist/index.html"), "utf8");
      expect(out).toContain(`<footer data-kerf-src="src/_partials/foot.html:1">`);
      expect(out).toContain(`<p data-kerf-src="src/_partials/foot.html:2">foot</p>`);
      expect(builtPages(cwd, join(cwd, "dist"), r.outputs)).toEqual([{ key: "/", source: "src/index.html" }]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

const report = (over: Partial<PageReport> = {}): PageReport => ({
  url: "http://localhost:4000/about/index.html",
  violations: [
    { id: "image-alt", impact: "critical", help: "Images must have alternative text", nodes: [
      { target: ["img"], html: "<img src=a.png>", src: "src/about/index.html:4", exact: true },
      { target: ["#cms > img"], html: "<img src=b.png>", src: "src/about/index.html:9", exact: false },
    ] },
    { id: "region", help: "All page content should be contained by landmarks", nodes: [{ target: ["p"], html: "<p>", src: "src/about/index.html:2", exact: true }] },
  ],
  incomplete: [{ id: "color-contrast", help: "Elements must meet minimum color contrast ratio thresholds", nodes: [{ target: ["h1"], html: "<h1>" }] }],
  files: ["src/about/index.html", "src/_layouts/base.html"],
  ...over,
});

describe("merging the build's checks with axe's", () => {
  const diagnostics = [
    { rule: "names" as const, severity: "error" as const, file: "src/about/index.html", line: 4, message: "<img> has no alt" },
    { rule: "headings" as const, severity: "warning" as const, file: "src/_layouts/base.html", line: 7, message: "skips a level" },
    { rule: "css" as const, severity: "warning" as const, file: "src/own.css", line: 1, message: "raw colour" },
  ];

  test("a page's own problems include its layouts', and nothing else", () => {
    const k = kerfFindings(diagnostics, report().files);
    expect(k.map((f) => f.file)).toEqual(["src/about/index.html", "src/_layouts/base.html"]);
  });

  test("axe's report of the line Kerf already reported is dropped; elements Kerf couldn't see stay", () => {
    const k = kerfFindings(diagnostics, report().files);
    const a = axeFindings(report(), k);
    expect(a.map((f) => [f.rule, f.severity, f.line, f.exact])).toEqual([
      ["image-alt", "warning", 9, false],
      ["region", "warning", 2, true],
      ["color-contrast", "review", undefined, undefined],
    ]);
  });

  test("page keys: /, /index.html and a query are one page", () => {
    expect(pageKey("http://x/")).toBe("/");
    expect(pageKey("http://x/index.html?a=1#b")).toBe("/");
    expect(pageKey("/blog/index.htm")).toBe("/blog/");
    expect(pageKey("/blog/post.html")).toBe("/blog/post.html");
    expect(pageKey("/caf%C3%A9/")).toBe("/café/");
  });
});

describe("axe-core", () => {
  test("is there, unchanged, with its licence notice", () => {
    const src = axeSource();
    expect(src.startsWith("/*! axe v")).toBe(true);
    expect(src.slice(0, 600)).toContain("Mozilla Public");
    expect(axeVersion()).toMatch(/^4\.\d+\.\d+$/);
  });
});

describe("Studio's page", () => {
  test("passes Kerf's own checks", () => {
    expect(dashboardDiagnostics()).toEqual([]);
  });

  test("carries the token, and its CSS has the rows' classes", () => {
    const d = dashboard();
    expect(d.html("abc")).toContain(`<meta name="kerf-token" content="abc">`);
    for (const c of ["k-badge--danger", "k-badge--warning", "k-badge--info", "k-card"]) expect(d.css).toContain(`.${c}`);
  });
});

describe("Studio's server", () => {
  let server: LiveServer;
  let studio: Studio;
  let cwd: string;
  let opened: Array<[string, number]>;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "kerf-studio-"));
    await mkdir(join(cwd, "dist/about"), { recursive: true });
    await mkdir(join(cwd, "src/about"), { recursive: true });
    await writeFile(join(cwd, "dist/about/index.html"), "<!doctype html><title>About</title>");
    await writeFile(join(cwd, "src/about/index.html"), "x");
    opened = [];
    studio = new Studio({ cwd, outDir: join(cwd, "dist"), project: "site", open: (f, l) => (opened.push([f, l]), "test-editor") });
    server = await startLiveServer(0, { studio: true, handle: studio.handle });
    studio.url(server.port);
    studio.update({ diagnostics: [{ rule: "names", severity: "error", file: "src/about/index.html", line: 4, message: "<img> has no alt" }], pages: [{ key: "/about/", source: "src/about/index.html" }] });
  });
  afterEach(async () => {
    studio.close();
    await server.close();
    await rm(cwd, { recursive: true, force: true });
  });

  const call = (path: string, { method = "GET", body, headers = {} }: { method?: string; body?: string; headers?: Record<string, string> } = {}) =>
    new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((ok, fail) => {
      const req = request({ host: "127.0.0.1", port: server.port, path, method, headers: { Host: `localhost:${server.port}`, ...headers } }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => ok({ status: res.statusCode!, body: text, headers: res.headers }));
      });
      req.on("error", fail);
      req.end(body);
    });

  test("live.js runs the audit only for Studio", async () => {
    const script = (await call("/__kerf/live.js")).body;
    expect(script).toContain("/__kerf/axe.js");
    expect(script).toContain("/__kerf/report");
    // An element with id="axe" is window.axe too: only axe-core has run().
    expect(script).toContain(`typeof window.axe?.run === "function"`);
    // Symbols and single characters are measured, on top of axe's own options.
    expect(script).toContain("{ ...own, ignoreUnicode: false, ignoreLength: true }");
    // The whole script is valid JavaScript.
    expect(() => new Function(script)).not.toThrow();
    const plain = await startLiveServer(0);
    try {
      const text = await new Promise<string>((ok) => {
        request({ host: "127.0.0.1", port: plain.port, path: "/__kerf/live.js" }, (res) => {
          let t = "";
          res.on("data", (c) => (t += c));
          res.on("end", () => ok(t));
        }).end();
      });
      expect(text).not.toContain("/__kerf/report");
    } finally {
      await plain.close();
    }
  });

  test("serves axe, the dashboard and the built pages", async () => {
    const axe = await call("/__kerf/axe.js");
    expect(axe.status).toBe(200);
    expect(axe.headers["access-control-allow-origin"]).toBe("*");
    const board = await call("/__kerf/studio/");
    expect(board.body).toContain(studio.token);
    expect(board.headers["access-control-allow-origin"]).toBeUndefined();
    expect((await call("/about")).status).toBe(301);
    expect((await call("/about/")).body).toContain("About");
    expect((await call("/../../etc/passwd")).status).not.toBe(200);
    expect((await call("/nope/")).status).toBe(404);
  });

  test("a report from a page shows with the build's problems", async () => {
    const r = report({ url: `http://localhost:${server.port}/about/` });
    expect((await call("/__kerf/report", { method: "POST", body: JSON.stringify(r), headers: { "Content-Type": "text/plain", Origin: "http://localhost:8000" } })).status).toBe(204);
    const state = JSON.parse((await call("/__kerf/state")).body);
    const about = state.pages.find((p: { key: string }) => p.key === "/about/");
    expect(about.audited).toBeGreaterThan(0);
    expect(about.findings.map((f: { source: string; rule: string }) => `${f.source} ${f.rule}`)).toEqual(["kerf names", "axe region", "axe image-alt", "axe color-contrast"]);
    expect(state.build).toMatchObject({ errors: 1, warnings: 0 });
    // A page on another site is ignored; a broken report is refused.
    await call("/__kerf/report", { method: "POST", body: JSON.stringify(report({ url: "http://example.com/x" })) });
    expect(JSON.parse((await call("/__kerf/state")).body).pages.map((p: { key: string }) => p.key)).toEqual(["/about/"]);
    expect((await call("/__kerf/report", { method: "POST", body: "{" })).status).toBe(400);
  });

  test("answers only to its own name (no DNS rebinding)", async () => {
    expect((await call("/__kerf/state", { headers: { Host: "evil.example:80" } })).status).toBe(403);
    expect((await call("/__kerf/studio/", { headers: { Host: "evil.example" } })).status).toBe(403);
  });

  test("opens files in the editor for the dashboard only", async () => {
    const origin = `http://localhost:${server.port}`;
    const open = (body: object, o: string | null = origin) =>
      call("/__kerf/open", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...(o ? { Origin: o } : {}) } });
    expect((await open({ token: studio.token, file: "src/about/index.html", line: 4 }, "http://evil.example")).status).toBe(403);
    expect((await open({ token: studio.token, file: "src/about/index.html", line: 4 }, null)).status).toBe(403);
    expect((await open({ token: "wrong", file: "src/about/index.html", line: 4 })).status).toBe(403);
    expect((await open({ token: studio.token, file: "../outside.txt", line: 1 })).status).toBe(404);
    expect((await open({ token: studio.token, file: "src/nope.html", line: 1 })).status).toBe(404);
    expect(opened).toEqual([]);
    const ok = await open({ token: studio.token, file: "src/about/index.html", line: 4 });
    expect(JSON.parse(ok.body)).toEqual({ editor: "test-editor" });
    expect(opened).toEqual([[join(cwd, "src/about/index.html"), 4]]);
  });
});

describe("finding the editor", () => {
  test("KERF_EDITOR, and terminal editors skipped", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kerf-editor-"));
    try {
      const exe = process.platform === "win32" ? ".cmd" : "";
      for (const name of ["code", "vim", "phpstorm"]) await writeFile(join(dir, name + exe), "", { mode: 0o755 });
      const env = { PATH: dir, PATHEXT: ".CMD" };
      expect(findEditor({ ...env, KERF_EDITOR: "phpstorm" })?.name).toBe("phpstorm");
      expect(findEditor({ ...env, KERF_EDITOR: "phpstorm" })?.args("/a.html", 3)).toEqual(["--line", "3", "/a.html"]);
      expect(findEditor({ ...env, EDITOR: "vim" })?.name).toBe("code");
      expect(findEditor({ ...env })?.args("/a.html", 3)).toEqual(["-g", "/a.html:3"]);
      expect(findEditor({ PATH: "" })).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("kerf studio", () => {
  test("arguments", () => {
    expect(parseArgs(["studio", "--url", "http://localhost:8000", "--no-open"])).toMatchObject({ command: "studio", url: "http://localhost:8000", open: false });
  });

  test("--url and --no-open are for studio; --url must be an address", async () => {
    const err: string[] = [];
    const io = { cwd: tmpdir(), out: () => {}, err: (t: string) => err.push(t) };
    expect(await run(["build", "--url", "http://localhost:8000"], io)).toBe(1);
    expect(err.at(-1)).toContain("--url is for kerf studio");
    expect(await run(["check", "--no-open"], io)).toBe(1);
    expect(await run(["studio", "--url", "localhost:8000"], io)).toBe(1);
    expect(err.at(-1)).toContain("--url must be an address");
    expect(await run(["studio", "--json"], io)).toBe(1);
  });

  test("builds with source lines, serves Studio, and builds clean on stop", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "kerf-studio-"));
    const out: string[] = [];
    const err: string[] = [];
    try {
      await writeFile(join(cwd, "kerf.config.js"), `export default { brand: { hue: 250 } };\n`);
      await mkdir(join(cwd, "src"));
      await writeFile(join(cwd, "src/index.html"), page(`<p>a</p>`));
      const stop = new AbortController();
      const done = run(["studio", "--port", "0", "--no-open"], { cwd, out: (t) => out.push(t), err: (t) => err.push(t), signal: stop.signal });
      const end = Date.now() + 10_000;
      while (!out.some((l) => l.startsWith("✓"))) {
        if (Date.now() > end) throw new Error(`no build: ${out.join("\n")} ${err.join("\n")}`);
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(out.join("\n")).toMatch(/Kerf Studio: http:\/\/localhost:\d+\/__kerf\/studio\//);
      const built = await readFile(join(cwd, "dist/index.html"), "utf8");
      expect(built).toContain(`<p data-kerf-src="src/index.html:1">a</p>`);
      expect(built).toContain("/__kerf/live.js");
      stop.abort();
      expect(await done).toBe(0);
      const clean = await readFile(join(cwd, "dist/index.html"), "utf8");
      expect(clean).not.toContain("data-kerf-src");
      expect(clean).not.toContain("/__kerf/live.js");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }, 20_000);
});
