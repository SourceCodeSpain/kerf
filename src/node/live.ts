import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { IncomingMessage } from "node:http";
import type { Format } from "../compiler/formats.js";
import { agentScript } from "../studio/agent.js";

/**
 * Live reload for `kerf build --watch --live`: a small HTTP server that
 * pages connect to (Server-Sent Events). After each build it tells them to
 * swap their stylesheets (only CSS changed), reload (the markup changed), or
 * show the errors in an overlay (the build failed; the last good build stays).
 */

export const DEFAULT_LIVE_PORT = 35729;

export type LiveMessage =
  | { type: "css" }
  | { type: "reload" }
  | { type: "errors"; lines: string[] }
  | { type: "ok" };

/** Formats a page can be: only these get the live script. Components (JSX, Vue…) are Vite's job. */
const PAGE_FORMATS: ReadonlySet<Format> = new Set(["html", "php", "blade", "edge", "twig", "erb", "handlebars"]);

export function liveScriptTag(port: number): string {
  return `<script src="http://localhost:${port}/__kerf/live.js" async></script>`;
}

/**
 * Add the live script before `</body>` (or `</html>`) of a page. Partials and
 * fragments without either are left alone: the page that includes them gets it.
 */
export function injectLiveScript(html: string, format: Format | undefined, tag: string): string {
  if (!format || !PAGE_FORMATS.has(format) || html.includes(tag)) return html;
  for (const close of [/<\/body\s*>/gi, /<\/html\s*>/gi]) {
    const matches = [...html.matchAll(close)];
    const last = matches.at(-1);
    if (last?.index !== undefined) return html.slice(0, last.index) + tag + "\n" + html.slice(last.index);
  }
  return html;
}

export interface LiveServer {
  port: number;
  send: (message: LiveMessage) => void;
  /** Pages connected right now. */
  clients: () => number;
  close: () => Promise<void>;
}

/**
 * Start the server on `port`, or the next free one (up to 10 tries); port 0
 * picks any free port.
 */
export interface LiveOptions {
  /** Kerf Studio: pages also audit themselves and report to this server. */
  studio?: boolean;
  /** More routes (Studio's): return true when the request was answered. */
  handle?: (req: IncomingMessage, res: ServerResponse, path: string) => boolean;
}

export async function startLiveServer(port: number, options: LiveOptions = {}): Promise<LiveServer> {
  const clients = new Set<ServerResponse>();
  let last: LiveMessage | undefined;

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    // Pages come from your own server (another origin): allow them.
    if (path === "/__kerf/live.js") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
      res.end(clientScript(actual(), options.studio));
      return;
    }
    if (path === "/__kerf/events") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 1000\n\n");
      // A page that loads while the build is broken still shows the errors.
      if (last?.type === "errors") res.write(`data: ${JSON.stringify(last)}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (options.handle?.(req, res, path)) return;
    res.writeHead(404).end();
  });
  // Keep SSE connections from holding the process open after close().
  server.keepAliveTimeout = 1000;

  const actual = () => (server.address() as AddressInfo).port;

  for (let attempt = 0; ; attempt++) {
    try {
      await new Promise<void>((ok, fail) => {
        server.once("error", fail);
        server.listen(port === 0 ? 0 : port + attempt, "127.0.0.1", () => {
          server.off("error", fail);
          ok();
        });
      });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE" || port === 0 || attempt === 9) throw e;
    }
  }

  // Comments every 25s keep proxies and browsers from dropping idle streams.
  const ping = setInterval(() => {
    for (const c of clients) c.write(": ping\n\n");
  }, 25_000);
  ping.unref();

  return {
    port: actual(),
    send(message) {
      // Any message after a build replaces the errors new pages are shown.
      last = message;
      for (const c of clients) c.write(`data: ${JSON.stringify(message)}\n\n`);
    },
    clients: () => clients.size,
    close: () =>
      new Promise<void>((done) => {
        clearInterval(ping);
        for (const c of clients) c.end();
        clients.clear();
        server.close(() => done());
        server.closeAllConnections?.();
      }),
  };
}

/** The script pages load: listens for messages and acts on them. */
function clientScript(port: number, studio = false): string {
  return `// Kerf live reload (kerf build --watch --live). Not in normal builds.
(() => {
  if (window.__kerfLive) return;
  window.__kerfLive = true;
  const events = new EventSource("http://localhost:${port}/__kerf/events");
  let overlay;

  // Swap each stylesheet for a fresh copy, removing the old one once the new
  // one has loaded, so the page never shows unstyled.
  const swapStylesheets = () => {
    for (const link of document.querySelectorAll('link[rel="stylesheet"][href]')) {
      const url = new URL(link.href, location.href);
      url.searchParams.set("kerf-live", Date.now().toString(36));
      const fresh = link.cloneNode();
      fresh.href = url.href;
      fresh.addEventListener("load", () => link.remove(), { once: true });
      fresh.addEventListener("error", () => fresh.remove(), { once: true });
      link.after(fresh);
    }
  };

  const hideErrors = () => {
    overlay?.remove();
    overlay = undefined;
  };

  // The errors in a corner panel, in a shadow root so the page's CSS can't reach it.
  const showErrors = (lines) => {
    hideErrors();
    overlay = document.createElement("kerf-live-errors");
    const root = overlay.attachShadow({ mode: "open" });
    root.innerHTML = \`<style>
      :host { all: initial; position: fixed; z-index: 2147483647; inset: auto 16px 16px 16px; display: block; }
      div { max-width: 720px; margin-left: auto; max-height: 50vh; overflow: auto; background: #1d1b1a; color: #f4f1ee;
        border: 2px solid #e5484d; border-radius: 8px; padding: 12px 16px; font: 13px/1.5 ui-monospace, Menlo, Consolas, monospace;
        box-shadow: 0 8px 24px rgb(0 0 0 / 0.3); }
      header { display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 8px; font-weight: 700; }
      button { font: inherit; color: inherit; background: none; border: 1px solid currentColor; border-radius: 4px; padding: 4px 12px; cursor: pointer; }
      pre { margin: 0; white-space: pre-wrap; }
    </style>
    <div role="alert">
      <header><span>Kerf: the build failed, showing the last good one</span><button type="button">Close</button></header>
      <pre></pre>
    </div>\`;
    root.querySelector("pre").textContent = lines.join("\\n");
    root.querySelector("button").addEventListener("click", hideErrors);
    document.documentElement.append(overlay);
  };

  events.addEventListener("message", (e) => {
    const message = JSON.parse(e.data);
    if (message.type === "css") { hideErrors(); swapStylesheets(); }
    else if (message.type === "reload") location.reload();
    else if (message.type === "errors") showErrors(message.lines);
    else if (message.type === "ok") hideErrors();
    if (window.__kerfStudioAudit && (message.type === "css" || message.type === "ok")) setTimeout(window.__kerfStudioAudit, 300);
  });
${studio ? agentScript(port) : ""}})();
`;
}
