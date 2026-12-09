/**
 * Template formats. Kerf reads every format as HTML: template code is first
 * "masked", replaced character for character with filler (newlines kept),
 * so the markup around it parses normally and every offset and line number
 * still points at the original source. Rewrites are then applied to the
 * original, so template code passes through untouched.
 */

export type Format =
  | "html"
  | "php"
  | "blade"
  | "edge"
  | "twig"
  | "erb"
  | "handlebars"
  | "vue"
  | "svelte"
  | "astro"
  | "jsx";

/** Longest suffix first, so .blade.php wins over .php. */
const EXTENSIONS: Array<[string, Format]> = [
  [".blade.php", "blade"],
  [".edge", "edge"],
  [".html", "html"],
  [".htm", "html"],
  [".php", "php"],
  [".phtml", "php"],
  [".twig", "twig"],
  [".njk", "twig"],
  [".jinja", "twig"],
  [".jinja2", "twig"],
  [".liquid", "twig"],
  [".erb", "erb"],
  [".ejs", "erb"],
  [".hbs", "handlebars"],
  [".handlebars", "handlebars"],
  [".mustache", "handlebars"],
  [".vue", "vue"],
  [".svelte", "svelte"],
  [".astro", "astro"],
  [".jsx", "jsx"],
  [".tsx", "jsx"],
];

/** File extensions Kerf compiles. */
export const TEMPLATE_EXTENSIONS = EXTENSIONS.map(([ext]) => ext);

export function formatOf(path: string): Format | undefined {
  const lower = path.toLowerCase();
  return EXTENSIONS.find(([ext]) => lower.endsWith(ext))?.[1];
}

/**
 * Plain JavaScript files that may hold JSX, as many Next.js apps do. Not in
 * EXTENSIONS: one is compiled only when it uses s= in JSX (see jsxInJs).
 */
export const JS_EXTENSIONS = [".js", ".mjs"];
export const isJs = (path: string) => JS_EXTENSIONS.some((ext) => path.toLowerCase().endsWith(ext));

const S_ATTR = /\ss\s*=\s*["'{]/;

/**
 * Does this JavaScript use s= in JSX? A cheap test for "s=" first, then the
 * JSX reader the .jsx path uses: with the JavaScript masked, an s= must
 * still be there, on a JSX element. Strings, comments and plain code that
 * happen to contain s= don't count.
 */
export function jsxInJs(source: string): boolean {
  return S_ATTR.test(source) && S_ATTR.test(maskTemplate(source, "jsx").text);
}

/** The format of a file, given its text: .js and .mjs are JSX when they use s= in JSX. */
export function formatOfSource(path: string, source: string): Format | undefined {
  return formatOf(path) ?? (isJs(path) && jsxInJs(source) ? "jsx" : undefined);
}

/** Formats whose attributes can hold a {expression}. */
export const BRACE_ATTRS: ReadonlySet<Format> = new Set(["jsx", "svelte", "astro"]);

export interface Masked {
  /** The source with code replaced by filler; same length and newlines. */
  text: string;
  /** Code ranges [start, end), sorted, not overlapping. */
  code: Array<[number, number]>;
}

const FILL = "_";

/** Collects code ranges, then builds the masked text. */
class Masker {
  ranges: Array<[number, number]> = [];
  constructor(readonly src: string) {}

  add(start: number, end: number) {
    if (end > start) this.ranges.push([start, Math.min(end, this.src.length)]);
  }

  /** Is `i` inside a range already added? */
  inside(i: number) {
    return this.ranges.some(([s, e]) => i >= s && i < e);
  }

  result(): Masked {
    const sorted = [...this.ranges].sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const r of sorted) {
      const last = merged.at(-1);
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    let text = "";
    let at = 0;
    for (const [s, e] of merged) {
      text += this.src.slice(at, s) + this.src.slice(s, e).replace(/[^\r\n]/g, FILL);
      at = e;
    }
    text += this.src.slice(at);
    return { text, code: merged };
  }

  /** Mask every `open … close` pair (close missing: to the end). */
  pairs(open: string, close: string, from = 0, to = this.src.length) {
    let i = this.src.indexOf(open, from);
    while (i !== -1 && i < to) {
      if (this.inside(i)) {
        i = this.src.indexOf(open, i + 1);
        continue;
      }
      const j = this.src.indexOf(close, i + open.length);
      const end = j === -1 ? this.src.length : j + close.length;
      this.add(i, end);
      i = this.src.indexOf(open, end);
    }
  }

  /** Mask the contents of <script> elements: JS, never markup. */
  scripts() {
    const re = /<script\b[^>]*>/gi;
    for (let m = re.exec(this.src); m; m = re.exec(this.src)) {
      const start = m.index + m[0].length;
      const close = this.src.toLowerCase().indexOf("</script", start);
      const end = close === -1 ? this.src.length : close;
      this.add(start, end);
      re.lastIndex = end;
    }
  }

  /** Ranges of <script> and <style> contents, which brace masking must skip. */
  rawTextRanges(): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    const re = /<(script|style)\b[^>]*>/gi;
    for (let m = re.exec(this.src); m; m = re.exec(this.src)) {
      const start = m.index + m[0].length;
      const close = this.src.toLowerCase().indexOf(`</${m[1]!.toLowerCase()}`, start);
      const end = close === -1 ? this.src.length : close;
      out.push([start, end]);
      re.lastIndex = end;
    }
    return out;
  }

  /**
   * Mask balanced {…} outside script/style (Svelte, Astro markup). With
   * `keepJsx` (Astro), markup inside an expression, as in
   * {items.map((i) => <li s="…">{i}</li>)}, stays visible so its s= compiles.
   */
  braces(from = 0, keepJsx = false) {
    const raw = this.rawTextRanges();
    for (let i = from; i < this.src.length; i++) {
      const skip = raw.find(([s, e]) => i >= s && i < e);
      if (skip) {
        i = skip[1] - 1;
        continue;
      }
      if (this.src[i] === "{" && !this.inside(i)) {
        // Block tags ({/if}, {:else}) aren't expressions: "/" would read as a regex.
        const simple = this.src[i + 1] === "/" || this.src[i + 1] === ":";
        const close = this.src.indexOf("}", i);
        const nested: Array<[number, number]> = [];
        const end = simple
          ? close === -1
            ? this.src.length
            : close + 1
          : skipJs(this.src, i + 1, "}", keepJsx ? (s, e) => nested.push([s, e]) : undefined);
        if (nested.length) maskKeepingJsx(this, [[i, end]], nested);
        else this.add(i, end);
        i = end - 1;
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* JavaScript scanning: enough to find where expressions and JSX end. */

const isIdent = (c: string | undefined) => !!c && /[\w$]/.test(c);

/** Skip a string or template literal starting at i (the quote). Returns the index after it. */
function skipString(src: string, i: number): number {
  const q = src[i]!;
  let j = i + 1;
  while (j < src.length) {
    const c = src[j]!;
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === q) return j + 1;
    if (q === "`" && c === "$" && src[j + 1] === "{") {
      j = skipJs(src, j + 2, "}");
      continue;
    }
    if (q !== "`" && c === "\n") return j; // unterminated
    j++;
  }
  return j;
}

/** Previous non-space character before i. */
function prevSignificant(src: string, i: number): { ch: string | undefined; word: string } {
  let j = i - 1;
  while (j >= 0 && /\s/.test(src[j]!)) j--;
  let k = j;
  while (k >= 0 && isIdent(src[k])) k--;
  return { ch: src[j], word: src.slice(k + 1, j + 1) };
}

/** Can a `/` at i start a regex literal (rather than divide)? */
function regexAllowed(src: string, i: number): boolean {
  const { ch, word } = prevSignificant(src, i);
  if (ch === undefined) return true;
  if (/[\w$]/.test(ch)) return ["return", "typeof", "case", "do", "else", "in", "of", "yield", "await"].includes(word);
  return !/[)\]}]/.test(ch);
}

function skipRegex(src: string, i: number): number {
  let j = i + 1;
  let cls = false;
  while (j < src.length && src[j] !== "\n") {
    const c = src[j]!;
    if (c === "\\") j++;
    else if (c === "[") cls = true;
    else if (c === "]") cls = false;
    else if (c === "/" && !cls) {
      j++;
      while (isIdent(src[j])) j++;
      return j;
    }
    j++;
  }
  return j;
}

/** Does a `<` at i start JSX (rather than compare, or open a TS generic)? */
function jsxStarts(src: string, i: number): boolean {
  const next = src[i + 1];
  if (!(next === ">" || (next && /[A-Za-z]/.test(next)))) return false;
  const { ch, word } = prevSignificant(src, i);
  if (ch === undefined) return true;
  if (/[\w$]/.test(ch)) return ["return", "yield", "await", "default", "case", "else", "in", "of"].includes(word);
  return /[(,=:?[{};&|!>+\-*%~^]/.test(ch);
}

/**
 * Skip JavaScript from i until `stop` at depth 0 (returns the index after
 * it) or the end. With `onJsx`, each JSX element found is reported, so the
 * caller can keep it visible.
 */
function skipJs(src: string, i: number, stop: string | undefined, onJsx?: (start: number, end: number) => void): number {
  let depth = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(src, i);
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (c === "/" && regexAllowed(src, i)) {
      i = skipRegex(src, i);
      continue;
    }
    if (c === "<" && jsxStarts(src, i)) {
      const end = skipJsxElement(src, i, onJsx);
      onJsx?.(i, end);
      i = end;
      continue;
    }
    if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") {
      if (depth === 0 && c === stop) return i + 1;
      depth--;
    }
    i++;
  }
  return i;
}

/**
 * Skip one JSX element (with its children) starting at the `<`. Expressions
 * inside it are passed to `onExpr` as code; JSX inside child expressions is
 * reported through `onJsx` so it stays visible.
 */
function skipJsxElement(
  src: string,
  start: number,
  onJsx?: (start: number, end: number) => void,
  onExpr?: (start: number, end: number) => void,
): number {
  // Our own collectors, when the caller only wants the end.
  const exprs = onExpr ?? (() => {});
  let i = start;
  let depth = 0;
  while (i < src.length) {
    if (src[i] === "<") {
      const closing = src[i + 1] === "/";
      i += closing ? 2 : 1;
      while (i < src.length && /[\w.:$-]/.test(src[i]!)) i++;
      // Attributes until > or />.
      let selfClosing = false;
      while (i < src.length && src[i] !== ">") {
        const c = src[i]!;
        if (c === '"' || c === "'") {
          const q = src.indexOf(c, i + 1);
          i = q === -1 ? src.length : q + 1;
          continue;
        }
        if (c === "{") {
          const end = skipJs(src, i + 1, "}");
          exprs(i, end);
          i = end;
          continue;
        }
        if (c === "/" && src[i + 1] === ">") selfClosing = true;
        i++;
      }
      i++; // past >
      if (closing) depth--;
      else if (!selfClosing) depth++;
      if (depth === 0) return i;
      continue;
    }
    if (src[i] === "{") {
      const end = skipJs(src, i + 1, "}", onJsx);
      exprs(i, end);
      i = end;
      continue;
    }
    i++;
  }
  return i;
}

/**
 * Mask the expressions, leaving visible the JSX elements nested in them, and
 * mask the expressions inside those elements in turn, to any depth.
 */
function maskKeepingJsx(m: Masker, exprs: Array<[number, number]>, nested: Array<[number, number]>) {
  const expressions = [...exprs];
  const keep = [...nested];
  const queue = [...nested];
  const seen = new Set<number>();
  while (queue.length) {
    const [s] = queue.shift()!;
    if (seen.has(s)) continue;
    seen.add(s);
    skipJsxElement(
      m.src,
      s,
      (a, b) => {
        keep.push([a, b]);
        queue.push([a, b]);
      },
      (a, b) => expressions.push([a, b]),
    );
  }
  keep.sort((a, b) => a[0] - b[0]);
  for (const [s, e] of expressions) {
    let from = s;
    for (const [ks, ke] of keep) {
      if (ks >= s && ke <= e && ks >= from) {
        m.add(from, ks);
        from = ke;
      }
    }
    m.add(from, e);
  }
}

/**
 * JSX/TSX: mask all JavaScript, keep JSX markup visible, and mask the
 * {expressions} inside it, except JSX nested in child expressions
 * ({items.map(i => <li s="…">)}), which stays visible.
 */
function maskJsx(m: Masker) {
  const src = m.src;
  const visible: Array<[number, number]> = [];
  const expressions: Array<[number, number]> = [];
  const nested: Array<[number, number]> = [];

  const element = (start: number): number =>
    skipJsxElement(
      src,
      start,
      (s, e) => nested.push([s, e]),
      (s, e) => expressions.push([s, e]),
    );

  // Top level: JS, with JSX elements.
  skipJs(src, 0, undefined, (s, e) => visible.push([s, e]));
  // Walk the visible elements (and those nested in expressions) for their expressions.
  const queue = [...visible];
  const seen = new Set<number>();
  while (queue.length) {
    const [s] = queue.shift()!;
    if (seen.has(s)) continue;
    seen.add(s);
    const before = nested.length;
    element(s);
    queue.push(...nested.slice(before));
  }

  // Mask: everything outside visible JSX; expressions inside it, minus nested JSX.
  const keep = [...visible, ...nested].sort((a, b) => a[0] - b[0]);
  let at = 0;
  for (const [s, e] of visible.sort((a, b) => a[0] - b[0])) {
    m.add(at, s);
    at = Math.max(at, e);
  }
  m.add(at, src.length);
  for (const [s, e] of expressions) {
    // Mask the expression, leaving holes for JSX nested inside it.
    let from = s;
    for (const [ks, ke] of keep) {
      if (ks >= s && ke <= e && ks >= from) {
        m.add(from, ks);
        from = ke;
      }
    }
    m.add(from, e);
  }
}

/** Blade: {{-- --}}, {!! !!}, {{ }}, @php…@endphp, @directive(…). */
function maskBlade(m: Masker) {
  m.pairs("{{--", "--}}");
  m.pairs("{!!", "!!}");
  m.pairs("{{", "}}");
  m.pairs("@php", "@endphp");
  const re = /(?<![\w@])@[a-zA-Z]+/g;
  for (let x = re.exec(m.src); x; x = re.exec(m.src)) {
    if (m.inside(x.index)) continue;
    let end = x.index + x[0].length;
    let j = end;
    while (m.src[j] === " ") j++;
    if (m.src[j] === "(") end = skipJs(m.src, j + 1, ")");
    m.add(x.index, end);
    re.lastIndex = end;
  }
}

/**
 * Edge (AdonisJS): {{-- --}}, {{{ }}}, {{ }}, @{{ }} (printed as is), and tags
 * (@if(…), @end, @!component(…), @layouts.app(), @let(…)…). The expressions
 * are JavaScript, so their ends are found with the JS scanner: `}}` inside an
 * object literal or a string doesn't close them early.
 *
 * Unlike Blade, an Edge tag must start its line: `@word` anywhere else is
 * markup, which keeps Alpine's `@click="…"` an attribute Kerf can check.
 * A tag's arguments may run over several lines.
 */
function maskEdge(m: Masker) {
  m.pairs("{{--", "--}}");
  const src = m.src;
  for (let i = src.indexOf("{{"); i !== -1; i = src.indexOf("{{", i + 1)) {
    if (m.inside(i)) continue;
    const start = i > 0 && src[i - 1] === "@" ? i - 1 : i;
    const triple = src[i + 2] === "{";
    const close = triple ? "}}}" : "}}";
    // Scan the expression as JS, then expect the closing braces.
    // skipJs stops just past a "}" at depth 0: step back onto it.
    let j = skipJs(src, i + (triple ? 3 : 2), "}") - 1;
    while (j < src.length && !src.startsWith(close, j)) j = skipJs(src, j + 1, "}") - 1;
    const end = j >= src.length ? src.length : j + close.length;
    m.add(start, end);
    i = end - 1;
  }
  const tag = /^[ \t]*(@!?[a-zA-Z][\w.]*)/gm;
  for (let x = tag.exec(src); x; x = tag.exec(src)) {
    const at = x.index + x[0].length - x[1]!.length;
    if (m.inside(at)) continue;
    let end = at + x[1]!.length;
    let j = end;
    while (src[j] === " ") j++;
    if (src[j] === "(") end = skipJs(src, j + 1, ")");
    m.add(at, end);
    tag.lastIndex = Math.max(end, tag.lastIndex);
  }
}

/** Vue: {{ }} and bound attributes (:x, v-*, @x, #slot) hold JS. */
function maskVue(m: Masker) {
  m.pairs("{{", "}}");
  const re = /\s(?::|@|#|v-)[\w.:\-[\]]*\s*=\s*("[^"]*"|'[^']*')/g;
  for (let x = re.exec(m.src); x; x = re.exec(m.src)) {
    const value = x[1]!;
    const start = x.index + x[0].length - value.length + 1;
    m.add(start, start + value.length - 2);
  }
}

export function maskTemplate(source: string, format: Format): Masked {
  const m = new Masker(source);
  switch (format) {
    case "html":
      break;
    case "php":
      m.pairs("<?", "?>");
      break;
    case "blade":
      m.pairs("<?", "?>");
      maskBlade(m);
      break;
    case "edge":
      maskEdge(m);
      break;
    case "twig":
      m.pairs("{#", "#}");
      m.pairs("{%", "%}");
      m.pairs("{{", "}}");
      break;
    case "erb":
      m.pairs("<%", "%>");
      break;
    case "handlebars":
      m.pairs("{{!--", "--}}");
      m.pairs("{{{", "}}}");
      m.pairs("{{", "}}");
      break;
    case "vue":
      maskVue(m);
      break;
    case "svelte":
      m.braces();
      break;
    case "astro": {
      // Frontmatter: --- at the very start to the next ---.
      const fm = /^\s*---\r?\n/.exec(source);
      if (fm) {
        const close = source.indexOf("\n---", fm[0].length - 1);
        const end = close === -1 ? source.length : close + 4;
        m.add(0, end);
        m.braces(end, true);
      } else {
        m.braces(0, true);
      }
      break;
    }
    case "jsx":
      maskJsx(m);
      return m.result();
  }
  m.scripts();
  return m.result();
}
