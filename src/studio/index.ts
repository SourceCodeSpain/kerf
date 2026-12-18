import { randomBytes } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Diagnostic } from "../diagnostics.js";
import type { Ignored } from "../compiler/html.js";
import { axeSource, axeVersion } from "./axe.js";
import { dashboard } from "./dashboard.js";
import { openInEditor } from "./editor.js";
import { axeFindings, ignoredFindings, kerfFindings, pageKey, sortFindings, toFinding, type Finding, type PageReport } from "./merge.js";

export * from "./merge.js";
export { AXE_TAGS } from "./agent.js";

/** A page of the last build: its address and the file it came from. */
export interface BuiltPage {
  /** "/", "/about/", "/blog/post.html". */
  key: string;
  /** Source file, as diagnostics name it: "src/about/index.html". */
  source: string;
}

export interface BuildInfo {
  diagnostics: Diagnostic[];
  /** kerf-ignore attributes in the markup: listed with each page, for a person to see. */
  ignored?: Ignored[];
  pages: BuiltPage[];
  /** Whether page markup changed: reports from before are out of date. */
  markupChanged?: boolean;
}

export interface StudioPage {
  key: string;
  /** Where the preview loads it from. */
  href: string;
  name: string;
  source?: string;
  title?: string;
  /** When the browser last audited it (ms), if it has. */
  audited?: number;
  width?: number;
  /** The build changed the page after that audit. */
  stale?: boolean;
  findings: Finding[];
}

export interface StudioState {
  project: string;
  axe?: string;
  build: { errors: number; warnings: number; at: number };
  pages: StudioPage[];
  /** Problems in files no page was made from: the config, stylesheets, unused partials. */
  other: Finding[];
}

export interface StudioOptions {
  cwd: string;
  /** The build's output folder, served at / (unless `url` is set). */
  outDir: string;
  /** Pages come from another server (PHP, Laravel, a dev server): its address. */
  url?: string;
  /** Shown in the header. */
  project: string;
  /** Opens a file at a line; returns the editor's name (tests replace it). */
  open?: (file: string, line: number) => string | undefined;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".vtt": "text/vtt; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".pdf": "application/pdf",
};

/** The biggest report a page may send (a page with thousands of problems is still far under it). */
const MAX_REPORT = 8 * 1024 * 1024;

/**
 * Kerf Studio's side of the live server: the dashboard, the reports pages
 * send, opening files in the editor, and (without --url) the built pages.
 */
export class Studio {
  readonly token = randomBytes(16).toString("hex");
  private build: BuildInfo & { at: number } = { diagnostics: [], pages: [], at: Date.now() };
  private reports = new Map<string, PageReport>();
  private clients = new Set<ServerResponse>();
  private port = 0;

  constructor(private options: StudioOptions) {}

  /** After each build: the output folder may have moved with the config. */
  configure(options: Partial<Pick<StudioOptions, "outDir">>): void {
    Object.assign(this.options, options);
  }

  /** The address the dashboard is at, once the server is listening. */
  url(port: number): string {
    this.port = port;
    return `http://localhost:${port}/__kerf/studio/`;
  }

  /** After each build. */
  update(build: BuildInfo): void {
    this.build = { ...build, at: Date.now() };
    this.notify();
  }

  /** A page's audit, as its script sent it. */
  report(report: PageReport): void {
    const key = this.keyOf(report.url);
    if (key === undefined) return;
    this.reports.set(key, { ...report, at: Date.now() });
    this.notify();
  }

  private notify(): void {
    for (const c of this.clients) c.write(`data: {}\n\n`);
  }

  /** A page's key, from the address it reported; undefined for pages outside the site. */
  private keyOf(url: string): string | undefined {
    try {
      const u = new URL(url);
      const base = new URL(this.options.url ?? `http://localhost:${this.port}/`);
      const local = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
      if (u.port !== base.port || (u.hostname !== base.hostname && !(local(u.hostname) && local(base.hostname)))) return undefined;
      return pageKey(u.pathname);
    } catch {
      return undefined;
    }
  }

  private href(key: string): string {
    return this.options.url ? new URL(key, this.options.url).href : key;
  }

  state(): StudioState {
    const { diagnostics, pages: built, at } = this.build;
    const pages = new Map<string, StudioPage>();
    const claimed = new Set<string>();
    const add = (key: string, source?: string) => {
      const report = this.reports.get(key);
      const files = new Set([...(source ? [source] : []), ...(report?.files ?? [])]);
      files.forEach((f) => claimed.add(f));
      const kerf = kerfFindings(diagnostics, files);
      const ignores = ignoredFindings(this.build.ignored ?? [], files);
      const axe = report ? axeFindings(report, kerf) : [];
      pages.set(key, {
        key,
        href: this.href(key),
        name: key,
        source,
        title: report?.title,
        audited: report?.at,
        width: report?.width,
        stale: !!report && !!this.build.markupChanged && report.at! < at,
        findings: sortFindings([...kerf, ...axe, ...ignores]),
      });
    };
    for (const p of built) add(p.key, p.source);
    for (const key of this.reports.keys()) if (!pages.has(key)) add(key);
    const other = sortFindings(diagnostics.filter((d) => !d.file || !claimed.has(d.file)).map(toFinding));
    return {
      project: this.options.project,
      axe: axeVersion(),
      build: {
        errors: diagnostics.filter((d) => d.severity === "error").length,
        warnings: diagnostics.filter((d) => d.severity === "warning").length,
        at,
      },
      pages: [...pages.values()].sort((a, b) => a.key.localeCompare(b.key)),
      other,
    };
  }

  /** Is the request for this server by name (not another site that resolved its own name to 127.0.0.1)? */
  private ownHost(req: IncomingMessage): boolean {
    const host = req.headers.host ?? "";
    return host === `localhost:${this.port}` || host === `127.0.0.1:${this.port}` || host === `[::1]:${this.port}`;
  }

  private sameOrigin(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    return !!origin && (origin === `http://localhost:${this.port}` || origin === `http://127.0.0.1:${this.port}` || origin === `http://[::1]:${this.port}`);
  }

  /** Answer Studio's requests; false for anything else. */
  handle = (req: IncomingMessage, res: ServerResponse, path: string): boolean => {
    const method = req.method ?? "GET";

    // What pages load and send, from wherever they're served.
    if (path === "/__kerf/axe.js") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*" });
      res.end(axeSource());
      return true;
    }
    if (path === "/__kerf/report") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      if (method === "OPTIONS") {
        res.writeHead(204, { "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" }).end();
        return true;
      }
      if (method !== "POST") {
        res.writeHead(405).end();
        return true;
      }
      readBody(req, MAX_REPORT)
        .then((body) => {
          const report = JSON.parse(body) as PageReport;
          if (typeof report?.url !== "string" || !Array.isArray(report.violations) || !Array.isArray(report.incomplete)) throw new Error("bad report");
          report.files = Array.isArray(report.files) ? report.files.filter((f) => typeof f === "string") : [];
          this.report(report);
          res.writeHead(204).end();
        })
        .catch(() => res.writeHead(400).end());
      return true;
    }

    // Everything else is for the dashboard, by its own name only.
    if (!this.ownHost(req)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Kerf Studio only answers to localhost");
      return true;
    }
    const board = dashboard();
    if (path === "/__kerf/studio") {
      res.writeHead(302, { Location: "/__kerf/studio/" }).end();
      return true;
    }
    if (path === "/__kerf/studio/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      res.end(board.html(this.token));
      return true;
    }
    if (path === "/__kerf/studio/studio.css") {
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" }).end(board.css);
      return true;
    }
    if (path === "/__kerf/studio/studio.js") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }).end(board.js);
      return true;
    }
    if (path === "/__kerf/state") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(this.state()));
      return true;
    }
    if (path === "/__kerf/studio/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 1000\n\n");
      this.clients.add(res);
      req.on("close", () => this.clients.delete(res));
      return true;
    }
    if (path === "/__kerf/open") {
      // Only the dashboard can open files: its origin and the token in its page.
      if (method !== "POST" || !this.sameOrigin(req)) {
        res.writeHead(403).end();
        return true;
      }
      readBody(req, 64 * 1024)
        .then((body) => {
          const { token, file, line } = JSON.parse(body) as { token?: string; file?: string; line?: number };
          if (token !== this.token || typeof file !== "string") return json(res, 403, { error: "not allowed" });
          const full = resolve(this.options.cwd, file);
          const rel = relative(this.options.cwd, full);
          if (!rel || rel.startsWith("..") || isAbsolute(rel) || !existsSync(full)) return json(res, 404, { error: `${file} isn't a file in this project` });
          const editor = (this.options.open ?? openInEditor)(full, Number(line) || 1);
          if (!editor) return json(res, 200, { error: `No editor found to open ${file}:${line}. Set KERF_EDITOR (code, cursor, phpstorm, zed…) and start Studio again.` });
          json(res, 200, { editor });
        })
        .catch(() => json(res, 400, { error: "bad request" }));
      return true;
    }
    if (path.startsWith("/__kerf/")) return false;

    // The built pages, when Kerf's output is the site.
    if (this.options.url || method !== "GET") return false;
    void this.serveFile(path, res);
    return true;
  };

  private async serveFile(path: string, res: ServerResponse): Promise<void> {
    let rel: string;
    try {
      rel = decodeURIComponent(path);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const root = this.options.outDir;
    let file = join(root, rel);
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (statSync(file).isDirectory()) {
        if (!path.endsWith("/")) {
          res.writeHead(301, { Location: path + "/" }).end();
          return;
        }
        file = join(file, "index.html");
      }
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="en"><title>Not found</title><p>Nothing at ${escapeHtml(path)} in ${escapeHtml(this.options.outDir)}. <a href="/__kerf/studio/">Kerf Studio</a></p></html>`);
    }
  }

  close(): void {
    for (const c of this.clients) c.end();
    this.clients.clear();
  }
}

/** The pages of a build: each HTML output under outDir, with its source. */
export function builtPages(cwd: string, outDir: string, files: Array<{ source: string; output: string }>): BuiltPage[] {
  return files
    .filter((f) => /\.html?$/i.test(f.output))
    .map((f) => ({ key: pageKey("/" + relative(outDir, f.output).split(sep).join("/")), source: f.source }));
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        fail(new Error("too big"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
