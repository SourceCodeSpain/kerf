import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compile } from "../compiler/index.js";
import { formatOfSource } from "../compiler/formats.js";
import { buildSystem, type System } from "../compiler/system.js";
import { laterError, type Diagnostic } from "../diagnostics.js";
import { CONFIG_FILES, ProjectError, display, loadConfig, projectPaths, runProject, type LoadedConfig } from "../node/project.js";
import { locate, type Fix } from "./fixes.js";
import { listen, writer, type Message } from "./rpc.js";
import { completionsAt, hoverAt, sValueAt, type Kind } from "./words.js";

/**
 * `kerf lsp`: a language server, so an editor shows Kerf's diagnostics as you
 * type, completes s= words from your config, shows the CSS a word becomes on
 * hover, and applies suggestions as quick fixes.
 *
 * Diagnostics come from the same project check as `kerf check`, with the
 * editor's unsaved buffers read in place of the files on disk, so layouts,
 * includes and your own CSS are checked exactly as a build would.
 */

interface Position {
  line: number;
  character: number;
}
interface Range {
  start: Position;
  end: Position;
}
interface LspDiagnostic {
  range: Range;
  severity: 1 | 2;
  source: "kerf";
  code: string;
  message: string;
  data?: { fixes: Fix[] };
}

interface Project {
  root: string;
  /** Config file mtime when loaded, to reload after an edit. */
  stamp?: number;
  loaded?: LoadedConfig;
  system?: System;
  error?: string;
  /** URIs that have diagnostics published, so they can be cleared. */
  published: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
}

const KIND: Record<Kind, number> = { word: 14, value: 12, component: 7, variant: 20, colour: 16, prefix: 9 };
const DELAY = 150;

export class Server {
  private docs = new Map<string, string>();
  private projects = new Map<string, Project>();
  private shuttingDown = false;

  constructor(
    private send: (m: Message) => void,
    private exit: (code: number) => void = () => {},
  ) {}

  async handle(m: Message): Promise<void> {
    if (m.method === undefined) return; // A response to something we never ask.
    try {
      const result = await this.dispatch(m.method, m.params as Record<string, any>);
      if (m.id !== undefined && m.id !== null) this.send({ jsonrpc: "2.0", id: m.id, result: result ?? null });
    } catch (e) {
      if (m.id !== undefined && m.id !== null) {
        this.send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } });
      }
    }
  }

  private async dispatch(method: string, p: Record<string, any>): Promise<unknown> {
    switch (method) {
      case "initialize":
        return {
          capabilities: {
            textDocumentSync: { openClose: true, change: 1, save: true },
            completionProvider: { triggerCharacters: [" ", ":", '"', "'"] },
            hoverProvider: true,
            codeActionProvider: { codeActionKinds: ["quickfix"] },
          },
          serverInfo: { name: "kerf" },
        };
      case "shutdown":
        this.shuttingDown = true;
        for (const pr of this.projects.values()) clearTimeout(pr.timer);
        return null;
      case "exit":
        this.exit(this.shuttingDown ? 0 : 1);
        return;
      case "textDocument/didOpen":
        this.docs.set(p.textDocument.uri, p.textDocument.text);
        this.schedule(p.textDocument.uri);
        return;
      case "textDocument/didChange": {
        const last = p.contentChanges.at(-1);
        if (last && !last.range) this.docs.set(p.textDocument.uri, last.text);
        this.schedule(p.textDocument.uri);
        return;
      }
      case "textDocument/didSave":
        this.schedule(p.textDocument.uri);
        return;
      case "textDocument/didClose":
        this.docs.delete(p.textDocument.uri);
        this.schedule(p.textDocument.uri);
        return;
      case "workspace/didChangeWatchedFiles":
        // A config, or a file the open pages include, changed on disk.
        for (const pr of this.projects.values()) {
          pr.stamp = undefined;
          this.recheck(pr);
        }
        return;
      case "textDocument/completion":
        return this.completion(p.textDocument.uri, p.position);
      case "textDocument/hover":
        return this.hover(p.textDocument.uri, p.position);
      case "textDocument/codeAction":
        return this.codeActions(p.textDocument.uri, p.context?.diagnostics ?? []);
      default:
        return null;
    }
  }

  /** The folder with the nearest kerf.config.js above a file. */
  private rootOf(file: string): string | undefined {
    for (let d = dirname(file); ; d = dirname(d)) {
      if (CONFIG_FILES.some((f) => existsSync(join(d, f)))) return d;
      if (dirname(d) === d) return undefined;
    }
  }

  private projectFor(uri: string): Project | undefined {
    if (!uri.startsWith("file:")) return undefined;
    const root = this.rootOf(fileURLToPath(uri));
    if (!root) return undefined;
    let pr = this.projects.get(root);
    if (!pr) this.projects.set(root, (pr = { root, published: new Set() }));
    return pr;
  }

  /** Load (or reload, after an edit) the project's config and build its system. */
  private async config(pr: Project): Promise<void> {
    const file = CONFIG_FILES.map((f) => join(pr.root, f)).find((f) => existsSync(f));
    const stamp = file ? statSync(file).mtimeMs : -1;
    if (pr.stamp === stamp) return;
    pr.stamp = stamp;
    try {
      pr.loaded = await loadConfig(pr.root);
      pr.system = buildSystem(pr.loaded.config, display(pr.root, pr.loaded.path)).system;
      pr.error = undefined;
    } catch (e) {
      pr.loaded = pr.system = undefined;
      pr.error = e instanceof Error ? e.message : String(e);
    }
  }

  private schedule(uri: string): void {
    const pr = this.projectFor(uri);
    if (pr) this.recheck(pr);
  }

  private recheck(pr: Project): void {
    clearTimeout(pr.timer);
    pr.timer = setTimeout(() => void this.check(pr), DELAY);
  }

  /** Check the whole project as `kerf check` would, with open buffers in place of files. */
  async check(pr: Project): Promise<void> {
    if (this.shuttingDown) return;
    await this.config(pr);
    const found: Diagnostic[] = [];
    const configFile = CONFIG_FILES.find((f) => existsSync(join(pr.root, f))) ?? CONFIG_FILES[0]!;
    if (!pr.loaded) {
      found.push({ rule: "config", severity: "error", file: configFile, line: 1, message: pr.error ?? "config not loaded" });
    } else {
      const read = async (f: string) => this.docs.get(pathToFileURL(f).href) ?? readFileSync(f, "utf8");
      const input = projectPaths(pr.root, pr.loaded.config).input;
      try {
        found.push(...(await runProject(pr.root, pr.loaded, { write: false, read })).result.diagnostics);
      } catch (e) {
        if (!(e instanceof ProjectError)) throw e;
        // No input folder (a Vite app keeps pages elsewhere): open files are checked one by one below.
      }
      // Open files the project check doesn't reach: outside the input folder.
      for (const [uri, text] of this.docs) {
        if (!uri.startsWith("file:")) continue;
        const abs = fileURLToPath(uri);
        const inProject = this.rootOf(abs) === pr.root;
        const inInput = existsSync(input) && !relative(input, abs).startsWith("..") && !isAbsolute(relative(input, abs));
        if (!inProject || inInput) continue;
        const path = display(pr.root, abs);
        const css = abs.toLowerCase().endsWith(".css");
        if (!css && !formatOfSource(abs, text)) continue;
        const r = css
          ? compile(pr.loaded.config, [], display(pr.root, pr.loaded.path), [{ path, source: text }])
          : compile(pr.loaded.config, [{ path, source: text }], display(pr.root, pr.loaded.path));
        found.push(...r.diagnostics.filter((d) => d.file === path));
      }
    }
    this.publish(pr, found);
  }

  private text(uri: string): string | undefined {
    const open = this.docs.get(uri);
    if (open !== undefined) return open;
    try {
      return readFileSync(fileURLToPath(uri), "utf8");
    } catch {
      return undefined;
    }
  }

  private publish(pr: Project, found: Diagnostic[]): void {
    const byUri = new Map<string, LspDiagnostic[]>();
    for (const d of found) {
      const uri = pathToFileURL(resolve(pr.root, d.file ?? CONFIG_FILES[0]!)).href;
      const line = Math.max(0, (d.line ?? 1) - 1);
      const text = (this.text(uri) ?? "").split(/\r?\n/)[line] ?? "";
      const at = locate(text, d);
      const fix = d.suggestion ? ` → ${d.suggestion.startsWith("nearest") ? "" : "try "}${d.suggestion}` : "";
      const list = byUri.get(uri) ?? [];
      list.push({
        range: { start: { line, character: at.start }, end: { line, character: at.end } },
        severity: d.severity === "error" ? 1 : 2,
        source: "kerf",
        code: d.rule,
        message: d.message + laterError(d) + fix,
        ...(at.fixes.length ? { data: { fixes: at.fixes } } : {}),
      });
      byUri.set(uri, list);
    }
    for (const uri of pr.published) if (!byUri.has(uri)) this.notify(uri, []);
    for (const [uri, list] of byUri) this.notify(uri, list);
    pr.published = new Set(byUri.keys());
  }

  private notify(uri: string, diagnostics: LspDiagnostic[]): void {
    this.send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics } });
  }

  private offsetOf(text: string, pos: Position): number {
    let offset = 0;
    for (let line = 0; line < pos.line; line++) {
      const nl = text.indexOf("\n", offset);
      if (nl === -1) return text.length;
      offset = nl + 1;
    }
    return Math.min(text.length, offset + pos.character);
  }

  private positionOf(text: string, offset: number): Position {
    const before = text.slice(0, offset);
    const line = before.split("\n").length - 1;
    return { line, character: offset - (before.lastIndexOf("\n") + 1) };
  }

  private async withSystem(uri: string) {
    const pr = this.projectFor(uri);
    const text = this.docs.get(uri);
    if (!pr || text === undefined) return undefined;
    await this.config(pr);
    if (!pr.system || !pr.loaded) return undefined;
    return { pr, text, system: pr.system, config: pr.loaded.config };
  }

  private async completion(uri: string, pos: Position) {
    const ctx = await this.withSystem(uri);
    if (!ctx) return null;
    const offset = this.offsetOf(ctx.text, pos);
    const s = sValueAt(ctx.text, offset);
    if (!s) return null;
    const { items, from } = completionsAt(s.value, offset - s.start, ctx.system);
    const range = { start: this.positionOf(ctx.text, s.start + from), end: pos };
    return {
      isIncomplete: false,
      items: items.map((c) => ({
        label: c.label,
        kind: KIND[c.kind],
        detail: c.detail,
        ...(c.colour ? { documentation: c.colour } : {}),
        sortText: `${c.rank}`.padStart(3, "0") + c.label,
        filterText: c.label,
        textEdit: { range, newText: c.again && !c.label.endsWith(":") ? `${c.label} ` : c.label },
        ...(c.again ? { command: { title: "Suggest", command: "editor.action.triggerSuggest" } } : {}),
      })),
    };
  }

  private async hover(uri: string, pos: Position) {
    const ctx = await this.withSystem(uri);
    if (!ctx) return null;
    const offset = this.offsetOf(ctx.text, pos);
    const s = sValueAt(ctx.text, offset);
    if (!s) return null;
    const h = hoverAt(s.value, offset - s.start, ctx.config, ctx.system);
    if (!h) return null;
    return {
      contents: { kind: "markdown", value: h.contents },
      range: { start: this.positionOf(ctx.text, s.start + h.start), end: this.positionOf(ctx.text, s.start + h.end) },
    };
  }

  private codeActions(uri: string, diagnostics: LspDiagnostic[]) {
    return diagnostics
      .filter((d) => d.source === "kerf" && d.data?.fixes?.length)
      .flatMap((d) =>
        d.data!.fixes.map((f, i) => {
          const line = d.range.start.line;
          const range = { start: { line, character: f.start }, end: { line, character: f.end } };
          return { title: f.title, kind: "quickfix", diagnostics: [d], isPreferred: i === 0, edit: { changes: { [uri]: [{ range, newText: f.text }] } } };
        }),
      );
  }
}

/** Run on stdin and stdout until the editor says exit. */
export function serve(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Promise<number> {
  return new Promise((done) => {
    // Let go of the input, or an open stdin keeps the process alive after exit.
    const finish = (code: number) => {
      (input as NodeJS.ReadableStream & { destroy?: () => void }).destroy?.();
      done(code);
    };
    const server = new Server(writer(output as never), finish);
    listen(input as never, (m) => void server.handle(m));
    input.on("end", () => finish(0));
  });
}
