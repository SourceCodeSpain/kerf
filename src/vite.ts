import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { HtmlTagDescriptor, Logger, Plugin, ViteDevServer } from "vite";
import { buildCss, cssVars, emptyUsage, mergeUsage, type Usage } from "./compiler/css.js";
import { formatOf, formatOfSource, isJs, type Format } from "./compiler/formats.js";
import { compileHtml } from "./compiler/html.js";
import { checkStylesheet } from "./compiler/stylesheet.js";
import { buildSystem, type System } from "./compiler/system.js";
import { formatDiagnostics, type Diagnostic } from "./diagnostics.js";
import { ProjectError, display, loadConfig, walk, type LoadedConfig } from "./node/project.js";

export interface KerfPluginOptions {
  /** Config file, relative to Vite's root (default: kerf.config.js). */
  config?: string;
  /**
   * Add `<link rel="stylesheet" href="/__kerf.css">` to every HTML page
   * (default true). Turn off to import "virtual:kerf.css" yourself.
   */
  inject?: boolean;
  /**
   * Folders checked when a build or the dev server starts, relative to Vite's
   * root (default: all of it, outside node_modules, dot-folders and outDir).
   * Files outside them are still compiled when Vite loads them; they just
   * aren't read up front. The Astro integration sets this to ["src"].
   */
  include?: string[];
}

/** The stylesheet's module id. `virtual:kerf.css` is an alias for it. */
export const CSS_ID = "/__kerf.css";
export const VIRTUAL_ID = "virtual:kerf.css";

/**
 * What Vite itself loads: HTML pages, and components it compiles as modules.
 * Server templates (PHP, Blade, Twig…) are rendered by their own runtime, not
 * Vite, so they are built with `kerf build` instead.
 */
const VITE_FORMATS: ReadonlySet<Format> = new Set(["html", "jsx", "vue", "svelte", "astro"]);
const viteFormat = (f: string) => {
  const format = formatOf(f);
  return format && VITE_FORMATS.has(format) ? format : undefined;
};
/** A page or component Kerf compiles, given its text: .js and .mjs only when they use s= in JSX. */
const viteFormatOf = (f: string, source: string) => viteFormat(f) ?? (isJs(f) ? formatOfSource(f, source) : undefined);
/** Might Kerf compile this file? .js and .mjs are read to find out. */
const mayCompile = (f: string) => !!viteFormat(f) || isJs(f);

/**
 * One spelling per file, whoever names it: Vite's ids use forward slashes on
 * every OS, while the folder walk and the dev watcher use backslashes on
 * Windows.
 */
const key = (f: string) => (sep === "\\" ? f.replaceAll("\\", "/") : f);

/** Your own stylesheets (not Kerf's, not a module's CSS part). */
const isStylesheet = (f: string) => /\.css$/i.test(f) && !f.includes("/node_modules/");

function splitQuery(id: string): [string, string] {
  const i = id.indexOf("?");
  return i === -1 ? [id, ""] : [id.slice(0, i), id.slice(i)];
}

/**
 * Kerf for Vite: compiles `s=` in every HTML page and in JSX/TSX, Vue, Svelte
 * and Astro components (and .js/.mjs files that use `s=` in JSX), serves the stylesheet for exactly what they use, and
 * fails the build (or shows the dev overlay) on design-system and
 * accessibility errors.
 */
export default function kerf(options: KerfPluginOptions = {}): Plugin {
  let root = process.cwd();
  let outDir = "";
  let logger: Logger | undefined;
  let server: ViteDevServer | undefined;
  let loaded: LoadedConfig | undefined;
  let system: System | undefined;
  let configDiagnostics: Diagnostic[] = [];
  /** Per page: what it uses and what is wrong with it. */
  const pages = new Map<string, { usage: Usage; diagnostics: Diagnostic[] }>();
  let css = "";

  async function loadSystem() {
    loaded = await loadConfig(root, options.config);
    const r = buildSystem(loaded.config, display(root, loaded.path));
    system = r.system;
    configDiagnostics = r.diagnostics;
  }

  function compilePage(file: string, source: string, format: Format | undefined = viteFormatOf(file, source)): string {
    if (!system) return source;
    file = key(file);
    // A .js file without s= in JSX: plain JavaScript, left alone.
    if (!format) {
      pages.delete(file);
      return source;
    }
    const usage = emptyUsage();
    const r = compileHtml(source, display(root, file), system, usage, format);
    pages.set(file, { usage, diagnostics: r.diagnostics });
    return r.html;
  }

  /** Check one of your own .css files; it is served as written. */
  function checkCss(file: string, source: string) {
    if (!system) return;
    file = key(file);
    const severity = loaded?.config.rules?.css ?? "warning";
    const usage = emptyUsage();
    usage.vars = cssVars(source);
    pages.set(file, { usage, diagnostics: checkStylesheet(source, display(root, file), system, severity) });
  }

  /** Rebuild the stylesheet; in dev, tell Vite it changed. */
  function refreshCss() {
    if (!system) return;
    // A font that comes as a file: its absolute path, which Vite bundles (or serves in dev) like any url().
    const next = buildCss(mergeUsage([...pages.values()].map((p) => p.usage)), system, { fontUrl: (f) => f.path.split("\\").join("/") });
    if (next === css) return;
    css = next;
    // The stylesheet can be in the graph several times ("?direct" for <link>,
    // plain for imports): invalidate them all, then tell the browser, which
    // swaps a <link> in place and re-runs an import, without a reload.
    if (server) {
      const timestamp = Date.now();
      const updates: { type: "css-update" | "js-update"; path: string; acceptedPath: string; timestamp: number }[] = [];
      for (const [id, mod] of server.moduleGraph.idToModuleMap) {
        if (splitQuery(id)[0] !== CSS_ID) continue;
        server.moduleGraph.invalidateModule(mod, new Set(), timestamp, true);
        const direct = splitQuery(id)[1].includes("direct");
        const path = direct ? CSS_ID : mod.url;
        updates.push({ type: direct ? "css-update" : "js-update", path, acceptedPath: path, timestamp });
      }
      if (updates.length) server.ws.send({ type: "update", updates });
    }
  }

  /**
   * Every page and component under the root, outside node_modules,
   * dot-folders and outDir, so the first stylesheet is already complete
   * (a build may load it before every component has been transformed).
   */
  async function scan() {
    pages.clear();
    const dirs = options.include?.map((d) => resolve(root, d)).filter((d) => existsSync(d)) ?? [root];
    const all = (await Promise.all(dirs.map((d) => walk(d))))
      .flat()
      .filter((f) => !(outDir && key(f).startsWith(outDir + "/")));
    for (const f of all.filter(mayCompile)) compilePage(f, await readFile(f, "utf8"));
    for (const f of all.filter((f) => isStylesheet(key(f)))) checkCss(f, await readFile(f, "utf8"));
    refreshCss();
  }

  const allDiagnostics = () => [...configDiagnostics, ...[...pages.values()].flatMap((p) => p.diagnostics)];

  function log(diagnostics: Diagnostic[]) {
    if (!diagnostics.length || !logger) return;
    const text = formatDiagnostics(diagnostics);
    if (diagnostics.some((d) => d.severity === "error")) logger.error(`[kerf]\n${text}`, { timestamp: true });
    else logger.warn(`[kerf]\n${text}`, { timestamp: true });
  }

  /** Dev only: Vite's own error overlay, shown on the page that has problems. */
  function overlayTag(diagnostics: Diagnostic[]): HtmlTagDescriptor | undefined {
    const errors = diagnostics.filter((d) => d.severity === "error");
    if (!server || !errors.length) return undefined;
    const hmr = server.config.server.hmr;
    if (typeof hmr === "object" && hmr.overlay === false) return undefined;
    const err = { plugin: "kerf", message: formatDiagnostics(errors), stack: "", id: errors[0]!.file };
    return {
      tag: "script",
      attrs: { type: "module" },
      children:
        `import { ErrorOverlay } from "/@vite/client";\n` +
        `document.body.appendChild(new ErrorOverlay(${JSON.stringify(err).replace(/</g, "\\u003c")}));`,
      injectTo: "body",
    };
  }

  return {
    name: "kerf",
    enforce: "pre",

    configResolved(config) {
      // One plugin instance can serve a dev server and then a build: Astro
      // starts a server to sync content before it builds. A build forgets
      // that server, so its errors fail the build instead of only being logged.
      if (config.command === "build") server = undefined;
      root = config.root;
      outDir = key(resolve(root, config.build.outDir));
      logger = config.logger;
    },

    async buildStart() {
      try {
        await loadSystem();
      } catch (e) {
        if (e instanceof ProjectError) this.error(e.message);
        throw e;
      }
      if (!system) {
        if (server) return log(configDiagnostics);
        this.error(`\n${formatDiagnostics(configDiagnostics)}`);
      }
      await scan();
      const diagnostics = allDiagnostics();
      if (server) return log(diagnostics);
      const errors = diagnostics.filter((d) => d.severity === "error");
      if (errors.length) this.error(`\n${formatDiagnostics(diagnostics)}`);
      for (const d of diagnostics) this.warn(formatDiagnostics([d]));
    },

    // Match with any query and keep it: a <link> in dev asks for
    // "/__kerf.css?direct", and Vite's CSS handling depends on that query.
    resolveId(id) {
      const [path, query] = splitQuery(id);
      if (path === VIRTUAL_ID || path === CSS_ID) return CSS_ID + query;
      return undefined;
    },

    load(id) {
      if (splitQuery(id)[0] === CSS_ID) return css;
      return undefined;
    },

    // Components: rewrite s= before Vue, Svelte, Astro or esbuild see the file.
    // Sub-requests with a query (App.vue?vue&type=style) are parts of a file
    // already compiled whole.
    // order "pre" puts this ahead of other plugins' own "pre" transforms:
    // Astro compiles .astro files in one, and after that s= is inside
    // JavaScript, out of reach.
    transform: {
      order: "pre",
      handler(code, id) {
        // Your own CSS: checked, never changed. Vite gives the file's text here before its CSS handling.
        if (!id.includes("?") && isStylesheet(id) && id !== CSS_ID && system) {
          checkCss(id, code);
          refreshCss();
          if (server) log(pages.get(key(id))?.diagnostics ?? []);
          return undefined;
        }
        if (id.includes("?") || id.includes("/node_modules/") || !mayCompile(id) || !system) return undefined;
        const format = viteFormatOf(id, code);
        if (!format || format === "html") {
          // A .js file that no longer uses s=: nothing of it in the stylesheet.
          if (isJs(id) && pages.delete(key(id))) refreshCss();
          return undefined;
        }
        const out = compilePage(id, code, format);
        refreshCss();
        const diagnostics = pages.get(key(id))?.diagnostics ?? [];
        if (server) {
          log(diagnostics);
          const errors = diagnostics.filter((d) => d.severity === "error");
          const hmr = server.config.server.hmr;
          const overlay = !(typeof hmr === "object" && hmr.overlay === false);
          if (errors.length && overlay) {
            server.ws.send({
              type: "error",
              err: { plugin: "kerf", message: formatDiagnostics(errors), stack: "", id: errors[0]!.file },
            });
          }
        }
        return out === code ? undefined : { code: out, map: null };
      },
    },

    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        const out = compilePage(ctx.filename, html, "html");
        refreshCss();
        const tags: HtmlTagDescriptor[] = [];
        if (options.inject !== false && !html.includes(CSS_ID) && !html.includes(VIRTUAL_ID)) {
          tags.push({ tag: "link", attrs: { rel: "stylesheet", href: CSS_ID }, injectTo: "head" });
        }
        if (server) {
          const diagnostics = [...configDiagnostics, ...(pages.get(key(ctx.filename))?.diagnostics ?? [])];
          const overlay = overlayTag(diagnostics);
          if (overlay) tags.push(overlay);
        }
        return { html: out, tags };
      },
    },

    configureServer(s) {
      server = s;
      const configPath = () => loaded?.path;
      if (configPath()) s.watcher.add(configPath()!);

      const onChange = async (changed: string, removed = false) => {
        const file = key(changed);
        if (file === key(configPath() ?? "")) {
          try {
            await loadSystem();
            await scan();
            log(allDiagnostics());
          } catch (e) {
            logger?.error(`[kerf] ${e instanceof Error ? e.message : String(e)}`);
          }
          s.ws.send({ type: "full-reload" });
          return;
        }
        if (!mayCompile(file) || file.startsWith(outDir + "/")) return;
        if (removed) pages.delete(file);
        else compilePage(file, await readFile(file, "utf8"));
        refreshCss();
        log(pages.get(file)?.diagnostics ?? []);
      };
      s.watcher.on("change", (f) => void onChange(f));
      s.watcher.on("add", (f) => void onChange(f));
      s.watcher.on("unlink", (f) => void onChange(f, true));
    },
  };
}
