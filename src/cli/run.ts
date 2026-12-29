import { existsSync, readdirSync, statSync, watch as fsWatch, type FSWatcher } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { formatDiagnostics } from "../diagnostics.js";
import { closest } from "../util.js";
import {
  DEFAULTS,
  ProjectError,
  countBySeverity,
  display,
  findConfig,
  loadConfig,
  projectPaths,
  resetWriteCache,
  runProject,
  type LoadedConfig,
  type WriteCache,
} from "../node/project.js";
import { DEFAULT_LIVE_PORT, liveScriptTag, startLiveServer, type LiveServer } from "../node/live.js";
import type { Studio } from "../studio/index.js";

export interface Io {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** Use ANSI colours (TTY and NO_COLOR unset). */
  color?: boolean;
  /** Stops watch mode (Ctrl+C in the terminal). */
  signal?: AbortSignal;
}

const USAGE = `kerf <command> [options]

Commands
  init     create kerf.config.js, AGENTS.md (if missing) and src/index.html (if src/ is missing)
  check    compile without writing; exit 1 on errors
  build    check, then write HTML, assets and the stylesheet to outDir
  studio   build --live, and open Kerf Studio: every page audited in your
           browser (axe-core) next to the build's checks, with the line to fix
  lsp      a language server for editors: diagnostics as you type,
           s= completion, CSS on hover, quick fixes (stdin/stdout)

Options
  -w, --watch       check or build again on every change (Ctrl+C to stop)
  --live            build --watch: update open pages as you save (CSS without a
                    reload, errors in the page); implies --watch
  --port <n>        --live, studio: the port pages connect to (default 35729)
  --url <address>   studio: your own server's address, when it serves the pages
                    (PHP, Laravel, WordPress): http://localhost:8000
  --no-open         studio: don't open the browser
  --json            check, build: print the result as JSON (for CI and agents)
  --config <file>   config file (default: kerf.config.js)
  --hue <0-360>     brand hue for init (default 250)
  --force           init: overwrite an existing config
  -h, --help        show this help
  -v, --version     show the version`;

interface Args {
  command?: string;
  config?: string;
  hue?: string;
  force: boolean;
  watch: boolean;
  live: boolean;
  port?: string;
  /** studio: the server that serves the pages, when it isn't Kerf. */
  url?: string;
  /** studio: open the dashboard in the browser. */
  open: boolean;
  /** studio: set by the command. */
  studio?: boolean;
  json: boolean;
  /** lsp: talk over stdin/stdout (the only transport; editors pass it anyway). */
  stdio?: boolean;
  help: boolean;
  version: boolean;
  unknown: string[];
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { force: false, watch: false, live: false, open: true, json: false, help: false, version: false, unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const [flag, inline] = a.startsWith("--") && a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    const value = () => inline ?? argv[++i];
    if (flag === "--config") args.config = value();
    else if (flag === "--hue") args.hue = value();
    else if (flag === "--force") args.force = true;
    else if (flag === "-w" || flag === "--watch") args.watch = true;
    else if (flag === "--live") args.live = args.watch = true;
    else if (flag === "--port") args.port = value();
    else if (flag === "--url") args.url = value();
    else if (flag === "--no-open") args.open = false;
    else if (flag === "--json") args.json = true;
    else if (flag === "--stdio") args.stdio = true;
    else if (flag === "-h" || flag === "--help") args.help = true;
    else if (flag === "-v" || flag === "--version") args.version = true;
    else if (!a.startsWith("-") && !args.command) args.command = a;
    else args.unknown.push(a);
  }
  return args;
}

function paint(io: Io) {
  const wrap = (code: number) => (s: string) => (io.color ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { red: wrap(31), yellow: wrap(33), green: wrap(32), dim: wrap(2) };
}

/** Set when this is the standalone binary (no Node): its version, built in. */
declare const __KERF_STANDALONE__: string | undefined;
export const standalone = typeof __KERF_STANDALONE__ === "string" ? __KERF_STANDALONE__ : undefined;

async function version(): Promise<string> {
  if (standalone) return standalone;
  const pkg = new URL("../../package.json", import.meta.url);
  try {
    return JSON.parse(await readFile(pkg, "utf8")).version;
  } catch {
    return "unknown";
  }
}

export const configTemplate = (hue: number, next?: { input: string }, vite = false) => `import { defineConfig } from "@kerfcss/kerf";

export default defineConfig({
  // One hue generates the whole palette (OKLCH, steps 50–950) and a tinted neutral.
  brand: { hue: ${hue}, chroma: 0.16, radius: 4 },

  // Colour roles. A palette step (brand, neutral, danger, success, warning or info), or { light, dark }.
  // Single steps are mirrored for dark mode (50↔950, 600↔400). Defaults: surface, surface-raised,
  // border, border-field, text, text-muted, text-link, accent, on-accent, and text-* and
  // surface-* for each status (danger, success, warning, info).
  // color: { "text-muted": "neutral.700" },

  // Only these spacing values exist; anything else is a build error.
  space: [0, 4, 8, 12, 16, 24, 32, 48, 64],

  // Max widths for "max N", a centred column: <main s="max 1024 pad-x 16">.
  // widths: [320, 480, 640, 768, 1024, 1280],

  text: { base: 16, ratio: 1.25 },
  rules: { contrast: "AA", tapTarget: 44 },

  // Mobile-first widths in px, used as prefixes in s=: "stack 16 md:row 24".
  // breakpoints: { sm: 640, md: 768, lg: 1024, xl: 1280 },

  // Component recipes use the same words as s= in HTML. Built in: button, card, alert, badge.
  // components: {
  //   chip: { base: { "pad-x": 12, "pad-y": 4, text: "sm", bg: "surface-raised", radius: true } },
  // },

${
  vite
    ? `  // Vite builds the site (the kerf() plugin in vite.config); "kerf check" reads src.
  input: "src",`
    : next
    ? `  // Next.js builds the site (withKerf in next.config); "kerf check" reads the components here.
  input: "${next.input}",`
    : `  // HTML and templates here are compiled (s= becomes class=); the rest is copied.
  // PHP, Blade, Twig, ERB, Handlebars, Vue, Svelte, Astro and JSX/TSX work too.
  input: "${DEFAULTS.input}",
  outDir: "${DEFAULTS.outDir}",`
}
});
`;

/** For AI coding agents (Codex, Claude Code, Cursor…), which read AGENTS.md. */
export const agentsTemplate = `# Styling with Kerf

This project styles markup with Kerf (https://kerfcss.dev/docs/). Write \`s="…"\`
with words from the design system in kerf.config; Kerf turns them into classes
and checks the design system and accessibility at build time.

\`\`\`html
<main s="max 1024 pad 24 stack 16 md:grid 3">
  <a href="/start" s="button primary">Start</a>
  <p s="text-muted">No account needed.</p>
</main>
\`\`\`

## After every change

Run \`npx kerf check --json\` and fix every diagnostic before you finish. Each has
the file, the line, a message and usually a \`suggestion\`: apply it rather than
working around the check. Errors fail the build; warnings should be fixed too.

## Rules

- Spacing, widths and text sizes come from the scales in the config: an
  off-scale value (\`pad 13\`) is an error. Colours are roles (\`text-muted\`,
  \`bg-accent\`), never hex.
- Don't write inline styles or hand-written \`k-\` classes; use \`s=\`.
- Layout: \`stack N\`, \`row N\`, \`grid N\`, \`max N\`, \`align\`, \`justify\`,
  \`grow\`; breakpoints as prefixes (\`md:row 24\`), phones first.
- Text: \`text-start|text-center|text-end\` (no text-left: they follow the
  reading direction), \`italic\`, \`uppercase\`, \`truncate\`, \`clamp 3\`.
  Headings and paragraphs never end on one lonely word; for text in other
  elements, \`balance\` (short) or \`pretty\` (long).
- Images need \`alt\`, \`width\` and \`height\`; \`ratio 16:9 cover round\` shapes them.
- Links and buttons need a name; form fields need a label; pages need \`lang\`,
  a \`<title>\`, a \`<main>\` and an \`<h1>\`. A sticky header needs
  \`s="scroll-pad-t 64"\` (its height) on \`<html>\`. Video or audio that
  autoplays must be \`muted\`, with \`controls\`.
- \`hover:\` changes colours, corners and shadows only. \`menu\` makes a phone
  menu with \`popover\`. \`prose\` styles content from Markdown or a CMS.
- Status messages: \`alert danger|success|warning|info\`, labels: \`badge success\`
  and so on; status text colours are \`text-success\` and the like. Say what
  happened in words too, not only in colour.
- A \`<dialog>\` needs \`aria-labelledby\` and a close button
  (\`<form method="dialog"><button>Close</button></form>\`).
- Open dialogs and popovers without JavaScript: \`<button command="show-modal"
  commandfor="id">\`, \`<button popovertarget="id">\`. Every for, aria-* id and
  commandfor must match an id on the page.
- Tabs: \`<div s="tabs">\`, a row of buttons first (with aria-label), then a
  panel for each; load \`<script src="/kerf.js" defer></script>\`. One panel
  open at a time without tabs: \`<details name="faq">\`.
- Your own CSS goes in a .css file using the variables (\`var(--k-space-16)\`,
  \`var(--k-text-lg)\`, \`var(--k-text-muted)\`); it is checked too.

Docs: https://kerfcss.dev/docs/ · Summary for agents: https://kerfcss.dev/llms.txt
`;

export const pageTemplate = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kerf</title>
  <link rel="stylesheet" href="/${DEFAULTS.css}">
</head>
<body>
  <main s="stack 24 pad 32">
    <h1 s="2xl bold">It works</h1>
    <p s="text-muted">Edit src/index.html, then run kerf build.</p>
    <div s="row 12">
      <a href="#" s="button primary">Primary</a>
      <a href="#" s="button">Secondary</a>
    </div>
  </main>
</body>
</html>
`;

/** Which of these the project's package.json depends on: Next.js, else Vite. */
async function projectKind(dir: string): Promise<"next" | "vite" | undefined> {
  try {
    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    const has = (name: string) => !!(pkg.dependencies?.[name] ?? pkg.devDependencies?.[name]);
    return has("next") ? "next" : has("vite") ? "vite" : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the nearest package.json sets "type": "module". */
export async function isModuleProject(dir: string): Promise<boolean> {
  for (let d = dir; ; d = dirname(d)) {
    const pkg = join(d, "package.json");
    if (existsSync(pkg)) {
      try {
        return JSON.parse(await readFile(pkg, "utf8")).type === "module";
      } catch {
        return false;
      }
    }
    if (dirname(d) === d) return false;
  }
}

async function init(args: Args, io: Io): Promise<number> {
  const c = paint(io);
  const hue = args.hue === undefined ? 250 : Number(args.hue);
  if (!Number.isFinite(hue) || hue < 0 || hue > 360) {
    io.err(`--hue must be a number from 0 to 360, got "${args.hue}"`);
    return 1;
  }
  const existing = findConfig(io.cwd, args.config);
  if (existing && existsSync(existing) && !args.force) {
    io.err(`${display(io.cwd, existing)} already exists (use --force to overwrite)`);
    return 1;
  }
  // The config uses `import`: in a project that isn't "type": "module",
  // a .js file makes Node warn on every run, so write .mjs there.
  const name = args.config ?? ((await isModuleProject(io.cwd)) ? "kerf.config.js" : "kerf.config.mjs");
  const path = join(io.cwd, name);
  // The standalone binary is on PATH; from npm it runs through npx.
  const run = standalone ? "kerf" : "npx kerf";
  const kind = await projectKind(io.cwd);
  const next = kind === "next";
  const input = next ? (["src/app", "app", "src"].find((d) => existsSync(join(io.cwd, d))) ?? "app") : DEFAULTS.input;
  await writeFile(path, configTemplate(hue, next ? { input } : undefined, kind === "vite"));
  io.out(`${c.green("✓")} wrote ${display(io.cwd, path)}`);

  // Instructions for AI coding agents; an existing AGENTS.md is the project's own.
  const agents = join(io.cwd, "AGENTS.md");
  if (!existsSync(agents)) {
    // The standalone binary is on PATH: no npx.
    await writeFile(agents, standalone ? agentsTemplate.replaceAll("npx kerf", "kerf") : agentsTemplate);
    io.out(`${c.green("✓")} wrote AGENTS.md (for AI coding agents)`);
  } else {
    io.out(c.dim(`AGENTS.md exists: add Kerf's section from https://kerfcss.dev/llms.txt if you use AI agents`));
  }

  // TypeScript: the s attribute on every element in TSX. Vite's tsconfig
  // includes only src, so the file goes there.
  if (kind && existsSync(join(io.cwd, "tsconfig.json"))) {
    const types = kind === "vite" && existsSync(join(io.cwd, "src")) ? "src/kerf-env.d.ts" : "kerf-env.d.ts";
    if (!existsSync(join(io.cwd, types))) {
      await writeFile(join(io.cwd, types), `/// <reference types="@kerfcss/kerf/jsx" />\n`);
      io.out(`${c.green("✓")} wrote ${types} (the s attribute in TSX)`);
    }
  }

  if (kind === "vite") {
    io.out(c.dim(`next:`));
    io.out(c.dim(`  vite.config: import kerf from "@kerfcss/kerf/vite"; plugins: [kerf(), ...]`));
    io.out(c.dim(`  then s="…" works in your components; check everything with: ${run} check`));
    return 0;
  }

  if (next) {
    const css = ["src/app/globals.css", "app/globals.css"].find((f) => existsSync(join(io.cwd, f)));
    io.out(c.dim(`next:`));
    io.out(c.dim(`  next.config: import withKerf from "@kerfcss/kerf/next"; export default withKerf({ ... })`));
    io.out(c.dim(`  ${css ?? "your global CSS"}: @kerf; at the top`));
    return 0;
  }

  const src = join(io.cwd, DEFAULTS.input);
  if (!existsSync(src)) {
    await mkdir(src, { recursive: true });
    await writeFile(join(src, "index.html"), pageTemplate);
    io.out(`${c.green("✓")} wrote ${DEFAULTS.input}/index.html`);
  }
  io.out(c.dim(`next: ${run} build (or ${run} build --live while you work)`));
  return 0;
}

interface Outcome {
  code: number;
  /** Output paths of a successful build. */
  written?: string[];
  /** Output paths written this time. */
  changed?: string[];
  /** Whether anything but stylesheets changed (see runProject). */
  markupChanged?: boolean;
  /** The errors as printed, when the build failed (for the live overlay). */
  errorText?: string;
}

async function checkOrBuild(write: boolean, args: Args, io: Io, loaded: LoadedConfig, cache?: WriteCache, live?: string, studio?: Studio): Promise<Outcome> {
  const c = paint(io);
  const { result, paths, counts, written, changed, markupChanged, outputs } = await runProject(io.cwd, loaded, { write, cache, live, sourceAttrs: !!studio });
  if (studio) {
    const { builtPages } = await import("../studio/index.js");
    studio.configure({ outDir: paths.outDir });
    studio.update({ diagnostics: result.diagnostics, ignored: result.ignored, pages: builtPages(io.cwd, paths.outDir, outputs), markupChanged });
  }
  const { errors, warnings } = countBySeverity(result.diagnostics);

  // One JSON object on stdout: what an agent or a CI step reads instead of the text.
  if (args.json) {
    io.out(
      JSON.stringify(
        {
          ok: !errors,
          command: write ? "build" : "check",
          errors,
          warnings,
          diagnostics: result.diagnostics.map(({ file, line, rule, severity, message, suggestion }) => ({ file, line, rule, severity, message, suggestion })),
          ignored: result.ignored.map(({ file, line, rules, reason, count }) => ({ file, line, rules, reason, count })),
          ...(write && !errors ? { outDir: display(io.cwd, paths.outDir), css: display(io.cwd, paths.css), written: written.map((f) => display(io.cwd, f)) } : {}),
        },
        null,
        2,
      ),
    );
    return errors ? { code: 1 } : { code: 0, written };
  }

  if (result.diagnostics.length) {
    const text = formatDiagnostics(result.diagnostics)
      .replace(/^✗/gm, c.red("✗"))
      .replace(/^!/gm, c.yellow("!"));
    io.err(text);
  }

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  // Every kerf-ignore, with its reason, so none is forgotten.
  const ignoring = result.ignored.filter((i) => i.count);
  if (ignoring.length) {
    const width = Math.max(...ignoring.map((i) => `${i.file}:${i.line}`.length));
    io.err(
      c.dim(
        `${plural(ignoring.reduce((n, i) => n + i.count, 0), "problem")} left out by kerf-ignore:\n` +
          ignoring.map((i) => `  ${`${i.file}:${i.line}`.padEnd(width)}  ${i.rules.join(", ")} (${i.count}): ${i.reason}`).join("\n"),
      ),
    );
  }
  const files = [
    counts.html || !counts.templates ? plural(counts.html, "HTML file") : "",
    counts.templates ? plural(counts.templates, "template") : "",
  ].filter(Boolean).join(" and ");
  const problems = [
    errors && c.red(`${errors} error${errors === 1 ? "" : "s"}`),
    warnings && c.yellow(`${warnings} warning${warnings === 1 ? "" : "s"}`),
  ]
    .filter(Boolean)
    .join(", ");

  if (errors) {
    io.err(`\n${c.red("✗")} ${files}, ${problems}${write ? (cache ? " — kept the last good build" : " — nothing written") : ""}`);
    return { code: 1, errorText: formatDiagnostics(result.diagnostics.filter((d) => d.severity === "error")) };
  }
  const suffix = problems ? `, ${problems}` : "";
  if (write) {
    const kb = (Buffer.byteLength(result.css) / 1024).toFixed(1);
    const count = cache ? `${changed.length} of ${written.length} files written` : `${written.length} files`;
    io.out(
      `${c.green("✓")} ${files}${suffix} → ${display(io.cwd, paths.outDir)}/ ` +
        `(${count}, ${display(io.cwd, paths.css)} ${kb} kB)`,
    );
  } else {
    io.out(`${c.green("✓")} ${files} checked${suffix}`);
  }
  return { code: 0, written, changed, markupChanged };
}

/** Editor and OS litter: never built, and not named as the file that changed. */
const IGNORED = /(^|[\\/])(\.[^\\/]*|node_modules|[^\\/]*~|[^\\/]*\.swp|4913|[^\\/]*___jb_(tmp|old)___)$/;

/** Each input file's modification time and size, to tell which files a save touched. */
function snapshot(input: string): Map<string, string> {
  const files = new Map<string, string>();
  let names: string[] = [];
  try {
    names = readdirSync(input, { recursive: true }) as string[];
  } catch {
    return files;
  }
  for (const name of names) {
    const full = join(input, name);
    if (IGNORED.test(full) || full.split(/[\\/]/).some((part) => part === "node_modules" || part.startsWith("."))) continue;
    try {
      const st = statSync(full);
      if (st.isFile()) files.set(full, `${st.mtimeMs}:${st.size}`);
    } catch {
      // Gone between the listing and the stat.
    }
  }
  return files;
}

/** A path's modification time and size, "dir" for a folder, undefined when it's gone. */
function stampOf(path: string): string | undefined {
  try {
    const st = statSync(path);
    return st.isFile() ? `${st.mtimeMs}:${st.size}` : "dir";
  } catch {
    return undefined;
  }
}

/**
 * Check or build, then again whenever the input folder or the config
 * changes, until stopped. A failed build leaves the last good output in
 * place; outputs whose source was deleted are removed.
 */
async function watchProject(write: boolean, args: Args, io: Io): Promise<number> {
  const c = paint(io);
  const cache: WriteCache = new Map();
  let previous = new Set<string>();
  let watchers: FSWatcher[] = [];
  let watchedInput: string | undefined;
  let configPath: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  const changes = new Set<string>();
  // Set when only editor litter changed: a temp file renamed over a page
  // shows up as the temp file. The snapshot finds the page.
  let litter = false;
  let files: Map<string, string> | undefined;
  let configStamp: string | undefined;
  let inputStamp: string | undefined;

  const stamp = () => new Date().toTimeString().slice(0, 8);

  // Live reload: a server pages connect to, and a script tag in every page.
  let server: LiveServer | undefined;
  let studio: Studio | undefined;
  if (args.live) {
    const port = args.port === undefined ? DEFAULT_LIVE_PORT : Number(args.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ProjectError(`--port must be a port number, got "${args.port}"`);
    if (args.studio) {
      const { Studio } = await import("../studio/index.js");
      studio = new Studio({ cwd: io.cwd, outDir: resolve(io.cwd, DEFAULTS.outDir), url: args.url, project: display(dirname(io.cwd), io.cwd) });
    }
    server = await startLiveServer(port, { studio: !!studio, handle: studio?.handle });
  }
  const live = server && liveScriptTag(server.port);
  const studioUrl = server && studio?.url(server.port);

  const once = async () => {
    running = true;
    if (files && watchedInput) {
      const now = snapshot(watchedInput);
      for (const [file, stamp] of now) if (files.get(file) !== stamp) changes.add(display(io.cwd, file));
      for (const file of files.keys()) if (!now.has(file)) changes.add(display(io.cwd, file));
    }
    const onlyLitter = litter && !changes.size;
    litter = false;
    if (onlyLitter) {
      // A swap file or a temp file that came and went: nothing to build.
      running = false;
      if (again) {
        again = false;
        await once();
      }
      return;
    }
    // macOS can deliver events from before the watch began, such as the
    // project being created: don't name what is the same as at the last
    // build (it still rebuilds, in case a save kept the time and size).
    if (files) {
      const touched = [...changes].filter((f) => {
        const full = resolve(io.cwd, f);
        const before = full === configPath ? configStamp : full === watchedInput ? inputStamp : files?.get(full);
        return before === undefined || before !== stampOf(full);
      });
      if (touched.length) {
        changes.clear();
        for (const f of touched) changes.add(f);
      }
    }
    // Editors save through temp files that are gone by now: name the files
    // that exist, unless only deletions happened.
    const existing = [...changes].filter((f) => existsSync(resolve(io.cwd, f)));
    const names = existing.length ? existing : [...changes];
    const why = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
    changes.clear();
    if (why) io.out(c.dim(`\n[${stamp()}] ${why} changed`));
    try {
      const loaded = await loadConfig(io.cwd, args.config);
      configPath = loaded.path;
      watchInput(projectPaths(io.cwd, loaded.config).input);
      // A changed config can change every output; don't trust the cache.
      if (why.includes(display(io.cwd, loaded.path))) resetWriteCache(cache);
      const outcome = await checkOrBuild(write, args, io, loaded, cache, live, studio);
      let removed = false;
      if (outcome.written) {
        const now = new Set(outcome.written);
        for (const old of previous) {
          if (!now.has(old)) {
            await rm(old, { force: true });
            cache.delete(old);
            removed = true;
          }
        }
        previous = now;
      }
      if (server && why) {
        // The first build has nothing to tell pages; after that: errors, a
        // reload when markup or assets changed, or new stylesheets.
        if (outcome.errorText) server.send({ type: "errors", lines: outcome.errorText.split("\n") });
        else if (outcome.markupChanged || removed) server.send({ type: "reload" });
        else if (outcome.changed?.length) server.send({ type: "css" });
        else server.send({ type: "ok" });
      }
    } catch (e) {
      if (!(e instanceof ProjectError)) throw e;
      io.err(`${c.red("✗")} ${e.message}`);
      server?.send({ type: "errors", lines: [e.message] });
    }
    // On Linux, a file replaced by a rename (how many editors save) drops out
    // of a recursive watch: watch afresh after each build.
    if (process.platform === "linux" && watchedInput) {
      inputWatcher?.close();
      inputWatcher = undefined;
      watchInput(watchedInput);
    }
    if (watchedInput) {
      files = snapshot(watchedInput);
      inputStamp = stampOf(watchedInput);
    }
    configStamp = configPath && stampOf(configPath);
    running = false;
    if (again) {
      again = false;
      await once();
    }
  };

  const changed = (path: string) => {
    if (IGNORED.test(path)) litter = true;
    else changes.add(display(io.cwd, path));
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (running) again = true;
      else void once().catch(fail);
    }, 60);
  };

  let failed: unknown;
  let stop: () => void = () => {};
  const fail = (e: unknown) => {
    failed = e;
    stop();
  };

  /**
   * Watch the input folder (recursively) and the folder holding the config:
   * the folder, not the file, since editors replace files on save, which
   * ends a file watch. It also notices the input folder being created.
   */
  let inputWatcher: FSWatcher | undefined;
  let rootWatcher: FSWatcher | undefined;
  let rootDir: string | undefined;
  const watchInput = (input: string) => {
    if (input !== watchedInput || (!inputWatcher && existsSync(input))) {
      inputWatcher?.close();
      inputWatcher = undefined;
      watchedInput = input;
      if (existsSync(input)) {
        inputWatcher = fsWatch(input, { recursive: true }, (_e, name) => name && changed(join(input, name.toString())));
      }
    }
    const dir = configPath ? dirname(configPath) : io.cwd;
    if (dir !== rootDir) {
      rootWatcher?.close();
      rootDir = dir;
      rootWatcher = fsWatch(dir, (_e, name) => {
        if (!name) return;
        const full = resolve(dir, name.toString());
        const input = watchedInput ?? "";
        // The config itself, or the input folder (or a parent) being created or removed.
        if (full === configPath || full === input || input.startsWith(full + sep)) changed(full);
        // Before there is a config: any file that could be one.
        else if (!configPath && /^kerf\.config\.m?js$/.test(name.toString())) changed(full);
      });
    }
    watchers = [inputWatcher, rootWatcher].filter((w): w is FSWatcher => !!w);
  };

  if (studioUrl) {
    io.out(`Kerf Studio: ${studioUrl}`);
    io.out(c.dim(args.url ? `pages from ${args.url} — they load the live script while Studio runs` : `pages at http://localhost:${server!.port}/`));
    io.out(c.dim("Ctrl+C to stop"));
  } else io.out(c.dim(`kerf ${write ? "build" : "check"} --watch${server ? ` --live (pages connect to http://localhost:${server.port})` : ""} — Ctrl+C to stop`));
  await once();
  if (studioUrl && args.open) {
    const { openBrowser } = await import("../studio/editor.js");
    openBrowser(studioUrl);
  }
  // Without a config (or with a broken one) nothing is watched yet: watch the folder.
  if (!rootWatcher) watchInput(watchedInput ?? resolve(io.cwd, "src"));

  await new Promise<void>((done) => {
    stop = done;
    if (io.signal?.aborted) return done();
    io.signal?.addEventListener("abort", () => done(), { once: true });
  });
  clearTimeout(timer);
  for (const w of watchers) w.close();
  if (server) {
    studio?.close();
    await server.close();
    // Don't leave the live script in the output: build once more without it.
    if (!failed) {
      try {
        const outcome = await checkOrBuild(write, args, io, await loadConfig(io.cwd, args.config));
        if (outcome.code) io.err(c.yellow("! pages in the output still load the live reload script: run kerf build once it builds"));
      } catch (e) {
        if (!(e instanceof ProjectError)) throw e;
        io.err(`${c.red("✗")} ${e.message}`);
      }
    }
  }
  if (failed) throw failed;
  return 0;
}

/** Run the CLI. Returns the exit code instead of exiting, so it can be tested. */
export async function run(argv: string[], io: Io): Promise<number> {
  const args = parseArgs(argv);
  if (args.version) {
    io.out(await version());
    return 0;
  }
  if (args.help || !args.command) {
    io.out(USAGE);
    return args.help ? 0 : 1;
  }
  // Editors add their own flags to a language server (--clientProcessId=…, --stdio).
  if (args.unknown.length && args.command !== "lsp") {
    io.err(`unknown option${args.unknown.length > 1 ? "s" : ""}: ${args.unknown.join(" ")}\n\n${USAGE}`);
    return 1;
  }
  try {
    switch (args.command) {
      case "init":
        return await init(args, io);
      case "check":
      case "build": {
        const write = args.command === "build";
        if (args.live && !write) {
          io.err("--live needs kerf build: kerf check writes nothing for pages to load");
          return 1;
        }
        if (args.port !== undefined && !args.live) {
          io.err("--port is for --live");
          return 1;
        }
        if (args.url !== undefined || !args.open) {
          io.err(`${args.url !== undefined ? "--url" : "--no-open"} is for kerf studio`);
          return 1;
        }
        if (args.json && args.watch) {
          io.err("--json can't be used with --watch: it prints one result");
          return 1;
        }
        if (args.watch) return await watchProject(write, args, io);
        return (await checkOrBuild(write, args, io, await loadConfig(io.cwd, args.config))).code;
      }
      case "studio": {
        if (args.json) {
          io.err("--json is for check and build");
          return 1;
        }
        if (args.url !== undefined) {
          try {
            const u = new URL(args.url);
            if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
          } catch {
            io.err(`--url must be an address like http://localhost:8000, got "${args.url}"`);
            return 1;
          }
        }
        return await watchProject(true, { ...args, live: true, watch: true, studio: true }, io);
      }
      case "lsp":
        // Its own process for the editor's lifetime; nothing on stdout but the protocol.
        return await (await import("../lsp/server.js")).serve();
      default: {
        const near = closest(args.command, ["init", "check", "build", "studio", "lsp"]);
        io.err(`unknown command "${args.command}"${near ? ` → did you mean "kerf ${near}"?` : ""}\n\n${USAGE}`);
        return 1;
      }
    }
  } catch (e) {
    if (e instanceof ProjectError) {
      if (args.json) io.out(JSON.stringify({ ok: false, error: e.message }, null, 2));
      else io.err(`${paint(io).red("✗")} ${e.message}`);
      return 1;
    }
    throw e;
  }
}
