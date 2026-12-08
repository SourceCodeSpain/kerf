import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, createServer, type InlineConfig, type Plugin } from "vite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import kerfAstro from "../src/astro.js";
import kerf, { type KerfPluginOptions } from "../src/vite.js";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "kerf-astro-")));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function project(files: Record<string, string>) {
  await writeFile(join(root, "kerf.config.js"), `export default { brand: { hue: 160 } };\n`);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), content);
  }
}

/**
 * Stands in for Astro's own plugin: like astro:build, it is "pre" and turns
 * a .astro file into JavaScript in its transform. Kerf has to get there
 * first, while s= is still markup.
 */
const astroLike: Plugin = {
  name: "astro-like",
  enforce: "pre",
  transform(code, id) {
    if (id.endsWith(".astro")) return { code: `export default ${JSON.stringify(code)};\n`, map: null };
    return undefined;
  },
};

const config = (plugins: Plugin[], input = "main.js"): InlineConfig => ({
  root,
  configFile: false,
  logLevel: "silent",
  plugins,
  build: { outDir: "dist", rollupOptions: { input: join(root, input) } },
});

async function builtJs(): Promise<string> {
  const files = (await readdir(join(root, "dist/assets"))).filter((f) => f.endsWith(".js"));
  return (await Promise.all(files.map((f) => readFile(join(root, "dist/assets", f), "utf8")))).join("\n");
}

describe("Astro", () => {
  test("s= in .astro is compiled before a framework plugin that is also pre", async () => {
    await project({
      "src/Page.astro": `---\nconst title = "Hi";\n---\n<main><h1>{title}</h1><p s="pad 8">x</p></main>\n`,
      "main.js": `import page from "./src/Page.astro";\nconsole.log(page);\n`,
    });
    // Registered after the framework's plugin, as an integration's plugin is.
    await build(config([astroLike, kerf()]));
    const js = await builtJs();
    expect(js).toContain(`<p class="k-pad-8">`);
    expect(js).not.toContain(`s="pad 8"`);
  });

  test("a plugin that served a dev server first still fails the build on errors", async () => {
    await project({
      "src/Bad.astro": `<main><h1>Hi</h1><p s="pad 13">x</p></main>\n`,
      "main.js": `import page from "./src/Bad.astro";\nconsole.log(page);\n`,
    });
    // Astro starts a dev server to sync content, then builds with the same plugins.
    const plugin = kerf();
    const server = await createServer({ ...config([astroLike, plugin]), server: { port: 0, ws: false } });
    await server.pluginContainer.buildStart({});
    await server.close();
    await expect(build(config([astroLike, plugin]))).rejects.toThrow(/Bad\.astro:1 {2}pad 13 — not in space scale/);
  });

  test("include limits the check on start to those folders", async () => {
    await project({
      "src/Page.astro": `<main><h1>Hi</h1><p s="pad 8">x</p></main>\n`,
      "tools/scenes.html": `<html><body><img src="a.png"></body></html>\n`,
      "main.js": `import page from "./src/Page.astro";\nconsole.log(page);\n`,
    });
    const withInclude: KerfPluginOptions = { include: ["src"] };
    await expect(build(config([astroLike, kerf()]))).rejects.toThrow(/tools\/scenes\.html/);
    await build(config([astroLike, kerf(withInclude)]));
    expect(await builtJs()).toContain("k-pad-8");
  });

  test("the integration adds the plugin for srcDir and the stylesheet to every page", () => {
    const plugins: unknown[] = [];
    const scripts: [string, string][] = [];
    kerfAstro().hooks["astro:config:setup"]({
      config: { root: pathToFileURL(root + "/"), srcDir: pathToFileURL(join(root, "src") + "/") },
      updateConfig: (c) => plugins.push(...c.vite.plugins),
      injectScript: (stage, content) => scripts.push([stage, content]),
    });
    expect(plugins).toHaveLength(1);
    expect((plugins[0] as Plugin).name).toBe("kerf");
    expect(scripts).toEqual([["page-ssr", `import "virtual:kerf.css";`]]);
  });
});
