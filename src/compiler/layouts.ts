import { parse, parseFragment, type DefaultTreeAdapterMap } from "parse5";
import type { Diagnostic } from "../diagnostics.js";
import type { Locate } from "./html.js";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/**
 * Layouts and includes for plain HTML, put together before a page is compiled:
 *
 *   <kerf-include src="_partials/footer.html"></kerf-include>
 *   <kerf-layout src="_layouts/docs.html">
 *     <title slot="head">Markup</title>
 *     <h1>Markup</h1>…
 *   </kerf-layout>
 *
 * The two elements are the same thing: the file at `src` (relative to the
 * input folder) takes the element's place, with the element's content filling
 * its <slot> elements. Children with slot="name" fill <slot name="name">; the
 * rest fills the unnamed <slot>. A <slot>'s own content is used when nothing
 * fills it. Included files can include others.
 *
 * Links in included files that point at the page being built get
 * aria-current="page", so a shared nav marks the current page by itself.
 */

/** Where the files to include come from. Paths are relative to the input folder, with "/". */
export interface IncludeHost {
  read(path: string): { source: string; file: string } | undefined;
}

export interface Expanded {
  text: string;
  /** Where each offset of `text` came from. */
  locate: Locate;
  diagnostics: Diagnostic[];
  /** Input-relative paths of every file included, for watch mode and outputs. */
  uses: string[];
}

const TAGS = new Set(["kerf-include", "kerf-layout"]);

/** Is this input-relative path a layout or partial (in a folder starting with "_")? */
export function isPartial(path: string): boolean {
  return path.split("/").slice(0, -1).some((d) => d.startsWith("_"));
}

/** Quick test, so pages without includes are compiled as they are. */
export const hasIncludes = (source: string) => /<kerf-(include|layout)[\s>/]/i.test(source);

/**
 * True when `href` (as written on the page at `pagePath`) points at that page.
 * Links with a query or a fragment point into it, not at it, and are left alone.
 */
export function pointsAt(href: string, pagePath: string): boolean {
  if (/[?#]/.test(href) || !href.trim()) return false;
  const base = "http://kerf.invalid";
  const norm = (p: string) => p.replace(/\/index\.html$/, "/");
  let url: URL;
  try {
    url = new URL(href, `${base}/${pagePath}`);
  } catch {
    return false;
  }
  return url.origin === base && norm(decodeURI(url.pathname)) === norm(`/${pagePath}`);
}

interface Range {
  start: number;
  end: number;
}

interface Include extends Range {
  kind: "include";
  tag: string;
  src: string | undefined;
  /** Content between the tags; empty when self-closed. */
  inner: Range;
  /** Children with slot="name": their range and the attribute's (to remove it). */
  assigned: Array<Range & { name: string; attr: Range }>;
  /** An error found while reading the element itself. */
  problem?: string;
}

interface Slot extends Range {
  kind: "slot";
  name: string;
  inner: Range;
}

interface Link {
  /** Where aria-current goes: right after "<a". */
  at: number;
  href: string;
}

interface Frame {
  path: string;
  file: string;
  source: string;
  lineStarts: number[];
  nodes: Array<Include | Slot>;
  links: Link[];
}

interface Piece {
  out: number;
  frame: Frame;
  src: number;
}

/** Output being put together, with where each part came from. */
class Out {
  text = "";
  pieces: Piece[] = [];

  copy(frame: Frame, start: number, end: number, current?: (href: string) => boolean) {
    let s = start;
    if (current) {
      for (const link of frame.links) {
        if (link.at < start || link.at >= end || !current(link.href)) continue;
        this.raw(frame, s, link.at);
        this.pieces.push({ out: this.text.length, frame, src: link.at });
        this.text += ` aria-current="page"`;
        s = link.at;
      }
    }
    this.raw(frame, s, end);
  }

  private raw(frame: Frame, start: number, end: number) {
    if (start >= end) return;
    this.pieces.push({ out: this.text.length, frame, src: start });
    this.text += frame.source.slice(start, end);
  }

  append(other: Out) {
    for (const p of other.pieces) this.pieces.push({ ...p, out: p.out + this.text.length });
    this.text += other.text;
  }
}

function lineStartsOf(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") starts.push(i + 1);
  return starts;
}

function lineOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const isElement = (n: Node): n is Element => "tagName" in n;
const attr = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value;

/** Read a file's include elements, slots and links, by offset. */
function read(path: string, file: string, source: string): Frame {
  const isDocument = /<!doctype|<(html|head|body)[\s>]/i.test(source);
  const opts = { sourceCodeLocationInfo: true } as const;
  const root = isDocument ? parse(source, opts) : parseFragment(source, opts);
  const nodes: Array<Include | Slot> = [];
  const links: Link[] = [];

  const range = (el: Element): { start: number; end: number; inner: Range; closed: boolean } | undefined => {
    const loc = el.sourceCodeLocation;
    if (!loc?.startTag) return undefined;
    const tagEnd = loc.startTag.endOffset;
    if (source.slice(loc.startTag.startOffset, tagEnd).endsWith("/>")) {
      return { start: loc.startOffset, end: tagEnd, inner: { start: tagEnd, end: tagEnd }, closed: true };
    }
    if (!loc.endTag) return { start: loc.startOffset, end: tagEnd, inner: { start: tagEnd, end: tagEnd }, closed: false };
    return { start: loc.startOffset, end: loc.endTag.endOffset, inner: { start: tagEnd, end: loc.endTag.startOffset }, closed: true };
  };

  const visit = (node: Node) => {
    if (isElement(node)) {
      const r = range(node);
      if (r && TAGS.has(node.tagName)) {
        const assigned: Include["assigned"] = [];
        if (r.inner.end > r.inner.start) {
          for (const c of node.childNodes) {
            const name = isElement(c) ? attr(c, "slot") : undefined;
            const loc = isElement(c) ? c.sourceCodeLocation : undefined;
            const a = loc?.attrs?.slot;
            if (name === undefined || !loc || !a) continue;
            const end = loc.endTag?.endOffset ?? loc.startTag?.endOffset ?? loc.endOffset;
            assigned.push({ name, start: loc.startOffset, end, attr: { start: a.startOffset, end: a.endOffset } });
          }
        }
        nodes.push({
          kind: "include",
          tag: node.tagName,
          src: attr(node, "src"),
          start: r.start,
          end: r.end,
          inner: r.inner,
          assigned,
          problem: r.closed ? undefined : `<${node.tagName}> needs a closing </${node.tagName}>, or "/>"`,
        });
      } else if (r && node.tagName === "slot") {
        nodes.push({ kind: "slot", name: attr(node, "name") ?? "", start: r.start, end: r.end, inner: r.inner });
      } else if (node.tagName === "a") {
        const href = attr(node, "href");
        const loc = node.sourceCodeLocation?.startTag;
        if (href !== undefined && attr(node, "aria-current") === undefined && loc) {
          links.push({ at: loc.startOffset + 2, href });
        }
      }
    }
    // <template> content is the page's own (web components use <slot> there).
    if ("childNodes" in node) for (const c of node.childNodes) visit(c);
  };
  visit(root as Node);
  nodes.sort((a, b) => a.start - b.start);
  links.sort((a, b) => a.at - b.at);
  return { path, file, source, lineStarts: lineStartsOf(source), nodes, links };
}

/** Collapse "a/./b/../c" to "a/c"; undefined when it leaves the input folder. */
function normalise(path: string): string | undefined {
  const out: string[] = [];
  for (const part of path.replace(/^\/+/, "").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!out.length) return undefined;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

const MAX_DEPTH = 20;

/**
 * Put a page together from its layouts and includes. `pagePath` is the page's
 * path relative to the input folder, for aria-current; `file` its display name.
 */
export function expandIncludes(pagePath: string, file: string, source: string, host: IncludeHost): Expanded {
  const diagnostics: Diagnostic[] = [];
  const uses = new Set<string>();
  const frames = new Map<string, Frame>();
  const current = (href: string) => pointsAt(href, pagePath);
  const page = read(pagePath, file, source);

  const error = (frame: Frame, offset: number, message: string, suggestion?: string) => {
    diagnostics.push({ rule: "syntax", severity: "error", file: frame.file, line: lineOf(frame.lineStarts, offset), message, suggestion });
  };

  /** Slot contents provided to an included file, and which were used. */
  interface Slots {
    contents: Map<string, Out>;
    used: Set<string>;
  }

  const expandRange = (frame: Frame, start: number, end: number, slots: Slots | undefined, stack: string[]): Out => {
    const out = new Out();
    const linkCheck = frame === page ? undefined : current;
    let cursor = start;
    for (const node of frame.nodes) {
      if (node.start < cursor || node.end > end) continue;
      if (node.kind === "slot" && !slots) continue;
      out.copy(frame, cursor, node.start, linkCheck);
      cursor = node.end;
      if (node.kind === "slot") {
        const given = slots!.contents.get(node.name);
        if (given) {
          slots!.used.add(node.name);
          out.append(given);
        } else {
          out.append(expandRange(frame, node.inner.start, node.inner.end, slots, stack));
        }
        continue;
      }
      out.append(include(frame, node, slots, stack));
    }
    out.copy(frame, cursor, end, linkCheck);
    return out;
  };

  const include = (frame: Frame, node: Include, slots: Slots | undefined, stack: string[]): Out => {
    if (node.problem) {
      error(frame, node.start, node.problem);
      return new Out();
    }
    if (!node.src?.trim()) {
      error(frame, node.start, `<${node.tag}> needs src="…", a path in the input folder`, `<${node.tag} src="_partials/header.html">`);
      return new Out();
    }
    const path = normalise(node.src.trim());
    if (path === undefined) {
      error(frame, node.start, `${node.src} — outside the input folder`);
      return new Out();
    }
    if (stack.includes(path) || stack.length > MAX_DEPTH) {
      error(frame, node.start, `${path} includes itself (${[...stack, path].join(" → ")})`);
      return new Out();
    }
    let target = frames.get(path);
    if (!target) {
      const found = host.read(path);
      if (!found) {
        error(frame, node.start, `${node.src} — file not found in the input folder`);
        return new Out();
      }
      target = read(path, found.file, found.source);
      frames.set(path, target);
    }
    uses.add(path);

    // What this element gives each slot: children with slot="name", and the rest.
    const contents = new Map<string, Out>();
    const add = (name: string, part: Out) => {
      const o = contents.get(name) ?? new Out();
      o.append(part);
      contents.set(name, o);
    };
    let cursor = node.inner.start;
    const rest = new Out();
    for (const a of node.assigned) {
      rest.append(expandRange(frame, cursor, a.start, slots, stack));
      // A <slot> passed on or a <kerf-include> is replaced whole, attribute and all.
      const own = frame.nodes.find((n) => n.start === a.start);
      if (own && (own.kind === "include" || slots)) {
        add(a.name, expandRange(frame, a.start, a.end, slots, stack));
      } else {
        // Drop the attribute and the space before it.
        let attrStart = a.attr.start;
        while (attrStart > a.start && /\s/.test(frame.source[attrStart - 1]!)) attrStart--;
        const part = expandRange(frame, a.start, attrStart, slots, stack);
        part.append(expandRange(frame, a.attr.end, a.end, slots, stack));
        add(a.name, part);
      }
      cursor = a.end;
    }
    rest.append(expandRange(frame, cursor, node.inner.end, slots, stack));
    if (rest.text.trim()) add("", rest);

    const given: Slots = { contents, used: new Set() };
    const body = expandRange(target, 0, target.source.length, given, [...stack, path]);
    for (const name of contents.keys()) {
      if (given.used.has(name)) continue;
      error(
        frame,
        node.start,
        name ? `slot "${name}" — ${path} has no <slot name="${name}">` : `${path} has no <slot> for this content`,
        name ? undefined : `<slot></slot> in ${path}, or put the content in a slot it has`,
      );
    }
    return body;
  };

  const out = expandRange(page, 0, source.length, undefined, [pagePath]);
  const pieces = out.pieces;
  const locate: Locate = (offset) => {
    let lo = 0;
    let hi = pieces.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pieces[mid]!.out <= offset) lo = mid;
      else hi = mid - 1;
    }
    const p = pieces[lo];
    if (!p) return { file, line: 1 };
    const src = Math.min(p.src + (offset - p.out), p.frame.source.length);
    return { file: p.frame.file, line: lineOf(p.frame.lineStarts, src) };
  };
  return { text: out.text, locate, diagnostics, uses: [...uses] };
}
