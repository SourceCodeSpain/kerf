import { compile } from "../compiler/index.js";
import type { KerfConfig } from "../config/index.js";

/**
 * Studio's own page, written with Kerf: compiled once when Studio starts,
 * with Kerf's colours. Rows for pages and problems are <template>s the
 * script fills in, so their classes are in the stylesheet.
 */

const CONFIG: KerfConfig = {
  brand: { hue: 45, chroma: 0.16, radius: 4, mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace' },
  space: [0, 2, 4, 8, 12, 16, 24, 32, 48],
  text: { base: 15, ratio: 1.2 },
};

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="kerf-token" content="__TOKEN__">
<title>Kerf Studio</title>
<link rel="stylesheet" href="/__kerf/studio/studio.css">
</head>
<body>
<header s="row 16 align center justify between pad-x 16 pad-y 8 border-b-border">
  <div s="row 8 align center">
    <h1 s="mono bold lg">Kerf Studio</h1>
    <span id="project" s="text-muted"></span>
  </div>
  <div s="row 12 align center">
    <span id="build" s="badge">Building…</span>
    <button type="button" id="audit-all" s="button primary">Audit every page</button>
  </div>
</header>
<div s="lg:cols 320:1">
  <nav aria-labelledby="pages-heading" s="pad 16 stack 8 border-b-border">
    <h2 id="pages-heading" s="xs bold uppercase text-muted">Pages</h2>
    <ul id="pages" s="stack 2"></ul>
    <p id="no-pages" s="sm text-muted" hidden>No pages yet. Pages that load Kerf's live script show up here when they're opened.</p>
  </nav>
  <main s="pad 16 stack 16">
    <div s="row 12 align center justify between">
      <h2 id="page-title" s="mono xl bold">Choose a page</h2>
      <div s="row 8 align center">
        <fieldset id="widths" s="row 8 align center">
          <legend s="visually-hidden">Preview width</legend>
          <label s="row 4 align center pad-x 8"><input type="radio" name="width" value="320"> Small phone</label>
          <label s="row 4 align center pad-x 8"><input type="radio" name="width" value="390"> Phone</label>
          <label s="row 4 align center pad-x 8"><input type="radio" name="width" value="768"> Tablet</label>
          <label s="row 4 align center pad-x 8"><input type="radio" name="width" value="1280"> Desktop</label>
          <label s="row 4 align center pad-x 8"><input type="radio" name="width" value="" checked> Fit</label>
        </fieldset>
        <button type="button" id="audit-one" s="button">Audit again</button>
        <a id="open-page" href="/" target="_blank" rel="noopener">Open the page</a>
      </div>
    </div>
    <div s="stack 16 xl:cols 3:2">
      <div id="frame-box" s="scroll border-border round">
        <iframe id="frame" title="The page" s="bg-surface"></iframe>
      </div>
      <section aria-labelledby="problems-heading" s="stack 12">
        <div s="row 12 align center justify between">
          <h3 id="problems-heading" s="mono lg bold">Problems</h3>
          <label s="row 8 align center">Show
            <select id="filter" s="pad-x 8 pad-y 4 border-border round">
              <option value="all">Everything</option>
              <option value="kerf">From the build</option>
              <option value="axe">From the browser</option>
              <option value="review">To check by hand</option>
            </select>
          </label>
        </div>
        <p id="summary" s="text-muted sm"></p>
        <ul id="findings" s="stack 8"></ul>
      </section>
    </div>
  </main>
</div>
<p id="status" role="status" s="visually-hidden"></p>
<iframe id="audit-frame" title="Auditing pages one at a time" tabindex="-1" aria-hidden="true" width="1280" height="800"></iframe>

<template id="page-row">
  <li>
    <a href="#/" s="row 8 align center justify between pad-x 8 pad-y 4 round hover:bg-surface-raised">
      <span data-name s="truncate">Page</span>
      <span data-counts s="row 4 no-shrink"></span>
    </a>
  </li>
</template>
<template id="badges">
  <span s="badge danger">0</span>
  <span s="badge warning">0</span>
  <span s="badge info">0</span>
  <span s="badge success">✓</span>
</template>
<template id="finding-row">
  <li s="card pad 12 stack 8">
    <p s="row 8 align center">
      <span data-badge></span>
      <span data-rule s="mono sm text-muted">rule</span>
      <span data-where s="sm text-muted">where</span>
    </p>
    <p data-message s="semibold">Message</p>
    <p data-fix s="sm text-muted">Fix</p>
    <div s="row 8 align center">
      <button type="button" data-open s="button">Open in editor</button>
      <button type="button" data-show s="button">Show in the page</button>
      <a data-help href="#" target="_blank" rel="noopener" s="sm">How to fix it</a>
    </div>
    <details data-element>
      <summary s="sm">The element</summary>
      <pre data-html s="mono sm pad 8 scroll wrap">html</pre>
    </details>
  </li>
</template>
<script src="/__kerf/studio/studio.js" type="module"></script>
</body>
</html>
`;

/** What the page's script does: lists pages and problems, opens files, audits pages one by one. */
const SCRIPT = `
const $ = (id) => document.getElementById(id);
const token = document.querySelector('meta[name="kerf-token"]').content;
const frame = $("frame"), auditFrame = $("audit-frame");
const badges = $("badges").content;
let state, current = decodeURIComponent(location.hash.slice(1)) || "", filter = "all", width = "";

const say = (text) => { $("status").textContent = ""; setTimeout(() => ($("status").textContent = text), 50); };
const badge = (kind, text) => {
  const i = { error: 0, warning: 1, review: 2, ok: 3 }[kind];
  const b = badges.children[i].cloneNode(true);
  b.textContent = text;
  return b;
};
const count = (findings) => {
  const c = { error: 0, warning: 0, review: 0 };
  for (const f of findings) c[f.severity]++;
  return c;
};
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);

async function load() {
  try {
    state = await (await fetch("/__kerf/state", { cache: "no-store" })).json();
  } catch { return; }
  render();
}

function pageOf(key) { return state.pages.find((p) => p.key === key); }

function render() {
  $("project").textContent = state.project;
  const b = $("build");
  const e = state.build.errors, w = state.build.warnings;
  b.replaceWith(Object.assign(badge(e ? "error" : w ? "warning" : "ok", e ? "Build failed: " + plural(e, "error", "errors") : w ? "Built, " + plural(w, "warning", "warnings") : "Built"), { id: "build" }));

  const list = $("pages");
  list.replaceChildren();
  const rows = [...state.pages];
  if (state.other.length) rows.push({ key: "other", name: "Other files", findings: state.other, audited: true });
  $("no-pages").hidden = rows.length > 0;
  if (!current && rows[0]) current = rows[0].key;
  for (const p of rows) {
    const li = $("page-row").content.firstElementChild.cloneNode(true);
    const a = li.querySelector("a");
    a.href = "#" + p.key;
    if (p.key === current) a.setAttribute("aria-current", "page");
    li.querySelector("[data-name]").textContent = p.name || p.key;
    const counts = li.querySelector("[data-counts]");
    const c = count(p.findings);
    if (c.error) counts.append(badge("error", c.error));
    if (c.warning) counts.append(badge("warning", c.warning));
    if (c.review) counts.append(badge("review", c.review));
    if (!c.error && !c.warning && !c.review && p.audited) counts.append(badge("ok", "✓"));
    a.setAttribute("aria-label", (p.name || p.key) + ": " + [c.error && plural(c.error, "error", "errors"), c.warning && plural(c.warning, "warning", "warnings"), c.review && plural(c.review, "to check", "to check")].filter(Boolean).join(", ") || (p.name || p.key));
    list.append(li);
  }
  showPage();
}

function showPage() {
  const other = current === "other";
  const p = other ? { key: "other", name: "Other files", findings: state.other, audited: true } : pageOf(current);
  $("page-title").textContent = p ? p.name || p.key : "Choose a page";
  $("frame-box").hidden = other || !p;
  $("widths").disabled = $("audit-one").disabled = other || !p;
  $("open-page").hidden = other || !p;
  if (p && !other) {
    $("open-page").href = p.href;
    if (frame.dataset.src !== p.href) { frame.dataset.src = p.href; frame.src = p.href; }
  }
  const all = p ? p.findings : [];
  const shown = all.filter((f) => filter === "all" || (filter === "review" ? f.severity === "review" : f.source === filter && f.severity !== "review"));
  const c = count(all);
  $("summary").textContent = !p ? "" :
    other ? "Problems in files no page here was built from: the config, stylesheets, partials." :
    (!p.audited ? "Not audited in the browser yet: open the page or use Audit again. " : "Audited in the browser at " + new Date(p.audited).toLocaleTimeString() + (p.width ? ", " + p.width + "px wide" : "") + (p.stale ? " (the page has changed since)" : "") + ". ") +
    [plural(c.error, "error", "errors"), plural(c.warning, "warning", "warnings"), c.review + " to check by hand"].join(", ") + ".";
  const ul = $("findings");
  ul.replaceChildren();
  for (const f of shown) ul.append(row(f, p));
}

function row(f, page) {
  const li = $("finding-row").content.firstElementChild.cloneNode(true);
  li.querySelector("[data-badge]").replaceWith(badge(f.severity, f.severity === "error" ? "Error" : f.severity === "warning" ? "Warning" : "Check by hand"));
  li.querySelector("[data-rule]").textContent = (f.source === "axe" ? "axe " : "kerf ") + f.rule + (f.impact ? " · " + f.impact : "");
  const where = f.file ? f.file + (f.line ? ":" + f.line : "") : "";
  li.querySelector("[data-where]").textContent = where ? (f.source === "axe" && !f.exact ? "inside " + where : where) : "added by code, not in a file";
  li.querySelector("[data-message]").textContent = f.message + (f.becomesError ? " (an error from " + f.becomesError + ")" : "");
  const fix = li.querySelector("[data-fix]");
  if (f.suggestion) fix.textContent = (f.source === "kerf" ? "Try: " : "") + f.suggestion; else fix.remove();
  const open = li.querySelector("[data-open]");
  if (f.file) {
    open.setAttribute("aria-label", "Open " + where + " in your editor");
    open.addEventListener("click", () => openFile(f.file, f.line || 1));
  } else open.remove();
  const show = li.querySelector("[data-show]");
  if (f.target && page && page.href) show.addEventListener("click", () => showElement(f.target, page)); else show.remove();
  const help = li.querySelector("[data-help]");
  if (f.helpUrl) help.href = f.helpUrl; else help.remove();
  if (f.html) li.querySelector("[data-html]").textContent = f.html; else li.querySelector("[data-element]").remove();
  return li;
}

async function openFile(file, line) {
  const r = await fetch("/__kerf/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, file, line }) });
  const j = await r.json().catch(() => ({}));
  say(j.editor ? "Opened " + file + ":" + line + " in " + j.editor : j.error || "Couldn't open " + file);
  if (!j.editor) alert(j.error || "Couldn't open " + file);
}

function showElement(target, page) {
  const origin = new URL(page.href, location.href).origin;
  frame.contentWindow?.postMessage({ kerf: "show", target }, origin);
  frame.scrollIntoView({ block: "nearest" });
}

addEventListener("message", (e) => {
  if (e.data?.kerf === "shown" && !e.data.found) say("That element isn't on the page any more: audit again");
});

// Audit every page in turn, in a frame off screen, at desktop width.
let auditing = false;
$("audit-all").addEventListener("click", async () => {
  if (auditing) return;
  auditing = true;
  const button = $("audit-all");
  button.disabled = true;
  const pages = state.pages.filter((p) => p.href);
  for (const [i, p] of pages.entries()) {
    button.textContent = "Auditing " + (i + 1) + " of " + pages.length + "…";
    await new Promise((done) => {
      const t = setTimeout(finish, 20000);
      function finish() { clearTimeout(t); removeEventListener("message", on); done(); }
      function on(e) { if (e.source === auditFrame.contentWindow && (e.data?.kerf === "audited" || e.data?.kerf === "audit-failed")) finish(); }
      addEventListener("message", on);
      auditFrame.src = p.href;
    });
  }
  auditFrame.src = "about:blank";
  button.textContent = "Audit every page";
  button.disabled = false;
  auditing = false;
  say("Audited " + plural(pages.length, "page", "pages"));
});

$("audit-one").addEventListener("click", () => {
  const p = pageOf(current);
  if (p) frame.contentWindow?.postMessage({ kerf: "audit" }, new URL(p.href, location.href).origin);
});

for (const r of document.querySelectorAll('input[name="width"]')) {
  r.addEventListener("change", () => {
    width = r.value;
    frame.style.width = width ? width + "px" : "100%";
    const p = pageOf(current);
    if (p) setTimeout(() => frame.contentWindow?.postMessage({ kerf: "audit" }, new URL(p.href, location.href).origin), 400);
  });
}
$("filter").addEventListener("change", (e) => { filter = e.target.value; showPage(); });
addEventListener("hashchange", () => { current = decodeURIComponent(location.hash.slice(1)); render(); });

new EventSource("/__kerf/studio/events").onmessage = load;
load();
`;

/** Layout Kerf's words don't cover: the preview's size and the off-screen audit frame. */
const EXTRA_CSS = `
#frame { display: block; width: 100%; height: 75vh; border: 0; margin-inline: auto; }
#frame-box[hidden] { display: none; }
#audit-frame { position: absolute; left: -20000px; top: 0; border: 0; }
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
`;

export interface Dashboard {
  html: (token: string) => string;
  css: string;
  js: string;
}

let built: { html: string; css: string } | undefined;

export function dashboard(): Dashboard {
  if (!built) {
    const r = compile(CONFIG, [{ path: "studio.html", source: PAGE }]);
    const errors = r.diagnostics.filter((d) => d.severity === "error");
    if (errors.length) throw new Error(`Kerf Studio's page doesn't compile: ${errors.map((d) => `${d.line}: ${d.message}`).join("; ")}`);
    built = { html: r.files[0]!.html, css: r.css + EXTRA_CSS };
  }
  const { html, css } = built;
  return { html: (token) => html.replace("__TOKEN__", token), css, js: SCRIPT };
}

/** For tests: the diagnostics of Studio's own page. */
export function dashboardDiagnostics() {
  return compile(CONFIG, [{ path: "studio.html", source: PAGE }]).diagnostics;
}
