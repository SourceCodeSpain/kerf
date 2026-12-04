import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import kerfLoader from "../src/loader.js";
import withKerf from "../src/next.js";
import kerfPostcss from "../src/postcss.js";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "kerf-next-")));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function project(files: Record<string, string>, config = `{ brand: { hue: 160 } }`) {
  await writeFile(join(root, "kerf.config.mjs"), `export default ${config};\n`);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), content);
  }
}

/** Run the loader the way webpack and Turbopack do. */
function load(file: string, source: string) {
  const deps: string[] = [];
  const contexts: string[] = [];
  const warnings: string[] = [];
  return new Promise<{ out?: string; error?: string; deps: string[]; contexts: string[]; warnings: string[] }>((resolve) => {
    kerfLoader.call(
      {
        resourcePath: join(root, file),
        getOptions: () => ({ root }),
        addDependency: (f) => void deps.push(f),
        addContextDependency: (d) => void contexts.push(d),
        emitWarning: (e) => void warnings.push(e.message),
        async: () => (err, out) => resolve({ out, error: err?.message, deps, contexts, warnings }),
      },
      source,
    );
  });
}

describe("Next.js loader", () => {
  test("rewrites s= in TSX to className", async () => {
    await project({});
    const r = await load("app/page.tsx", `export default () => <main s="stack 16 pad 24"><p className="x" s="text-muted">Hi</p></main>;`);
    expect(r.error).toBeUndefined();
    expect(r.out).toContain(`<main className="k-stack-16 k-pad-24">`);
    expect(r.out).toContain(`className="x k-fg-text-muted"`);
    expect(r.deps).toContain(join(root, "kerf.config.mjs"));
  });

  test("fails the module on errors, with where and what to write", async () => {
    await project({});
    const r = await load("app/page.tsx", `export default () => <div s="pad 13">x</div>;`);
    expect(r.out).toBeUndefined();
    expect(r.error).toContain("app/page.tsx:1");
    expect(r.error).toContain("pad 13 — not in space scale");
  });

  test("passes warnings on without failing", async () => {
    await project({});
    const r = await load("app/page.tsx", `export default () => <input id="q" aria-invalid="true" aria-label="Search" />;`);
    expect(r.error).toBeUndefined();
    expect(r.warnings.join("\n")).toMatch(/aria-invalid/);
  });

  test("leaves node_modules and other files alone", async () => {
    await project({});
    const source = `export default () => <div s="pad 13" />;`;
    expect((await load("node_modules/x/a.tsx", source)).out).toBe(source);
    expect((await load("app/data.ts", "export const s = 1;")).out).toBe("export const s = 1;");
  });

  test("@kerf; in CSS becomes the stylesheet for what the components use, and watches them", async () => {
    await project({
      "app/page.tsx": `export default () => <div s="alert success">Saved</div>;`,
      "app/other.jsx": `export default () => <p s="badge info">New</p>;`,
    });
    const r = await load("app/globals.css", `@kerf;\n\n.note { margin: var(--k-space-16); }\n`);
    expect(r.error).toBeUndefined();
    expect(r.out).toContain(".k-alert--success {");
    expect(r.out).toContain(".k-badge--info {");
    expect(r.out).toContain(".note { margin: var(--k-space-16); }");
    expect(r.out).not.toContain("@kerf");
    expect(r.deps).toContain(join(root, "app/page.tsx"));
    expect(r.contexts).toEqual([root]);
  });

  test("your own CSS is checked", async () => {
    await project({}, `{ brand: { hue: 160 }, rules: { css: "error" } }`);
    const r = await load("app/globals.css", `.x { padding: 13px; }\n`);
    expect(r.error).toContain("app/globals.css:1");
  });

  test("a broken config fails with its message", async () => {
    await project({}, `{ brand: { hue: 160 }, color: { text: "brand.123" } }`);
    const r = await load("app/page.tsx", `export default () => <div s="pad 16" />;`);
    expect(r.error).toMatch(/brand\.123/);
  });
});

describe("withKerf", () => {
  test("adds the loader for webpack (before SWC, without turning off Next's CSS) and Turbopack", () => {
    const own = (c: object, _context: unknown) => ({ ...c, marker: true });
    const config = withKerf({ reactStrictMode: true, webpack: own, turbopack: { rules: { "*.svg": { loaders: ["svgr"] } } as Record<string, unknown> } });
    expect(config.reactStrictMode).toBe(true);
    const webpack = config.webpack({ module: { rules: [] } }, {}) as unknown as { module: { rules: Array<Record<string, unknown>> }; marker: boolean };
    expect(webpack.marker).toBe(true);
    const rule = webpack.module.rules[0]!;
    expect(rule.enforce).toBe("pre");
    expect(rule.test).toBeUndefined();
    const rules = config.turbopack.rules as Record<string, { loaders: Array<{ loader: string }>; as: string }>;
    expect(Object.keys(rules)).toEqual(["*.svg", "*.tsx", "*.jsx", "*.css"]);
    expect(rules["*.tsx"]!.loaders[0]!.loader).toMatch(/loader\.cjs$/);
    expect(rules["*.css"]!.as).toBe("*.css");
  });
});

describe("PostCSS plugin", () => {
  test("@kerf; becomes the stylesheet; the file and its components are dependencies", async () => {
    await project({ "src/App.tsx": `export const App = () => <div s="alert warning">Careful</div>;` });
    const from = join(root, "src/index.css");
    const r = await postcss([kerfPostcss({ root })]).process(`@kerf;\nbody { margin: 0; }\n`, { from });
    expect(r.css).toContain(".k-alert--warning {");
    expect(r.css).toContain("--k-surface-warning:");
    expect(r.css).not.toContain("--k-surface-info:");
    expect(r.css).toContain("body { margin: 0; }");
    const deps = r.messages.filter((m) => m.type === "dependency").map((m) => m.file);
    expect(deps).toContain(join(root, "src/App.tsx"));
    expect(r.messages.some((m) => m.type === "dir-dependency" && m.dir === root)).toBe(true);
  });

  test("warns about your own CSS, and fails on errors", async () => {
    await project({});
    const from = join(root, "a.css");
    const r = await postcss([kerfPostcss({ root })]).process(`.x { color: #ff0000; }\n`, { from });
    expect(r.warnings().map((w) => w.text).join("\n")).toMatch(/not a colour role/);

    await project({}, `{ brand: { hue: 160 }, rules: { css: "error" } }`);
    await expect(postcss([kerfPostcss({ root })]).process(`.x { color: #ff0000; }\n`, { from })).rejects.toThrow(/not a colour role/);
  });
});
