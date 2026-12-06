import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, createServer, type InlineConfig } from "vite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import kerf, { type KerfPluginOptions } from "../src/vite.js";

let root: string;
beforeEach(async () => {
  // The real path: Vite resolves ids through symlinks (macOS /var) and
  // Windows short names (RUNNER~1), and its build wants inputs under its root.
  root = await realpath(await mkdtemp(join(tmpdir(), "kerf-vite-")));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const page = (body: string) =>
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>t</title></head>\n<body>\n${body}\n</body></html>\n`;

async function project(files: Record<string, string>, config = `{ brand: { hue: 160 } }`) {
  await writeFile(join(root, "kerf.config.js"), `export default ${config};\n`);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), content);
  }
}

const viteConfig = (input: string[], options?: KerfPluginOptions): InlineConfig => ({
  root,
  configFile: false,
  logLevel: "silent",
  plugins: [kerf(options)],
  build: { outDir: "dist", rollupOptions: { input: input.map((f) => join(root, f)) } },
});

const read = (p: string) => readFile(join(root, p), "utf8");
async function builtCss(): Promise<string> {
  const files = await readdir(join(root, "dist/assets"));
  const css = files.filter((f) => f.endsWith(".css"));
  expect(css).toHaveLength(1);
  return read(`dist/assets/${css[0]}`);
}

describe("vite build", () => {
  test("your own CSS is checked: warnings by default, errors with rules.css", async () => {
    const files = {
      "index.html": page(`<link rel="stylesheet" href="/site.css"><main><h1>Home</h1><p s="pad 8">x</p></main>`),
      "site.css": `.hero {\n  padding: 13px;\n}\n`,
    };
    await project(files);
    await build(viteConfig(["index.html"]));
    expect(await builtCss()).toContain("padding:13px");
    await project(files, `{ brand: { hue: 160 }, rules: { css: "error" } }`);
    await expect(build(viteConfig(["index.html"]))).rejects.toThrow(/site\.css:2 {2}padding: 13px — 13px not in space scale → try var\(--k-space-12\) or var\(--k-space-16\)/);
  });

  test("rewrites every page and emits one stylesheet with what they use between them", async () => {
    await project({
      "index.html": page(`<main s="stack 24"><a href="/about/" s="button primary">About</a></main>`),
      "about/index.html": page(`<main s="card"><p s="text-muted">About</p></main>`),
    });
    await build(viteConfig(["index.html", "about/index.html"]));

    const home = await read("dist/index.html");
    expect(home).toContain(`<main class="k-stack-24"><a href="/about/" class="k-button k-button--primary">`);
    expect(home).toMatch(/<link rel="stylesheet" crossorigin href="\/assets\/[^"]+\.css">/);
    expect(await read("dist/about/index.html")).toContain(`<p class="k-fg-text-muted">`);

    const css = await builtCss();
    for (const cls of ["k-button", "k-button--primary", "k-stack-24", "k-card", "k-fg-text-muted"]) {
      expect(css).toContain(`.${cls}`);
    }
    expect(css).not.toContain(".k-pad-");
  });

  test("errors fail the build with file:line diagnostics", async () => {
    await project({ "index.html": page(`<div s="bg-accent">\n<p s="pad 13">x</p></div>`) });
    const run = build(viteConfig(["index.html"]));
    await expect(run).rejects.toThrow(/index\.html:5 {2}pad 13 — not in space scale → nearest: 12 or 16/);
    await expect(run).rejects.toThrow(/fg:text on bg:accent — contrast/);
  });

  test("config errors fail the build too", async () => {
    await project({ "index.html": page(`<p>x</p>`) }, `{ brand: { hue: 160 }, color: { accent: "brnd.600" } }`);
    await expect(build(viteConfig(["index.html"]))).rejects.toThrow(/unknown palette "brnd" in "brnd\.600" → try brand\.600/);
  });

  test("inject: false, with the stylesheet imported from JS instead", async () => {
    await project({
      "index.html": page(`<p s="semibold">x</p><script type="module" src="/main.js"></script>`),
      "main.js": `import "virtual:kerf.css";\n`,
    });
    await build(viteConfig(["index.html"], { inject: false }));
    const html = await read("dist/index.html");
    expect(html).not.toContain("__kerf.css");
    expect(await builtCss()).toContain(".k-weight-semibold");
  });

  test("JSX components are compiled, and their classes are in the stylesheet", async () => {
    await project({
      "index.html": page(`<div id="app"></div><script type="module" src="/main.jsx"></script>`),
      "main.jsx": `import { App } from "./App.jsx";\nconsole.log(App);\n`,
      "App.jsx": `export const App = ({ open }) => (\n  <main s="max 1024 pad 24">\n    <nav className={open ? "k-show" : "k-hide"} s="row 16">x</nav>\n  </main>\n);\n`,
    });
    await build({ ...viteConfig(["index.html"]), oxc: { jsx: { runtime: "classic" } } } as InlineConfig);
    const js = (await readdir(join(root, "dist/assets"))).find((f) => f.endsWith(".js"))!;
    const code = await read(`dist/assets/${js}`);
    expect(code).toContain("k-max-1024 k-pad-24");
    expect(code).toContain("k-row-16");
    expect(code).not.toMatch(/\bs:\s*"/);
    const css = await builtCss();
    for (const cls of ["k-max-1024", "k-pad-24", "k-row-16", "k-show", "k-hide"]) expect(css).toContain(`.${cls}`);
  });

  test("errors in components fail the build", async () => {
    await project({
      "index.html": page(`<script type="module" src="/App.jsx"></script>`),
      "App.jsx": `export const A = () => <p s="pad 13">x</p>;\n`,
    });
    await expect(build({ ...viteConfig(["index.html"]), oxc: { jsx: { runtime: "classic" } } } as InlineConfig)).rejects.toThrow(
      /App\.jsx:1 +pad 13 — not in space scale/,
    );
  });

  test("files outside the build (outDir, node_modules) are not scanned", async () => {
    await project({
      "index.html": page(`<p s="pad 8">x</p>`),
      "dist/old.html": page(`<p s="pad 13">stale output</p>`),
      "node_modules/pkg/x.html": page(`<p s="pad 13">dependency</p>`),
    });
    await expect(build(viteConfig(["index.html"]))).resolves.toBeDefined();
  });
});

describe("vite dev server", () => {
  test("serves the stylesheet to <link>, shows problems in the overlay, and updates on change", async () => {
    await project({
      "index.html": page(`<a s="button primary">ok</a>`),
      "bad.html": page(`<p s="pad 13">x</p>`),
    });
    const server = await createServer({ ...viteConfig([]), server: { port: 0, ws: false } });
    try {
      await server.pluginContainer.buildStart({});

      const link = await server.transformRequest("/__kerf.css?direct");
      expect(link?.code).toContain(".k-button--primary {");

      const good = await server.transformIndexHtml("/index.html", await read("index.html"));
      expect(good).toContain(`<link rel="stylesheet" href="/__kerf.css">`);
      expect(good).toContain(`class="k-button k-button--primary"`);
      expect(good).not.toContain("ErrorOverlay");

      const bad = await server.transformIndexHtml("/bad.html", await read("bad.html"));
      // Vite moves the inline overlay script into an html-proxy module.
      const proxy = /src="(\/bad\.html\?html-proxy(?:&amp;|&)index=\d+\.js)"/.exec(bad)?.[1];
      expect(proxy).toBeDefined();
      const overlay = await server.transformRequest(proxy!.replace("&amp;", "&"));
      expect(overlay?.code).toContain("new ErrorOverlay(");
      expect(overlay?.code).toContain("bad.html:4  pad 13 — not in space scale");

      // A page edit that adds a class shows up in the next stylesheet request.
      await server.transformIndexHtml("/index.html", page(`<a s="button primary bold">ok</a>`));
      const after = await server.transformRequest("/__kerf.css?direct");
      expect(after?.code).toContain(".k-weight-bold");
    } finally {
      await server.close();
    }
  });
});

describe("vite dev server: components", () => {
  test(".js files are compiled when they use s= in JSX, and left alone otherwise", async () => {
    await project({
      "App.js": `export const A = () => <p s="pad 8">x</p>;\n`,
      "util.js": `export const html = '<p s="pad 12">';\n`,
    });
    // The plugin's own hooks: Vite itself needs telling that .js holds JSX.
    const plugin = kerf();
    type Fn = (...a: unknown[]) => unknown;
    const hook = (h: unknown) => (typeof h === "function" ? h : (h as { handler: Fn }).handler) as Fn;
    const ctx = { error: (m: string) => { throw new Error(m); }, warn: () => {} };
    hook(plugin.configResolved)({ root, build: { outDir: "dist" }, logger: { error() {}, warn() {} } });
    await hook(plugin.buildStart).call(ctx, {});
    const css = () => hook(plugin.load).call(ctx, "/__kerf.css") as string;
    // The first scan found App.js, and not util.js.
    expect(css()).toContain(".k-pad-8");
    expect(css()).not.toContain(".k-pad-12");
    const id = (f: string) => join(root, f).replaceAll("\\", "/");
    const app = (await hook(plugin.transform).call(ctx, await read("App.js"), id("App.js"))) as { code: string };
    expect(app.code).toContain(`<p className="k-pad-8">x</p>`);
    expect(await hook(plugin.transform).call(ctx, await read("util.js"), id("util.js"))).toBeUndefined();
    // s= taken out of App.js: its classes leave the stylesheet.
    expect(await hook(plugin.transform).call(ctx, `export const A = () => <p>x</p>;\n`, id("App.js"))).toBeUndefined();
    expect(css()).not.toContain(".k-pad-8");
  });


  test("a changed s= tells the browser to swap the stylesheet, without a reload", async () => {
    await project({ "App.jsx": `export const A = () => <p s="pad 8">x</p>;\n` });
    const server = await createServer({ ...viteConfig([]), server: { port: 0, ws: false }, oxc: { jsx: { runtime: "classic" } } } as InlineConfig);
    const sent: unknown[] = [];
    const send = server.ws.send.bind(server.ws);
    server.ws.send = ((payload: unknown) => {
      sent.push(payload);
      return send(payload as never);
    }) as typeof server.ws.send;
    try {
      await server.pluginContainer.buildStart({});
      // The page has loaded the component, and the stylesheet through the injected <link>.
      await server.transformRequest("/App.jsx");
      await server.transformRequest("/__kerf.css?direct");
      // The edited component, as Vite transforms it for hot reload (not written
      // to disk, so Vite's own watcher doesn't reload the test page).
      await server.pluginContainer.transform(`export const A = () => <p s="pad 16">x</p>;\n`, join(root, "App.jsx").replaceAll("\\", "/"));
      expect(sent).toContainEqual({
        type: "update",
        updates: [expect.objectContaining({ type: "css-update", path: "/__kerf.css", acceptedPath: "/__kerf.css" })],
      });
      expect(sent).not.toContainEqual(expect.objectContaining({ type: "full-reload" }));
      expect((await server.transformRequest("/__kerf.css?direct"))?.code).toContain(".k-pad-16");
    } finally {
      await server.close();
    }
  });

  test("transforms components, reports errors to the overlay, and updates the stylesheet", async () => {
    await project({ "App.jsx": `export const A = () => <p s="pad 8">x</p>;\n` });
    const server = await createServer({ ...viteConfig([]), server: { port: 0, ws: false }, oxc: { jsx: { runtime: "classic" } } } as InlineConfig);
    const sent: unknown[] = [];
    const send = server.ws.send.bind(server.ws);
    server.ws.send = ((payload: unknown) => {
      sent.push(payload);
      return send(payload as never);
    }) as typeof server.ws.send;
    try {
      await server.pluginContainer.buildStart({});
      const js = await server.transformRequest("/App.jsx");
      expect(js?.code).toContain(`className: "k-pad-8"`);

      // An edit (as the watcher would deliver it) with an error and a new class.
      await writeFile(join(root, "App.jsx"), `export const A = () => <p s="pad 13 bold">x</p>;\n`);
      // The id as Vite writes it: forward slashes, on Windows too.
      await server.pluginContainer.transform(await read("App.jsx"), join(root, "App.jsx").replaceAll("\\", "/"));
      expect(sent).toContainEqual(expect.objectContaining({ type: "error", err: expect.objectContaining({ plugin: "kerf" }) }));
      const css = await server.transformRequest("/__kerf.css?direct");
      expect(css?.code).toContain(".k-weight-bold");
      // The edit replaces what the first scan found (one entry per file, on
      // Windows too, where the scan and Vite spell paths differently).
      expect(css?.code).not.toContain(".k-pad-8");
    } finally {
      await server.close();
    }
  });
});
