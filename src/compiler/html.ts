import { parse, parseFragment, type DefaultTreeAdapterMap, type ParserError } from "parse5";
import { checkPair, checkTapTarget } from "../check/index.js";
import { closest, has } from "../util.js";
import { ARIA_ATTRS, AUTOCOMPLETE_TOKENS, ROLES, UNNAMED_ELEMENTS, WIDGET_ROLES, badAutocomplete, badLang } from "./aria.js";
import type { Diagnostic, Rule } from "../diagnostics.js";

/**
 * Checks new in this release report warnings, which become errors in the
 * next: an update never fails a build that passed the day before.
 */
// 0.13: the checks new in 0.12 are errors now, and none is waiting. A check
// added later goes through soon() again, with STRICT_FROM the release after.
const STRICT_FROM: string | null = null;
/** A new check's error, as a warning until STRICT_FROM. */
const soon = (d: Diagnostic): Diagnostic => (STRICT_FROM && d.severity === "error" ? { ...d, severity: "warning", becomesError: STRICT_FROM } : d);
import { cssVars, useAtom, useListLayout, type Usage } from "./css.js";
import { checkStylesheet } from "./stylesheet.js";
import { BRACE_ATTRS, maskTemplate, type Format } from "./formats.js";
import { atomClass, itemClasses, parseClasses, parseS, type Item } from "./items.js";
import { DISPLAY_PROPS, MAX_WORDS, WEIGHTS, componentProps, isFlag, isLargeText, lineHeightFor, type Atom, type Problem, type System } from "./system.js";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/** What an element inherits from its ancestors. The page starts as text on surface. */
interface Context {
  fg: string;
  bg: string;
  px: number;
  weight: number;
  /**
   * The background on hover, when this element or an ancestor changes it
   * (hover:bg-…) and nothing in between has a background of its own.
   */
  hoverBg?: string;
  /** Inside a paragraph: a link here is part of a sentence. */
  inText?: boolean;
  /** Breakpoints this element or an ancestor is hidden from (md:hide). */
  hiddenAt?: string[];
  /** An ancestor is relative, absolute or sticky: absolute children are placed against it. */
  positioned?: boolean;
  /** Set by element() for visit(): this element has a background of its own. */
  ownBg?: boolean;
  /** Set by element() for visit(): this element has an interactive component. */
  interactive?: boolean;
  /** The nearest element with a layout word, and the vertical gap it puts between its children. */
  layout?: { el: Element; gapY: number; kind: "stack" | "row" | "grid" };
  /** Inside a menu: its links are made tall enough by the menu's own CSS. */
  inMenu?: boolean;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

const isElement = (n: Node): n is Element => "tagName" in n;

/** A drifting strip with no drift-pause in its file; compile() drops it when another file of the build has one (a layout, say). */
export const DRIFT_UNPAUSED = "this strip drifts with no way to stop it but pointing at it: moving text distracts, and some people can't read beside it";

/** Input types that are buttons or hidden: named by their value, or not shown. */
const NOT_FIELDS = new Set(["hidden", "submit", "button", "reset", "image"]);

/** Elements a user types into or picks from. */
function isField(el: Element): boolean {
  if (el.tagName === "select" || el.tagName === "textarea") return true;
  if (el.tagName !== "input") return false;
  const type = el.attrs.find((a) => a.name === "type")?.value.toLowerCase();
  return !type || !NOT_FIELDS.has(type);
}

/** <input type="email">, or <select>, as a field is named in messages. */
function describeField(el: Element): string {
  const type = el.attrs.find((a) => a.name === "type")?.value;
  return el.tagName === "input" && type ? `<input type="${type}">` : `<${el.tagName}>`;
}

/**
 * Field names that ask for the person's own details, and the autocomplete
 * token for each (https://html.spec.whatwg.org/#autofill-field). Matched
 * against name and id, as written: "email", "first_name", "postcode".
 */
const AUTOCOMPLETE: Array<[RegExp, string]> = [
  [/^(full[-_ ]?)?name$|^your[-_ ]?name$/, "name"],
  [/^(first|given|fore)[-_ ]?name$|^fname$/, "given-name"],
  [/^(last|family|sur)[-_ ]?name$|^lname$|^surname$/, "family-name"],
  [/^e?-?mail([-_ ]?address)?$/, "email"],
  [/^(tel|phone|telephone|mobile)([-_ ]?(number|no))?$/, "tel"],
  [/^(street[-_ ]?)?address([-_ ]?(line)?[-_ ]?1)?$/, "address-line1"],
  [/^address[-_ ]?(line)?[-_ ]?2$/, "address-line2"],
  [/^(city|town)$/, "address-level2"],
  [/^(post(al)?[-_ ]?code|postcode|zip([-_ ]?code)?)$/, "postal-code"],
  [/^country$/, "country-name"],
  [/^(company|organi[sz]ation)([-_ ]?name)?$/, "organization"],
  [/^(user[-_ ]?name|login)$/, "username"],
];

/** The autocomplete token a field asks for, from its type or its name and id. */
function autocompleteFor(el: Element): string | undefined {
  if (el.tagName !== "input") return undefined;
  const get = (n: string) => el.attrs.find((a) => a.name === n)?.value.trim().toLowerCase() ?? "";
  const type = get("type") || "text";
  if (type === "email") return "email";
  if (type === "tel") return "tel";
  if (type === "password") return /new|confirm|repeat|register|signup/.test(`${get("name")} ${get("id")}`) ? "new-password" : "current-password";
  if (type !== "text") return undefined;
  for (const key of [get("name"), get("id")]) {
    const hit = key && AUTOCOMPLETE.find(([re]) => re.test(key));
    if (hit) return hit[1];
  }
  return undefined;
}

/** Link text that says nothing on its own, in a screen reader's list of links. */
const VAGUE_LINKS = new Set([
  "click here", "here", "click", "read more", "more", "learn more", "continue reading", "details",
  "more details", "this link", "see more", "view more", "find out more", "more info",
]);

/** Elements that take clicks and focus of their own. */
function interactive(el: Element): boolean {
  const has = (n: string) => el.attrs.some((a) => a.name === n);
  if (el.tagName === "a") return has("href");
  if (["button", "select", "textarea", "iframe", "summary"].includes(el.tagName)) return true;
  if (el.tagName === "input") return el.attrs.find((a) => a.name === "type")?.value.toLowerCase() !== "hidden";
  return (el.tagName === "audio" || el.tagName === "video") && has("controls");
}

/** Void elements never have children, written with "/>" or not. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** k- class names inside template code: k-hide, k-md-pad-16, k-button--primary. */
const CODE_CLASS = /(?<![\w-])k-[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9-]+)?/g;
/** The start of a k- name that ends in a dash: "k-text-", "k-button--". */
const BUILT_CLASS = /(?<![\w-])k-(?:[a-z0-9]+-)+-?(?![\w-])/g;
/** What follows it in code when the rest is added on: a closing quote and + or . (PHP), or ${ in a template string. */
const BUILT_AFTER = /^(["'`]\s*[+.]|\$\{)/;

/**
 * Use one k- class name found outside s= (in code, a block's settings, or
 * config.keep): its CSS goes in the stylesheet. Returns what's wrong with it.
 */
export function useClassName(name: string, sys: System, usage: Usage): Problem[] {
  const r = parseClasses(name, sys, { partial: true });
  for (const item of r.items) {
    if (item.kind === "atom") {
      useAtom(usage, item.atom, item.bp, item.state);
      useListLayout(usage, item.atom, item.bp, item.state);
    } else {
      const set = usage.components.get(item.name) ?? new Set();
      item.variants.forEach((v) => set.add(v));
      usage.components.set(item.name, set);
    }
  }
  return r.problems;
}

export interface CompileOptions {
  /**
   * Add data-kerf-src="file:line" to each element of a page, so Kerf Studio
   * can take a problem found in the browser back to the line that wrote it.
   * Only while Studio runs; normal builds never have it.
   */
  sourceAttrs?: boolean;
}

export interface HtmlResult {
  html: string;
  diagnostics: Diagnostic[];
  /** kerf-ignore attributes, with how many problems each left out. */
  ignored: Ignored[];
}

/** A kerf-ignore in the markup: the checks it names, why, and how many problems it left out. */
export interface Ignored {
  file?: string;
  line?: number;
  rules: Rule[];
  reason: string;
  count: number;
}

const IGNORE_ATTR = "kerf-ignore";
const IGNORE_EXAMPLE = `kerf-ignore="contrast: the client's brand red, approved in March"`;
/** Checks a kerf-ignore can name: the ones about the page. A typo in s= or the config isn't a check to turn off. */
export const IGNORABLE: readonly Rule[] = [
  "contrast", "aria", "lists", "timing", "tap-target", "forms", "names", "headings", "lang", "media", "links",
  "menus", "dialogs", "css", "ids", "zoom", "focus", "landmarks", "keyboard", "tables", "tabs", "html", "classes",
];

/** "contrast, tap-target: why" → the checks and the reason, or what's wrong with it. */
export function parseIgnore(value: string): { rules: Rule[]; reason: string } | { problem: string } {
  const colon = value.indexOf(":");
  const names = (colon < 0 ? value : value.slice(0, colon)).split(/[\s,]+/).filter(Boolean);
  const reason = colon < 0 ? "" : value.slice(colon + 1).trim();
  if (!names.length) return { problem: "names no check: say which, then why" };
  for (const n of names) {
    if (!(IGNORABLE as readonly string[]).includes(n)) {
      const near = closest(n, IGNORABLE);
      return { problem: `names "${n}", which isn't a check it can turn off${near ? ` (did you mean ${near}?)` : ""}`, };
    }
  }
  if (!reason) return { problem: "gives no reason: after the check, a colon and why it's safe to leave" };
  return { rules: names as Rule[], reason };
}

/** Where an offset in the compiled text came from (layouts and includes are several files). */
export type Locate = (offset: number) => { file: string; line: number };

/**
 * Template code outside the tags before <body> (an Edge or Blade comment or
 * @let above the doctype, Blade's @vite or wp_head() in <head>) is masked as
 * text, and text there makes a browser, and parse5, start the body at once:
 * the real <body> tag that follows is then dropped, and its s= with it. Code
 * there can only add to the head, or print nothing, so it is parsed as
 * whitespace instead, keeping every offset and line.
 */
function blankCodeBeforeBody(text: string, code: Array<[number, number]>): string {
  const body = /<body[\s>]/i.exec(text);
  if (!body) return text;
  let out = text;
  for (const [s, e] of code) {
    if (e > body.index) break;
    // Inside a tag (an attribute's value, or attributes code adds) it isn't text.
    if (text.lastIndexOf("<", s - 1) > text.lastIndexOf(">", s - 1)) continue;
    out = out.slice(0, s) + out.slice(s, e).replace(/[^\n]/g, " ") + out.slice(e);
  }
  return out;
}

/** A location parse5 reports: the start offset is all that's needed. */
type Loc = { startOffset: number } | null | undefined;

/**
 * Rewrite `s=` to `class=` (merged with any existing class), record what
 * was used, and check contrast where an element changes fg or bg.
 * The rest of the source is left byte-for-byte as written.
 *
 * Templates (PHP, Blade, Twig, JSX…) are read the same way: their code is
 * masked first (see formats.ts), and `k-` class names found inside it are
 * checked and included in the CSS, since code may add them at runtime.
 */
export function compileHtml(
  source: string,
  file: string,
  sys: System,
  usage: Usage,
  format: Format = "html",
  locate?: Locate,
  options: CompileOptions = {},
): HtmlResult {
  const masked = maskTemplate(source, format);
  const text = masked.text;
  // Parse as a full document whenever the file has document-level tags:
  // fragment parsing drops <html>/<head>/<body>, and their s= would be lost.
  const isDocument = /<!doctype|<(html|head|body)[\s>]/i.test(text);
  // What the browser has to repair (stray end tags, <div/>, a missing
  // doctype): only in plain HTML, where template code can't be the cause.
  const parseErrors: ParserError[] = [];
  const opts = { sourceCodeLocationInfo: true, ...(format === "html" ? { onParseError: (e: ParserError) => void parseErrors.push(e) } : {}) } as const;
  const root = isDocument ? parse(blankCodeBeforeBody(text, masked.code), opts) : parseFragment(text, opts);
  const isCode = (start: number, end: number) => masked.code.some(([s, e]) => s < end && e > start);
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") lineStarts.push(i + 1);
  /** File and line of an offset (or of a parse5 location). */
  const where = (at: Loc | number): { file: string; line?: number; offset?: number } => {
    const offset = typeof at === "number" ? at : at?.startOffset;
    if (offset === undefined) return { file };
    if (locate) return { ...locate(offset), offset };
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { file, line: lo + 1, offset };
  };
  // JSX writes className (class works in Preact and Solid, so either is read).
  const classNames = format === "jsx" ? ["classname", "class"] : ["class"];
  const newClassAttr = format === "jsx" ? "className" : "class";

  const diagnostics: Diagnostic[] = [];
  const edits: Edit[] = [];
  const base = sys.baseStep;
  const start: Context = { fg: "text", bg: "surface", px: base.minPx, weight: WEIGHTS.normal };

  const report = (problems: Problem[], at: Loc | number, rule: Diagnostic["rule"] = "syntax") => {
    for (const p of problems) {
      diagnostics.push({ rule, severity: "error", ...where(at), message: p.message, suggestion: p.suggestion });
    }
  };

  // Form fields and labels, checked once the whole file has been read
  // (a <label for> can come after its field).
  const fields: Array<{ el: Element; at: Loc; inLabel: boolean; unknown: boolean }> = [];
  const labelFor = new Set<string>();
  let labelForDynamic = false;

  const visit = (node: Node, ctx: Context, inLabel = false) => {
    let next = ctx;
    let childInLabel = inLabel;
    if (isElement(node)) {
      next = element(node, ctx);
      const { ownBg, interactive } = next;
      next = { ...next, ownBg: undefined, interactive: undefined };
      const at = node.sourceCodeLocation?.startTag ?? node.sourceCodeLocation;
      // Code blocks and inline code have a background of their own (base
      // styles) but take their text colour from around them: on-accent text
      // from a bg-accent section would sit on the raised surface.
      const parentTag = node.parentNode && isElement(node.parentNode) ? node.parentNode.tagName : "";
      const codeBox = node.tagName === "pre" || (node.tagName === "code" && parentTag !== "pre");
      if (codeBox && !ownBg && has(sys.theme.roles, "surface-raised")) {
        const d = checkPair(next.fg, "surface-raised", sys.theme, { level: sys.level, large: isLargeText(next.px, next.weight) });
        if (d) {
          diagnostics.push({
            ...d,
            ...where(at),
            message: `<${node.tagName}> has the raised surface behind it but takes its text colour from around it: ${d.message}`,
            suggestion: `s="bg-surface-raised text" on the <${node.tagName}>, or ${d.suggestion ?? "a text colour that reads on it"}`,
          });
        }
        next = { ...next, bg: "surface-raised", hoverBg: undefined };
      }
      // A button needs a component: on its own it is the browser's grey box,
      // not themed, and shorter than a finger. The buttons of a tab list are
      // styled by tabs.
      const type = attr(node, "type")?.value.toLowerCase() ?? "";
      const isButton = node.tagName === "button" || (node.tagName === "input" && ["submit", "button", "reset"].includes(type));
      const inTabList = (() => {
        const list = node.parentNode;
        const tabs = list && isElement(list) ? list.parentNode : undefined;
        if (!tabs || !isElement(tabs) || !isElement(list as Node)) return false;
        const first = tabs.childNodes.find(isElement);
        const words = `${attr(tabs, "s")?.value ?? ""} ${attr(tabs, "class")?.value ?? ""}`;
        return first === list && /(^|\s)(k-)?tabs(\s|$)/.test(words);
      })();
      // A class filled in by code may be the one that makes it a component.
      const codeClass = node.attrs.some((a) => ["class", "classname", ":class", "v-bind:class"].includes(a.name) && isCodeAttr(node, a));
      if (isButton && !interactive && !inTabList && !codeClass && !opaque(node)) {
        diagnostics.push({
          rule: "tap-target",
          severity: "error",
          ...where(at),
          message: `<${node.tagName}${node.tagName === "input" ? ` type="${type}"` : ""}> has no component: it isn't themed or tall enough to tap (${sys.tapTarget}px)`,
          suggestion: `s="button"`,
        });
      }
      // A checkbox or radio is 20px: its label is what makes it tall enough
      // to tap, and only a label it sits inside counts (label[for] beside it
      // leaves the box itself small).
      if (node.tagName === "input" && (type === "checkbox" || type === "radio") && !opaque(node)) {
        let up: Node | undefined = node.parentNode as Node | undefined;
        while (up && isElement(up) && up.tagName !== "label") up = up.parentNode as Node | undefined;
        if (!up || !isElement(up)) {
          diagnostics.push({
            rule: "tap-target",
            severity: "error",
            ...where(at),
            message: `<input type="${type}"> isn't inside its <label>: the box alone is too small to tap (${sys.tapTarget}px)`,
            suggestion: `<label><input type="${type}"> …text…</label>`,
          });
        }
      }
      const target = attr(node, "popovertarget")?.value;
      if (target) {
        openers.push({
          target,
          action: attr(node, "popovertargetaction")?.value ?? "toggle",
          hiddenAt: next.hiddenAt ?? [],
          at: node.sourceCodeLocation?.startTag ?? node.sourceCodeLocation,
        });
      }
      if (node.tagName === "p" && !next.inText) next = { ...next, inText: true };
      const tag = node.sourceCodeLocation?.startTag;
      const tagSource = tag ? source.slice(tag.startOffset, tag.endOffset) : "";
      // <Card /> in JSX, Vue, Svelte: HTML parsing would make the following
      // siblings its children, so they keep the parent's context instead.
      const selfClosed = tagSource.endsWith("/>") && !VOID.has(node.tagName);
      if (selfClosed) next = ctx;
      // <Input /> is a component, not the HTML element (the parser lowercases names).
      const component = /^<[A-Z]/.test(tagSource);
      const dynamic = !!tag && isCode(tag.startOffset, tag.endOffset);
      // Code standing where an attribute name would be ({...props}, <?= $attrs ?>)
      // parses as an attribute named with filler, and may add any attribute.
      const spread = node.attrs.some((a) => a.name.startsWith("_"));
      // WordPress's body_class() and post_class() write a whole class
      // attribute. Kerf's classes would go in a second one, which browsers
      // ignore: the s= words would silently do nothing.
      const wpClass = spread && attr(node, "s") ? /\b(body_class|post_class|comment_class)\s*\(/.exec(tagSource)?.[1] : undefined;
      if (wpClass) {
        const get = `get_${wpClass}`;
        diagnostics.push({
          rule: "syntax",
          severity: "error",
          ...where(at),
          message: `${wpClass}() writes its own class attribute, so the browser ignores the classes s= adds`,
          suggestion: `class="<?= esc_attr(implode(' ', ${get}())) ?>" instead of <?php ${wpClass}(); ?>`,
        });
      }
      if (!component && node.tagName === "label") {
        if (!selfClosed) childInLabel = true;
        const f = attr(node, "for") ?? attr(node, "htmlfor");
        if (f !== undefined) {
          if (dynamic && isCodeAttr(node, f)) labelForDynamic = true;
          else labelFor.add(f.value);
        }
      }
      if (!component && ["pre", "code", "kbd", "samp"].includes(node.tagName)) usage.code = true;
      if (!component && node.tagName === "table") usage.tables = true;
      if (!component && node.tagName === "summary") usage.disclosures = true;
      if (!component && node.tagName === "dialog") {
        usage.dialogs = true;
        // A dialog is its own panel on the surface, wherever it sits in the page.
        // Its own s= colours, if any, changed next from ctx.
        if (next.bg === ctx.bg && has(sys.theme.roles, "surface")) next = { ...next, bg: "surface", fg: next.fg === ctx.fg ? "text" : next.fg };
      }
      if (!component && isField(node)) {
        usage.fields = true;
        // type="<?= $type ?>" may be hidden or submit: not a field to label.
        const typeAttr = attr(node, "type");
        fields.push({ el: node, at: tag, inLabel, unknown: spread || (!!typeAttr && isCodeAttr(node, typeAttr)) });
      }
    }
    const children =
      node.nodeName === "template" && "content" in node
        ? (node as DefaultTreeAdapterMap["template"]).content.childNodes
        : "childNodes" in node
          ? node.childNodes
          : [];
    for (const child of children) visit(child, next, childInLabel);
  };

  /** An attribute by name, also as a Vue binding (:for, v-bind:for). */
  const attr = (el: Element, name: string) =>
    el.attrs.find((a) => a.name === name || a.name === `:${name}` || a.name === `v-bind:${name}`);
  /** Is this attribute's value template code (or a Vue binding)? */
  const isCodeAttr = (el: Element, a: { name: string }) => {
    if (a.name.startsWith(":") || a.name.startsWith("v-bind:")) return true;
    const l = el.sourceCodeLocation?.attrs?.[a.name];
    return !!l && isCode(l.startOffset, l.endOffset);
  };

  /** Every field needs a name a screen reader can announce. */
  const checkFields = () => {
    // Radio buttons answer one question: a <fieldset>'s <legend> is how a
    // screen reader hears it (WCAG 1.3.1).
    const radios = new Map<string, typeof fields>();
    for (const f of fields) {
      const name = attr(f.el, "name");
      if (f.el.tagName !== "input" || attr(f.el, "type")?.value.toLowerCase() !== "radio" || !name || isCodeAttr(f.el, name) || f.unknown) continue;
      radios.set(name.value, [...(radios.get(name.value) ?? []), f]);
    }
    for (const [name, group] of radios) {
      if (group.length < 2) continue;
      const grouped = group.some(({ el }) => {
        for (let p = el.parentNode as Node | null; p && isElement(p); p = p.parentNode as Node | null) {
          if (p.tagName === "fieldset" || ["radiogroup", "group"].includes(attr(p, "role")?.value ?? "") || opaque(p)) return true;
        }
        return false;
      });
      if (!grouped) {
        diagnostics.push({
          rule: "forms",
          severity: "warning",
          ...where(group[0]!.at),
          message: `radio buttons name="${name}" aren't in a <fieldset>: a screen reader reads each choice without the question it answers`,
          suggestion: `<fieldset><legend>The question</legend> … </fieldset> around them`,
        });
      }
    }
    for (const { el, at, inLabel, unknown } of fields) {
      // Fields for the person's own details say which detail they are, so
      // browsers, phones and password managers can fill them in (WCAG 1.3.5).
      const ac = attr(el, "autocomplete");
      const token = !unknown && !ac && autocompleteFor(el);
      if (ac && !isCodeAttr(el, ac)) {
        const bad = badAutocomplete(ac.value);
        const off = ac.value.trim().toLowerCase() === "off" && !unknown && autocompleteFor(el);
        if (bad) {
          const near = closest(bad.token, AUTOCOMPLETE_TOKENS);
          diagnostics.push(soon({
            rule: "forms",
            severity: "error",
            ...where(at),
            message: near === bad.token
              ? `autocomplete="${ac.value}" has its words in an order browsers don't read, so they can't fill the field in`
              : `autocomplete="${ac.value}": "${bad.token}" isn't a value browsers know, so they can't fill the field in`,
            suggestion: near && near !== bad.token
              ? `autocomplete="${ac.value.replace(bad.token, near)}"`
              : `autocomplete="[section-…] [shipping|billing] [home|work|mobile] field", e.g. "shipping postal-code"; one field name, last`,
          }));
        } else if (off) {
          // Password managers fill and make up passwords (WCAG 3.3.8).
          diagnostics.push({
            rule: "forms",
            severity: "warning",
            ...where(at),
            message: `autocomplete="off" on ${describeField(el)} stops browsers and password managers filling it in`,
            suggestion: `autocomplete="${off}"`,
          });
        }
      }
      // Blocking paste stops people pasting a password or a code they were sent (WCAG 3.3.8).
      const paste = el.attrs.find((a) => /^(onpaste|@paste|v-on:paste|on:paste|x-on:paste|\(paste\))(\.|$)/.test(a.name));
      if (paste) {
        const l = el.sourceCodeLocation?.attrs?.[paste.name];
        const written = l ? source.slice(l.startOffset, l.endOffset) : paste.value;
        if (/return\s+false|preventDefault|\.prevent\b/.test(written)) {
          diagnostics.push(soon({
            rule: "forms",
            severity: "error",
            ...where(at),
            message: `${describeField(el)} blocks pasting: people can't paste a password from their password manager, or a code they were sent`,
            suggestion: `no ${paste.name}`,
          }));
        }
      }
      if (token) {
        diagnostics.push({
          rule: "forms",
          severity: "warning",
          ...where(at),
          message: `${describeField(el)} has no autocomplete: browsers can't fill it in`,
          suggestion: `autocomplete="${token}"`,
        });
      }
      const named =
        inLabel ||
        ["aria-label", "aria-labelledby", "title"].some((n) => {
          const a = attr(el, n);
          return a && (a.value.trim() || isCodeAttr(el, a));
        });
      const id = attr(el, "id");
      const linked = id && (isCodeAttr(el, id) || labelForDynamic || labelFor.has(id.value));
      // A tag with template code in it (a spread, an echoed attribute) may add a name.
      if (named || linked || unknown) {
        const invalid = attr(el, "aria-invalid");
        if (invalid?.value === "true" && !attr(el, "aria-describedby")) {
          diagnostics.push({
            rule: "forms",
            severity: "warning",
            ...where(at),
            message: `<${el.tagName}> is aria-invalid but doesn't say why`,
            suggestion: `aria-describedby="<id of the error message>"`,
          });
        }
        continue;
      }
      const what = describeField(el);
      const placeholder = attr(el, "placeholder") ? " (a placeholder isn't a label: it disappears as you type)" : "";
      diagnostics.push({
        rule: "forms",
        severity: "error",
        ...where(at),
        message: `${what} has no label${placeholder}`,
        suggestion: id?.value ? `<label for="${id.value}">…</label>` : `<label> around it, or an id and <label for>`,
      });
    }
  };

  /** Menus (popover panels) and the buttons that open them, checked after the walk. */
  const menus: Array<{ id?: string; inlineAt?: string; at: Loc }> = [];
  /** The first drifting strip in the file, and whether a drift-pause checkbox is there to stop it. */
  let driftAt: Loc | undefined;
  let driftPause = false;
  const openers: Array<{ target: string; action: string; hiddenAt: string[]; at: Loc }> = [];
  const isDisplay = (p: string) => (DISPLAY_PROPS as readonly string[]).includes(p);

  /**
   * A menu: popover, no layout of its own until a breakpoint (a display
   * would show it while closed), and the background it sits on, so its text
   * reads the same open as inline. Returns an item to add, if any.
   */
  const checkMenu = (el: Element, items: Item[], ctx: Context, at: Loc, ownBg: boolean): Item | undefined => {
    const atomItems = items.flatMap((i) => (i.kind === "atom" ? [i] : []));
    if (!atomItems.some((i) => i.atom.prop === "menu" && !i.bp && !i.state)) return undefined;
    if (!attr(el, "popover")) {
      report([{ message: "menu needs popover, so a button can open it and Escape or a tap outside closes it", suggestion: `<${el.tagName} id="menu" popover s="menu …">` }], at, "menus");
    }
    const base = atomItems.find((i) => !i.bp && !i.state && isDisplay(i.atom.prop));
    if (base) {
      const word = isFlag(base.atom.prop) ? base.atom.prop : `${base.atom.prop} ${base.atom.value}`;
      report([{ message: `${word} on a menu would show it while it's closed: open, it's a column already`, suggestion: `md:${word}, for a layout from md up` }], at, "menus");
    }
    const order = sys.breakpoints.map((b) => b.name);
    const layouts = atomItems.filter((i) => i.bp && isDisplay(i.atom.prop)).sort((x, y) => order.indexOf(x.bp!) - order.indexOf(y.bp!));
    const inlineAt = layouts[0]?.bp;
    if (inlineAt) {
      const set = usage.menuInline.get(inlineAt) ?? new Set<string>();
      for (const l of layouts.filter((x) => x.bp === inlineAt)) set.add(atomClass(l.atom, l.bp));
      usage.menuInline.set(inlineAt, set);
    }
    menus.push({ id: attr(el, "id")?.value, inlineAt, at });
    if (ownBg) return undefined;
    return { kind: "atom", atom: { prop: "bg", value: ctx.bg } };
  };

  /**
   * cover and contain: object-fit, so only images and videos have something
   * to fit, and only into a shape set apart from their own (ratio, or a
   * screen's height). Otherwise they change nothing, which is easy to miss.
   */
  const checkFit = (el: Element, items: Item[], at: Loc) => {
    const atoms = items.flatMap((i) => (i.kind === "atom" ? [i] : []));
    const fit = atoms.find((i) => i.atom.prop === "cover" || i.atom.prop === "contain");
    if (!fit) return;
    const word = fit.atom.prop;
    if (atoms.some((i) => i.atom.prop === (word === "cover" ? "contain" : "cover"))) {
      report([{ message: "cover and contain together — pick one" }], at);
      return;
    }
    const warn = (message: string, suggestion: string) =>
      diagnostics.push({ rule: "media", severity: "warning", ...where(at), message, suggestion });
    const tag = el.sourceCodeLocation?.startTag;
    const component = !!tag && /^<[A-Z]/.test(source.slice(tag.startOffset, tag.endOffset));
    if (component || el.tagName.includes("-")) return;
    if (!["img", "video", "object", "embed"].includes(el.tagName)) {
      warn(`${word} on <${el.tagName}> does nothing: it fits an image or video into its box`, `${word} on the <img> or <video> itself`);
    } else if (!atoms.some((i) => i.atom.prop === "ratio" || i.atom.prop === "screen")) {
      warn(`${word} without ratio does nothing: the ${el.tagName === "video" ? "video" : "image"} keeps its own shape`, `ratio 16:9 ${word}`);
    }
  };

  /**
   * wrap is for a code block of prose (overflow-wrap: anywhere). On a layout
   * it is inherited by everything inside, so a button's label or a table
   * column can break letter by letter on a phone; and a row already wraps
   * its items, which is usually what was meant.
   */
  const checkWrap = (items: Item[], at: Loc) => {
    const atoms = items.flatMap((i) => (i.kind === "atom" ? [i] : []));
    if (!atoms.some((i) => i.atom.prop === "wrap")) return;
    const layout = atoms.find((i) => ["row", "stack", "grid", "cols"].includes(i.atom.prop));
    if (!layout) return;
    const word = layout.atom.prop;
    diagnostics.push({
      rule: "zoom",
      severity: "warning",
      ...where(at),
      message: `wrap on a ${word} breaks every word inside it anywhere, so on a phone a button's label or a table column can break letter by letter${word === "row" ? ": a row already wraps its items" : ""}`,
      suggestion: `${word} without wrap; wrap is for a code block of prose`,
    });
  };

  /**
   * tabs: a row of buttons first, then a panel for each. kerf.js wires them
   * up in the browser, so what's checked here is the shape it needs.
   */
  let usesTabs = false;
  /** The row of buttons in each s="tabs": kerf.js makes it a tablist, which takes a name. */
  const tabRows = new Set<Element>();
  const checkTabs = (el: Element, at: Loc) => {
    usesTabs = true;
    const fail = (message: string, suggestion: string, severity: Diagnostic["severity"] = "error") =>
      diagnostics.push({ rule: "tabs", severity, ...where(at), message, suggestion });
    const kids = el.childNodes.filter(isElement);
    if (kids[0]) tabRows.add(kids[0]);
    // Template code or components may add tabs or panels: count only what's knowable.
    const code = (n: Node): boolean => {
      if (isElement(n)) return opaque(n) || n.childNodes.some(code);
      const loc = (n as { sourceCodeLocation?: { startOffset: number; endOffset: number } | null }).sourceCodeLocation;
      return !!loc && isCode(loc.startOffset, loc.endOffset);
    };
    if (el.childNodes.some(code)) return;
    const shape = `<div s="tabs"><div aria-label="…"><button>One</button><button>Two</button></div><section>…</section><section>…</section></div>`;
    const list = kids[0];
    const buttons = list ? list.childNodes.filter(isElement) : [];
    if (!list || !buttons.length || buttons.some((b) => b.tagName !== "button")) {
      fail("tabs needs a row of buttons first, then a panel for each", shape);
      return;
    }
    const panels = kids.length - 1;
    if (panels !== buttons.length) {
      fail(`tabs has ${buttons.length} button${buttons.length === 1 ? "" : "s"} and ${panels} panel${panels === 1 ? "" : "s"}: each button shows one panel`, panels < buttons.length ? "a panel for each button, after the row of buttons" : "a button for each panel");
    }
    if (!["aria-label", "aria-labelledby"].some((n) => hasValue(list, n))) {
      fail("the row of tabs has no name: a screen reader announces it as just a tab list", `aria-label="…" on the row of buttons, e.g. aria-label="Billing"`, "warning");
    }
  };

  /** Lists of small links already warned about: one warning each. */
  const smallLinkLists = new Set<Element>();
  const element = (el: Element, ctx: Context): Context => {
    let sAttr = el.attrs.find((a) => a.name === "s");
    const classAttr = el.attrs.find((a) => classNames.includes(a.name));
    const loc = el.sourceCodeLocation;

    // s= is read at build time, so it can't hold template code.
    const sBound = el.attrs.find((a) => a.name === ":s" || a.name === "v-bind:s");
    const sDynamic = sBound ?? (sAttr && loc?.attrs?.s && isCode(loc.attrs.s.startOffset, loc.attrs.s.endOffset) ? sAttr : undefined);
    if (sDynamic) {
      const at = loc?.attrs?.[sDynamic.name] ?? loc;
      diagnostics.push({
        rule: "syntax",
        severity: "error",
        ...where(at),
        message: `s= can't contain template code: Kerf reads it at build time`,
        suggestion: `fixed words in s=; k- classes in ${newClassAttr} for what changes at runtime`,
      });
      sAttr = undefined;
    }

    // Plain links take their colour from the text-link role (base CSS), not
    // from the parent. Surfaces are covered by the config check; anything
    // else is checked here.
    const isLink =
      el.tagName === "a" && el.attrs.some((a) => a.name === "href") && has(sys.theme.roles, "text-link");
    /** A child can't fix a parent's hover: the parent needs a hover background its text can be read on. */
    const parentHoverFix = has(sys.theme.roles, "surface-raised") ? "a lighter hover background on the parent, e.g. hover:bg-surface-raised" : "a lighter hover background on the parent";
    const checkLink = (c: Context, hoverBg?: string) => {
      const large = isLargeText(c.px, c.weight);
      if (!c.bg.startsWith("surface")) {
        const d = checkPair("text-link", c.bg, sys.theme, { level: sys.level, large });
        if (d) diagnostics.push({ ...d, ...where(loc) });
      }
      if (hoverBg) {
        const d = checkPair("text-link", hoverBg, sys.theme, { level: sys.level, large });
        if (d) diagnostics.push({ ...d, ...where(loc), message: `when its parent is hovered: ${d.message}`, suggestion: parentHoverFix });
      }
    };

    // A link on its own (in a list or a row of links, not in a sentence) is a
    // tap target too. WCAG 2.5.8 (AA) wants 24px, or room around a smaller one:
    // 24px from its centre to the next link's. Button-style links have their
    // own, stricter check; links in a menu or a <nav> are made 44px tall.
    const checkLinkSize = (c: Context, padY: number) => {
      if (!isLink || c.inText || c.inMenu || el.attrs.some((a) => a.name === "hidden" || (a.name === "aria-hidden" && a.value === "true"))) return;
      const parent = el.parentNode as Element | undefined;
      if (!parent || !isElement(parent)) return;
      // Links in a <nav> are made 44px tall by the base CSS.
      for (let up: Node | null = parent; up && isElement(up); up = (up as Element).parentNode as Node | null) {
        if (up.tagName === "nav") return;
      }
      if (parent.childNodes.some((n) => n.nodeName === "#text" && (n as { value?: string }).value?.trim())) return;
      // An image or icon decides the link's size: not measured here.
      if (el.childNodes.some(function sized(n: Node): boolean {
        return isElement(n) && (["img", "svg", "picture", "video", "canvas", "iframe"].includes(n.tagName) || opaque(n) || n.childNodes.some(sized));
      })) return;
      const container = parent.tagName === "li" ? (parent.parentNode as Element | undefined) : parent;
      if (!container || !isElement(container)) return;
      const items = container.childNodes.filter((n) => isElement(n) && n.tagName !== "template" && n.tagName !== "script");
      if (items.length < 2) return;
      const height = c.px * lineHeightFor(c.px) + 2 * padY;
      if (smallLinkLists.has(container)) return;
      const layout = c.layout?.el === container ? c.layout : undefined;
      const gap = layout?.gapY ?? 0;
      const min = 24;
      if (height >= min - 1e-6 || height + gap >= min - 1e-6) return;
      const pad = sys.space.find((v) => height + 2 * v >= min - 1e-6);
      const room = sys.space.find((v) => height + v >= min - 1e-6);
      const shown = Number(height.toFixed(1));
      diagnostics.push({
        rule: "tap-target",
        severity: "warning",
        ...where(loc),
        message: `links — tap targets ${shown}px tall, ${gap}px apart: too close to tap the right one (needs 24px tall, or 24px between their centres)`,
        suggestion: [
          pad !== undefined ? `pad-y ${pad} on the links` : undefined,
          room !== undefined ? `${layout && layout.kind !== "stack" ? `gap-y ${room}` : `stack ${room}`} on the ${container.tagName === "ul" || container.tagName === "ol" ? "list" : "container"}` : undefined,
          "a bigger text size",
        ].filter(Boolean).join(", or "),
      });
      smallLinkLists.add(container);
    };

    if (!sAttr && !classAttr?.value.includes("k-")) {
      // A dynamic s= is left in place (already reported).
      if (!isLink) return ctx;
      checkLink(ctx, ctx.hoverBg);
      checkLinkSize(ctx, 0);
      return { ...ctx, fg: "text-link" };
    }

    const sLoc = sAttr ? loc?.attrs?.s : undefined;
    const classLoc = classAttr ? loc?.attrs?.[classAttr.name] : undefined;
    const line: Loc = sLoc ?? classLoc ?? loc;

    const fromS = sAttr ? parseS(sAttr.value, sys) : { items: [], problems: [] };
    const fromClass = classAttr ? parseClasses(classAttr.value, sys) : { items: [], problems: [] };
    report(fromS.problems, sLoc ?? line);
    report(fromClass.problems, classLoc ?? line);

    const items: Item[] = [...fromClass.items, ...fromS.items];
    /** Base (all widths) utilities by prop; breakpoint ones are tracked separately. */
    const atoms = new Map<string, Atom>();
    const atBreakpoints: Array<{ atom: Atom; bp: string }> = [];
    /** hover: and current: utilities by prop. */
    const onHover = new Map<string, Atom>();
    const onCurrent = new Map<string, Atom>();
    const seen = new Map<string, Atom>();
    const components = items.filter((i) => i.kind === "component");
    for (const item of items) {
      if (item.kind !== "atom") continue;
      const key = `${item.bp ?? item.state ?? ""}:${item.atom.prop}`;
      const prev = seen.get(key);
      if (prev && atomClass(prev) !== atomClass(item.atom)) {
        const where = item.bp ? `${item.bp}:` : item.state ? `${item.state}:` : "";
        report([{ message: `${where}${item.atom.prop} set twice (${prev.value} and ${item.atom.value})` }], line);
      }
      seen.set(key, item.atom);
      if (item.state === "hover") onHover.set(item.atom.prop, item.atom);
      else if (item.state === "current") onCurrent.set(item.atom.prop, item.atom);
      else if (item.bp) atBreakpoints.push({ atom: item.atom, bp: item.bp });
      else atoms.set(item.atom.prop, item.atom);
    }
    // Fixed widths wider than a 320px screen: zoomed in to 400%, a desktop
    // window is that wide, and people scroll sideways for every line
    // (WCAG 1.4.10). From a breakpoint up the screen is wider, so only base
    // words count.
    {
      const cols = atoms.get("cols");
      const fixed = cols?.prop === "cols"
        ? cols.value.split(":").filter((t) => Number(t) > 12 && sys.widths.includes(Number(t))).reduce((sum, t) => sum + Number(t), 0)
        : 0;
      const size = atoms.get("size");
      const zoomed = "zoomed in to 400% (a 320px wide screen), people scroll sideways to read";
      if (fixed > 320 && cols?.prop === "cols") {
        const bp = sys.breakpoints.find((b) => b.px >= fixed + 16) ?? sys.breakpoints[sys.breakpoints.length - 1];
        diagnostics.push({ rule: "zoom", severity: "warning", ...where(line), message: `cols ${cols.value} has ${fixed}px of fixed columns at every width: ${zoomed}`, suggestion: bp ? `${bp.name}:cols ${cols.value}, one column below it` : `fr columns (cols 1:2) instead of fixed ones` });
      } else if (size?.prop === "size" && size.value > 320) {
        diagnostics.push({ rule: "zoom", severity: "warning", ...where(line), message: `size ${size.value} is wider than a 320px screen: ${zoomed}`, suggestion: `max ${size.value} ratio 1:1, which shrinks to fit` });
      }
    }
    // stack and row set the gap themselves, and their rule comes after gap's,
    // so a gap at the same breakpoint would be ignored.
    for (const [key, gap] of seen) {
      const [at, prop] = key.split(":") as [string, string];
      if (prop !== "gap") continue;
      const layout = seen.get(`${at}:stack`) ?? seen.get(`${at}:row`);
      if (!layout) continue;
      const p = at ? `${at}:` : "";
      report([{
        message: `${p}gap ${gap.value} with ${p}${layout.prop} ${layout.value} — ${layout.prop} already sets the gap`,
        suggestion: `${p}${layout.prop} ${gap.value}`,
      }], line);
    }
    // gap-x and gap-y set one of a layout's two gaps. A row's own gap is
    // between its items (gap-x), a stack's between its children (gap-y): that
    // one is changed with the layout's number. A stack has no columns.
    for (const [key, one] of seen) {
      const [at, prop] = key.split(":") as [string, string];
      if (prop !== "gap-x" && prop !== "gap-y") continue;
      const stack = seen.get(`${at}:stack`);
      const row = seen.get(`${at}:row`);
      const p = at ? `${at}:` : "";
      if (row && prop === "gap-x") {
        report([{ message: `${p}gap-x ${one.value} with ${p}row ${row.value} — row already sets the space between items`, suggestion: `${p}row ${one.value}` }], line);
      } else if (stack && prop === "gap-y") {
        report([{ message: `${p}gap-y ${one.value} with ${p}stack ${stack.value} — stack already sets the space between children`, suggestion: `${p}stack ${one.value}` }], line);
      } else if (stack && prop === "gap-x") {
        report([{ message: `${p}gap-x ${one.value} with ${p}stack ${stack.value} — a stack is one column, with no space across to set`, suggestion: `${p}stack ${stack.value}` }], line);
      }
    }
    // An offset moves a positioned element only: without relative, absolute
    // or sticky (at any width) it does nothing.
    const positioned = [...seen.keys()].some((k) => /:(relative|absolute|sticky|fixed)$/.test(k));
    if (!positioned) {
      for (const [key, offset] of seen) {
        const [at, prop] = key.split(":") as [string, string];
        if (!["top", "bottom", "start", "end"].includes(prop)) continue;
        const p = at ? `${at}:` : "";
        report([{ message: `${p}${prop} ${offset.value} moves only a positioned element — add absolute, relative, sticky or fixed`, suggestion: `absolute ${p}${prop} ${offset.value}` }], line);
      }
    }
    // absolute is placed against the nearest positioned ancestor; with none,
    // against the page, which is never what a layout means.
    const absolute = [...seen.keys()].find((k) => k.endsWith(":absolute"));
    if (absolute && !ctx.positioned) {
      report([{
        message: `${absolute.startsWith(":") ? "" : absolute.slice(0, absolute.indexOf(":") + 1)}absolute has no relative parent: it would be placed against the page`,
        suggestion: "relative on the element it belongs over",
      }], line);
    }
    // show is display: revert, so on an element that is also a stack/row/grid
    // it would undo that layout. The layout itself already shows the element.
    const show = items.find((i) => i.kind === "atom" && i.atom.prop === "show") as
      | Extract<Item, { kind: "atom" }>
      | undefined;
    const layout = items.find(
      (i) => i.kind === "atom" && ["stack", "row", "grid", "center"].includes(i.atom.prop),
    ) as Extract<Item, { kind: "atom" }> | undefined;
    if (show && layout) {
      const at = show.bp ? `${show.bp}:` : "";
      const word = isFlag(layout.atom.prop) ? layout.atom.prop : `${layout.atom.prop} ${layout.atom.value}`;
      report([{
        message: `${at}show resets display, which would undo ${word}`,
        suggestion: `${at}${word}`,
      }], line);
    }
    checkFit(el, items, line);
    checkWrap(items, line);

    // The panel's background: what the menu sits on, added to its classes.
    const panelBg = checkMenu(el, items, ctx, line, !!(atoms.has("bg") || components.some((c) => sys.components[c.name] && componentProps(sys.components[c.name]!, c.variants).bg)));
    if (panelBg && panelBg.kind === "atom") {
      items.push(panelBg);
      atoms.set("bg", panelBg.atom);
      if (sAttr) fromS.items.push(panelBg);
      else if (classAttr && classLoc) {
        const merged = mergeClassAttr(source.slice(classLoc.startOffset, classLoc.endOffset), itemClasses(panelBg), format);
        if (merged) edits.push({ start: classLoc.startOffset, end: classLoc.endOffset, text: merged });
      }
    }

    // A link in a sentence needs more than colour to stand out (WCAG 1.4.1).
    const plain = items.find((i) => i.kind === "atom" && i.atom.prop === "no-underline");
    if (plain && ctx.inText && el.tagName === "a" && attr(el, "href")) {
      diagnostics.push({
        rule: "links",
        severity: "error",
        ...where(line),
        message: "no-underline on a link in a sentence: colour alone doesn't mark it as a link (WCAG 1.4.1)",
        suggestion: "removing no-underline; it's for links that stand on their own, like cards",
      });
    }

    const names = [...new Set(components.map((c) => c.name))];
    if (names.length > 1) report([{ message: `one component per element, found ${names.join(" and ")}` }], line);

    // Record usage for the stylesheet. A layout on a list, or on an element
    // that may turn out to be one, takes the list's bullets away.
    const startTag = el.sourceCodeLocation?.startTag;
    const mayBeList =
      el.tagName === "ul" || el.tagName === "ol" || el.tagName.includes("-") || (!!startTag && /^<[A-Z]/.test(source.slice(startTag.startOffset, startTag.endOffset)));
    for (const item of items) {
      if (item.kind === "atom") {
        useAtom(usage, item.atom, item.bp, item.state);
        if (mayBeList) useListLayout(usage, item.atom, item.bp, item.state);
      }
      else {
        const set = usage.components.get(item.name) ?? new Set();
        item.variants.forEach((v) => set.add(v));
        usage.components.set(item.name, set);
      }
    }

    // Rewrite s= into class=.
    if (sAttr && sLoc) {
      const existing = new Set((classAttr?.value ?? "").split(/\s+/));
      const added = [...new Set(fromS.items.flatMap(itemClasses))].filter((c) => !existing.has(c));
      let s = sLoc.startOffset;
      while (s > 0 && /\s/.test(source[s - 1]!)) s--;
      if (classAttr && classLoc) {
        const merged = added.length ? mergeClassAttr(source.slice(classLoc.startOffset, classLoc.endOffset), added, format) : undefined;
        if (merged) edits.push({ start: classLoc.startOffset, end: classLoc.endOffset, text: merged });
        edits.push({ start: s, end: sLoc.endOffset, text: "" });
      } else if (added.length) {
        edits.push({ start: sLoc.startOffset, end: sLoc.endOffset, text: `${newClassAttr}="${added.join(" ")}"` });
      } else {
        edits.push({ start: s, end: sLoc.endOffset, text: "" });
      }
    }

    if (atoms.has("drift")) driftAt ??= line;
    if (atoms.has("drift-pause")) {
      driftPause = true;
      if (!(el.tagName === "input" && attr(el, "type")?.value.toLowerCase() === "checkbox")) {
        diagnostics.push({ rule: "syntax", severity: "warning", ...where(line), message: `drift-pause on <${el.tagName}>: only a checkbox's checked state stops the strips`, suggestion: `<label><input type="checkbox" s="drift-pause"> Pause</label>` });
      }
    }
    if (atoms.get("enter")?.value === "words") splitWords(el, line);
    // Each of these is an animation of its own: on one element, the later
    // one replaces the other.
    const moves = ["enter", "reveal", "reveal-open", "reveal-line", "parallax", "drift"].filter((m) => atoms.has(m as Atom["prop"]));
    if (moves.length > 1) {
      const word = (m: string) => (m === "enter" ? `enter ${atoms.get("enter")!.value}` : m.replace("-", " "));
      diagnostics.push({
        rule: "syntax",
        severity: "warning",
        ...where(line ?? 0),
        message: `${moves.map(word).join(" and ")} on one element: only one of them plays`,
        suggestion: `${word(moves[1]!)} on a wrapper around it`,
      });
    }

    // Work out what this element's text sits on.
    const comp = components[0];
    const def = comp && sys.components[comp.name];
    const props = def ? componentProps(def, comp.variants) : {};
    const fg = atoms.get("fg")?.value as string | undefined;
    const bg = atoms.get("bg")?.value as string | undefined;
    const textStep = sys.text.get((atoms.get("text")?.value as string | undefined) ?? props.text ?? "");
    const weightName = (atoms.get("weight")?.value ?? props.weight) as keyof typeof WEIGHTS | undefined;
    const linkColour = isLink && !fg && !props.fg;
    // Text size and weight can change by breakpoint; "large text" must hold at
    // every width, so take the smallest size and the lightest weight.
    const sizes = [textStep?.minPx ?? ctx.px];
    const weights = [weightName ? WEIGHTS[weightName] : ctx.weight];
    for (const { atom } of atBreakpoints) {
      if (atom.prop === "text") sizes.push(sys.text.get(atom.value)!.minPx);
      if (atom.prop === "weight") weights.push(WEIGHTS[atom.value]);
    }
    const next: Context = {
      ...ctx,
      fg: fg ?? props.fg ?? (linkColour ? "text-link" : ctx.fg),
      bg: bg ?? props.bg ?? ctx.bg,
      px: Math.min(...sizes),
      weight: Math.min(...weights),
    };
    // What a link inside needs to know: the gap between this element's
    // children, and whether it's a menu.
    const num = (k: string) => (typeof atoms.get(k)?.value === "number" ? (atoms.get(k)!.value as number) : undefined);
    const gapY = atoms.has("stack") ? num("stack") : atoms.has("row") ? (num("gap-y") ?? num("gap") ?? num("row")) : atoms.has("grid") ? (num("gap-y") ?? num("gap") ?? 0) : undefined;
    if (gapY !== undefined) next.layout = { el, gapY, kind: atoms.has("stack") ? "stack" : atoms.has("row") ? "row" : "grid" };
    if (atoms.has("menu")) next.inMenu = true;
    if (!comp && !atoms.has("visually-hidden")) {
      const side = (k: "pad-t" | "pad-b") => num(k) ?? num("pad-y") ?? num("pad") ?? 0;
      checkLinkSize(next, Math.min(side("pad-t"), side("pad-b")));
    }

    // Decoration: hidden from screen readers and holding no letters or digits
    // (a logo's dot, a row of stars beside the count they stand for). WCAG
    // asks nothing of its contrast (1.4.3: pure decoration).
    const decorative = attr(el, "aria-hidden")?.value === "true" && !/[\p{L}\p{N}]/u.test(allText(el));
    // A box with nothing to read in it (a frame around a screenshot, a
    // coloured strip): its colours have no text to be checked against.
    const setsColour = !decorative && (fg || bg || props.fg || props.bg) && holdsText(el);
    const ownBg = bg ?? props.bg;
    const hoverFg = onHover.get("fg")?.value as string | undefined;
    const hoverBg = onHover.get("bg")?.value as string | undefined;
    // A parent's hover background shows through only if this has none of its own.
    const parentHoverBg = ownBg ? undefined : ctx.hoverBg;
    if (linkColour && !bg && !props.bg) {
      checkLink(next, hoverFg || hoverBg ? undefined : parentHoverBg);
    } else if (setsColour) {
      const large = isLargeText(next.px, next.weight);
      // The config check already covered the component on its own (on surface,
      // default text). Only re-check here when the surroundings or utilities differ.
      const coveredByConfig =
        def &&
        !fg &&
        !bg &&
        next.fg === (props.fg ?? "text") &&
        next.bg === (props.bg ?? "surface") &&
        !atoms.has("text") &&
        !atoms.has("weight");
      if (!coveredByConfig) {
        const d = checkPair(next.fg, next.bg, sys.theme, { level: sys.level, large });
        if (d) diagnostics.push({ ...d, ...where(line) });
      }
    }

    if (atoms.has("tabs")) checkTabs(el, line);

    // Prose: quotes and captions in text-muted, links in text-link, on this background.
    // Surfaces are covered by the config check.
    if (atoms.has("prose") && !next.bg.startsWith("surface")) {
      const large = isLargeText(next.px, next.weight);
      for (const [role, what] of [["text-muted", "its quotes and captions"], ["text-link", "its links"]] as const) {
        if (!has(sys.theme.roles, role)) continue;
        const d = checkPair(role, next.bg, sys.theme, { level: sys.level, large });
        if (d) diagnostics.push({ ...d, ...where(line), message: `prose: ${what} — ${d.message}`, suggestion: "prose on a surface (bg-surface or bg-surface-raised)" });
      }
    }

    // Hover: the element's own hover colours, or its own text on a parent's hover background.
    const large = isLargeText(next.px, next.weight);
    if (hoverFg || hoverBg) {
      const d = checkPair(hoverFg ?? next.fg, hoverBg ?? next.bg, sys.theme, { level: sys.level, large });
      if (d) {
        // "on-accent" becomes "hover:on-accent": the fix is the hover colour.
        const fix = d.suggestion && `hover:${d.suggestion}`;
        diagnostics.push({ ...d, ...where(line), message: `hover: ${d.message}`, suggestion: fix });
      }
    } else if (parentHoverBg && (fg || props.fg) && !linkColour) {
      const d = checkPair(next.fg, parentHoverBg, sys.theme, { level: sys.level, large });
      if (d) diagnostics.push({ ...d, ...where(line), message: `when its parent is hovered: ${d.message}`, suggestion: parentHoverFix });
    }
    // hover:border changes a border's colour, so there has to be one.
    for (const side of ["border", "border-t", "border-b"] as const) {
      const h = onHover.get(side);
      const has = atoms.has(side) || atoms.has("border") || !!props.border;
      if (h && !has) {
        diagnostics.push({
          rule: "syntax",
          severity: "warning",
          ...where(line),
          message: `hover:${side}-${h.value} does nothing: it changes the colour of a border, and this element has none`,
          suggestion: `${side}-border hover:${side}-${h.value}`,
        });
      }
    }
    // current: the element's colours while it is the current page or step.
    const currentFg = onCurrent.get("fg")?.value as string | undefined;
    const currentBg = onCurrent.get("bg")?.value as string | undefined;
    if (currentFg || currentBg) {
      // A link with aria-current in a nav turns the text colour (base styles);
      // elsewhere it keeps its own.
      const fgs = currentFg ? [currentFg] : linkColour ? ["text", "text-link"] : [next.fg];
      for (const f of fgs) {
        const d = checkPair(f, currentBg ?? next.bg, sys.theme, { level: sys.level, large });
        if (d) {
          diagnostics.push({ ...d, ...where(line), message: `current: ${d.message}`, suggestion: d.suggestion && `current:${d.suggestion}` });
          break;
        }
      }
    }

    // An interactive component's tap target is checked in the config; padding
    // or a text size in s= changes it, so it's measured again here, at every
    // width, with the smallest size it reaches.
    if (def?.interactive) {
      const resizes = (p: string) => ["pad", "pad-y", "pad-t", "pad-b", "text"].includes(p);
      const overrides = items.filter((i): i is Extract<Item, { kind: "atom" }> => i.kind === "atom" && !i.state && resizes(i.atom.prop));
      if (overrides.length) {
        const side = (vals: Map<string, number>, s: "pad-t" | "pad-b") => vals.get(s) ?? vals.get("pad-y") ?? vals.get("pad") ?? 0;
        const vals = new Map<string, number>();
        for (const k of ["pad", "pad-y", "pad-t", "pad-b"] as const) if (typeof props[k] === "number") vals.set(k, props[k] as number);
        let step = sys.text.get(props.text ?? "") ?? sys.baseStep;
        const states: Array<{ padY: number; step: typeof step }> = [];
        const apply = (bp?: string) => {
          for (const o of overrides.filter((i) => i.bp === bp)) {
            if (o.atom.prop === "text") step = sys.text.get(o.atom.value as string) ?? step;
            else vals.set(o.atom.prop, o.atom.value as number);
          }
          states.push({ padY: Math.min(side(vals, "pad-t"), side(vals, "pad-b")), step });
        };
        apply(undefined);
        for (const b of sys.breakpoints) apply(b.name);
        const border = props.border || atoms.has("border") ? 1 : 0;
        const worst = states.reduce((w, st) => (st.step.minPx * st.step.lineHeight + 2 * st.padY < w.step.minPx * w.step.lineHeight + 2 * w.padY ? st : w));
        const d = checkTapTarget(
          { fontSize: worst.step.minPx, lineHeight: worst.step.lineHeight, padY: worst.padY, border },
          { min: sys.tapTarget, space: sys.space, name: [comp!.name, ...comp!.variants].join(" ") },
        );
        if (d) diagnostics.push({ ...d, ...where(line) });
      }
    }

    next.hoverBg = hoverBg ?? parentHoverBg;
    next.ownBg = !!(bg ?? props.bg);
    next.interactive = !!def?.interactive;
    if (["relative", "absolute", "sticky", "fixed"].some((p) => seen.has(`:${p}`) || [...seen.keys()].some((k) => k.endsWith(`:${p}`)))) next.positioned = true;
    const hides = items.flatMap((i) => (i.kind === "atom" && i.atom.prop === "hide" && i.bp ? [i.bp] : []));
    if (hides.length) next.hiddenAt = [...(ctx.hiddenAt ?? []), ...hides];
    return next;
  };

  /**
   * Is this element something Kerf can't see inside: a component, a custom
   * element, a slot, or a tag whose code could change what it is? Code inside
   * an ordinary attribute's value (src="<?= $url ?>") only fills in that value,
   * so the element is still checked; code where an attribute name goes, or in
   * a value that decides what the element is (type, role, hidden), is not.
   */
  const opaque = (el: Element) => {
    const tag = el.sourceCodeLocation?.startTag;
    if (tag && /^<[A-Z]/.test(source.slice(tag.startOffset, tag.endOffset))) return true;
    if (el.tagName === "slot" || el.tagName.includes("-")) return true;
    if (el.attrs.some((a) => a.name.startsWith("_"))) return true;
    return !!tag && codeChangesTag(el, tag);
  };
  /**
   * Could anything in this element be read: a letter or digit, template code
   * where text goes (it fills in at runtime), a form control, or something
   * Kerf can't see inside? Code in an attribute (aria-label={…}) isn't text.
   */
  const TEXT_CONTROLS = new Set(["input", "textarea", "select", "button", "option"]);
  const holdsText = (el: Element): boolean =>
    el.childNodes.some((n) => {
      if (n.nodeName === "#text") {
        const loc = (n as { sourceCodeLocation?: { startOffset: number; endOffset: number } | null }).sourceCodeLocation;
        return /[\p{L}\p{N}]/u.test((n as { value: string }).value) || (!!loc && isCode(loc.startOffset, loc.endOffset));
      }
      if (!("tagName" in n)) return false;
      const c = n as Element;
      return TEXT_CONTROLS.has(c.tagName) || opaque(c) || holdsText(c);
    });
  /**
   * enter words: each word of the element's text goes in two spans, which the
   * stylesheet lets rise one after another. Screen readers get the sentence
   * whole: it becomes the element's aria-label, and the word spans are hidden.
   * Text with a link, a control, a picture or template code in it isn't split
   * (a warning says why): it would lose what those are.
   */
  const splitWords = (el: Element, line: Loc | undefined) => {
    const texts: Array<{ start: number; end: number }> = [];
    let why = "";
    const collect = (n: Element) => {
      for (const c of n.childNodes) {
        if (why) return;
        if (c.nodeName === "#text") {
          const loc = (c as { sourceCodeLocation?: { startOffset: number; endOffset: number } | null }).sourceCodeLocation;
          if (!loc || isCode(loc.startOffset, loc.endOffset)) why = "template code";
          else texts.push({ start: loc.startOffset, end: loc.endOffset });
        } else if ("tagName" in c) {
          const e = c as Element;
          if (["a", "button", "input", "select", "textarea", "img", "svg", "picture", "video", "iframe"].includes(e.tagName)) why = `a <${e.tagName}>`;
          else if (opaque(e)) why = "a component or template code";
          else collect(e);
        }
      }
    };
    collect(el);
    const tag = el.sourceCodeLocation?.startTag;
    if (why || !tag || !texts.length) {
      diagnostics.push({
        rule: "syntax",
        severity: "warning",
        ...where(line ?? 0),
        message: `enter words can't split text with ${why || "no words"} in it, so it doesn't move`,
        suggestion: "enter rise",
      });
      return;
    }
    let i = 0;
    for (const t of texts) {
      const raw = source.slice(t.start, t.end);
      const text = raw.replace(/\S+/g, (w) => {
        const n = Math.min(i++, MAX_WORDS - 1);
        const cls = n ? `k-word k-w${n}` : "k-word";
        return `<span ${newClassAttr}="${cls}" aria-hidden="true"><span>${w}</span></span>`;
      });
      if (text !== raw) edits.push({ start: t.start, end: t.end, text });
    }
    if (!attr(el, "aria-label")) {
      const label = allText(el).replace(/\s+/g, " ").trim().replace(/&/g, "&amp;").replace(/"/g, "&quot;");
      const end = source.slice(tag.startOffset, tag.endOffset).endsWith("/>") ? tag.endOffset - 2 : tag.endOffset - 1;
      edits.push({ start: end, end, text: ` aria-label="${label}"` });
    }
  };
  /** An href as the source has it: with its template code, not the parser's filler. */
  const hrefAsWritten = (el: Element): string => {
    const l = el.sourceCodeLocation?.attrs?.href;
    const value = attr(el, "href")?.value ?? "";
    if (!l || !isCode(l.startOffset, l.endOffset)) return value;
    return source.slice(l.startOffset, l.endOffset).replace(/^[^=]*=\s*/, "").replace(/^(["'])([\s\S]*)\1$/, "$2");
  };
  const DEFINING = new Set(["type", "role", "aria-hidden", "hidden", "inert", "v-bind"]);
  const codeChangesTag = (el: Element, tag: { startOffset: number; endOffset: number }): boolean => {
    const codes = masked.code.filter(([s, e]) => s < tag.endOffset && e > tag.startOffset);
    if (!codes.length) return false;
    const attrs = Object.entries(el.sourceCodeLocation?.attrs ?? {});
    return codes.some(([s, e]) => {
      const inValue = attrs.find(([, l]) => {
        // The masked text has no code in it, so its first = ends the name.
        const eq = text.indexOf("=", l.startOffset);
        return eq >= 0 && eq < l.endOffset && s > eq && e <= l.endOffset;
      });
      return !inValue || DEFINING.has(inValue[0]);
    });
  };
  const hasValue = (el: Element, name: string) => {
    const a = attr(el, name);
    return !!a && (!!a.value.trim() || isCodeAttr(el, a));
  };
  const hidden = (el: Element) => attr(el, "aria-hidden")?.value === "true" || !!attr(el, "hidden");
  /** Does the element have a name a screen reader can announce (aria-label, title, text, an image's alt)? */
  const named = (el: Element): boolean => {
    if (opaque(el) || ["aria-label", "aria-labelledby", "title"].some((n) => hasValue(el, n))) return true;
    if (el.tagName === "img" || (el.tagName === "input" && attr(el, "type")?.value === "image")) return hasValue(el, "alt");
    if (el.tagName === "input") return hasValue(el, "value");
    const kids = el.tagName === "template" && "content" in el ? (el as DefaultTreeAdapterMap["template"]).content.childNodes : el.childNodes;
    return kids.some((k) => {
      if (k.nodeName === "#text") return !!(k as DefaultTreeAdapterMap["textNode"]).value.trim();
      if (!isElement(k) || hidden(k)) return false;
      if (k.tagName === "svg") return opaque(k) || hasValue(k, "aria-label") || hasValue(k, "aria-labelledby") || k.childNodes.some((t) => isElement(t) && t.tagName === "title" && named(t));
      return named(k);
    });
  };

  /** Something opens each menu; the button that does goes away where the menu is a row. */
  const checkMenus = () => {
    const order = sys.breakpoints.map((b) => b.name);
    for (const m of menus) {
      const mine = openers.filter((o) => m.id && o.target === m.id);
      // A close button (popovertargetaction="hide") doesn't open it.
      if (!mine.some((o) => o.action !== "hide")) {
        diagnostics.push({
          rule: "menus",
          severity: "warning",
          ...where(m.at),
          message: "nothing in this file opens this menu",
          suggestion: `<button popovertarget="${m.id ?? "menu"}" s="button${m.inlineAt ? ` ${m.inlineAt}:hide` : ""}">Menu</button>${m.id ? "" : `, and id="menu" on the menu`}`,
        });
      }
      if (!m.inlineAt) continue;
      for (const o of mine) {
        if (!o.hiddenAt.some((bp) => order.indexOf(bp) <= order.indexOf(m.inlineAt!))) {
          diagnostics.push({
            rule: "menus",
            severity: "warning",
            ...where(o.at),
            message: `the menu button still shows from ${m.inlineAt}, where the menu is already a row of links`,
            suggestion: `${m.inlineAt}:hide`,
          });
        }
      }
    }
  };

  /** Images, links and buttons need names; pages need a lang; headings shouldn't skip levels. */
  /** The text a screen reader reads for a link: aria-label, or its text and images' alt; undefined when Kerf can't know. */
  const spoken = (el: Element): string | undefined => {
    const label = attr(el, "aria-label");
    if (label) return isCodeAttr(el, label) ? undefined : label.value;
    if (attr(el, "aria-labelledby") || opaque(el)) return undefined;
    let out = "";
    const add = (n: Node): boolean => {
      if (n.nodeName === "#text") {
        out += (n as DefaultTreeAdapterMap["textNode"]).value;
        return true;
      }
      if (!isElement(n) || hidden(n)) return true;
      if (opaque(n)) return false;
      if (n.tagName === "img") out += ` ${attr(n, "alt")?.value ?? ""} `;
      return n.childNodes.every(add);
    };
    if (!el.childNodes.every(add)) return undefined;
    const loc = el.sourceCodeLocation;
    if (loc && isCode(loc.startOffset, loc.endOffset)) return undefined;
    return out.replace(/\s+/g, " ").trim();
  };

  /** Sticky headers seen by checkNames, for checkPage. */
  const stickyHeaders: Element[] = [];

  /**
   * How much headingoffset adds to a heading's level: the offsets on it and
   * its ancestors, up to the first with headingreset (the HTML standard's
   * computed heading offset). undefined when template code sets one.
   */
  const headingOffset = (el: Element): number | undefined => {
    let offset = 0;
    for (let e: Element | null = el; e; e = e.parentNode && isElement(e.parentNode) ? e.parentNode : null) {
      const a = attr(e, "headingoffset");
      if (a) {
        if (isCodeAttr(e, a)) return undefined;
        const n = /^[\t\n\f\r ]*(\d+)/.exec(a.value);
        if (n) offset += Number(n[1]);
      }
      if (attr(e, "headingreset")) break;
    }
    return offset;
  };
  /** headingoffset only works in some browsers: said once a file. */
  let offsetSaid = false;

  const checkNames = () => {
    let level = isDocument ? 0 : -1;
    const walk = (node: Node, inside?: Element) => {
      if (isElement(node) && !opaque(node)) {
        const el = node;
        const at = el.sourceCodeLocation?.startTag ?? el.sourceCodeLocation;
        const tag = el.tagName;
        const type = attr(el, "type")?.value.toLowerCase();
        const decorative = hidden(el) || ["presentation", "none"].includes(attr(el, "role")?.value ?? "");
        const fail = (rule: Diagnostic["rule"], message: string, suggestion: string, severity: Diagnostic["severity"] = "error") =>
          diagnostics.push({ rule, severity, ...where(at), message, suggestion });
        const failSoon = (rule: Diagnostic["rule"], message: string, suggestion: string) =>
          diagnostics.push(soon({ rule, severity: "error", ...where(at), message, suggestion }));

        // A button in a link (or a link in a button): which one a click or
        // Enter means is up to the browser, and screen readers announce one.
        if (inside && interactive(el)) {
          const what = (e: Element) => (e.tagName === "a" ? "a link" : `a <${e.tagName}>`);
          const d = { rule: "keyboard" as const, severity: "error" as const, ...where(at), message: `${what(el)} inside ${what(inside)}: one control can't hold another`, suggestion: `the ${el.tagName === "a" ? "link" : el.tagName} next to the ${inside.tagName === "a" ? "link" : inside.tagName}, not inside it` };
          // Controls in a <summary> are new in 0.12.
          diagnostics.push(inside.tagName === "summary" ? soon(d) : d);
        }
        // tabindex="1" and up jump the queue: the keyboard visits them first,
        // whatever their place on the page.
        const tabindex = attr(el, "tabindex");
        if (tabindex && !isCodeAttr(el, tabindex) && Number(tabindex.value) > 0) {
          fail("keyboard", `tabindex="${tabindex.value}" moves it ahead of everything else in keyboard order`, `tabindex="0", and move it in the page to change the order`);
        }
        if (tag === "meta" && attr(el, "name")?.value.toLowerCase() === "viewport") {
          const content = attr(el, "content")?.value.toLowerCase() ?? "";
          const noScale = /user-scalable\s*=\s*(no|0)\b/.test(content);
          const max = /maximum-scale\s*=\s*([\d.]+)/.exec(content);
          if (noScale || (max && Number(max[1]) < 2)) {
            const fixed = content
              .split(",")
              .map((p) => p.trim())
              .filter((p) => p && !/^(user-scalable|maximum-scale)\s*=/.test(p))
              .join(", ");
            fail("zoom", `${noScale ? "user-scalable=no" : `maximum-scale=${max![1]}`} stops people zooming in to read`, `content="${fixed || "width=device-width, initial-scale=1"}"`);
          }
        }
        if (tag === "iframe" && !hidden(el) && !named(el)) {
          fail("names", "<iframe> has no title: a screen reader announces it as just a frame", `title="what it shows", e.g. title="Map of the office"`);
        }
        // A video with controls is one people watch; with no captions, those
        // who can't hear it miss what's said. Muted background loops are skipped.
        if (tag === "video" && attr(el, "controls") && !hidden(el)) {
          const captions = el.childNodes.some((k) => isElement(k) && k.tagName === "track" && ["captions", "subtitles"].includes(attr(k, "kind")?.value.toLowerCase() ?? ""));
          if (!captions) {
            fail("media", "<video> has no captions: people who can't hear it miss what's said", `<track kind="captions" src="….vtt" srclang="en">, or ignore this if nobody speaks in it`, "warning");
          }
        }
        // Sound that starts on its own talks over a screen reader, and the
        // person can't find the control to stop it (WCAG 1.4.2). Muted, it
        // still moves: without controls there's no way to pause it (2.2.2).
        if ((tag === "video" || tag === "audio") && attr(el, "autoplay") && !isCodeAttr(el, attr(el, "autoplay")!)) {
          if (!attr(el, "muted")) {
            failSoon("media", `<${tag}> plays sound on its own: it talks over screen readers, and people can't find where to stop it`, tag === "video" ? `muted (and controls), or no autoplay` : `no autoplay, and controls`);
          } else if (tag === "video" && !attr(el, "controls")) {
            fail("media", "<video> plays on its own with no way to pause it: moving pictures distract, and some people can't read beside them", `controls, or a pause button of your own`, "warning");
          }
        }
        if ((tag === "header" || attr(el, "role")?.value === "banner") && /(^|\s)([a-z]+:)?sticky(\s|$)/.test(attr(el, "s")?.value ?? "")) {
          stickyHeaders.push(el);
        }
        if (tag === "a" && attr(el, "href") && !hidden(el)) {
          const text = spoken(el);
          const bare = text?.toLowerCase().replace(/[\s.…:!?»›→>]+$/u, "").trim();
          if (bare && VAGUE_LINKS.has(bare)) {
            fail("links", `link text "${text}" says nothing on its own: screen reader users often move from link to link`, `words that say where it goes, or ${text}<span class="k-visually-hidden"> about …</span>`, "warning");
          }
        }
        if (tag === "table" && !decorative) {
          const cells: Element[] = [];
          const collect = (n: Node) => {
            if (!isElement(n) || n.tagName === "table") return;
            if (n.tagName === "th" || n.tagName === "td") cells.push(n);
            n.childNodes.forEach(collect);
          };
          el.childNodes.forEach(collect);
          const unknown = el.childNodes.some(function code(n: Node): boolean {
            return isElement(n) && (opaque(n) || n.childNodes.some(code));
          });
          if (cells.length && !unknown && !cells.some((c) => c.tagName === "th")) {
            fail("tables", "<table> has no header cells: a screen reader can't say which column a value is in", `<th> for the header row (in a <thead>), or role="presentation" if it's only layout`, "warning");
          }
        }
        if ((tag === "img" || (tag === "input" && type === "image")) && !decorative && !attr(el, "alt") && !named(el)) {
          fail("names", `<${tag === "img" ? "img" : 'input type="image"'}> has no alt`, `alt="what it shows", or alt="" if it's decoration`);
        } else if (tag === "a" && attr(el, "href") && !hidden(el) && !named(el)) {
          fail("names", `link to ${hrefAsWritten(el) || "#"} has no name (a screen reader would read out the address)`, `text in it (visually-hidden if it shows only an icon), alt on its image, or aria-label`);
        } else if ((tag === "button" || (tag === "input" && type === "button")) && !hidden(el) && !named(el)) {
          fail("names", `<${tag === "button" ? "button" : 'input type="button"'}> has no name`, tag === "button" ? `text in it (visually-hidden if it shows only an icon), or aria-label` : `value="…"`);
        } else if (tag === "html" && el.sourceCodeLocation && !hasValue(el, "lang")) {
          fail("lang", `<html> has no lang: screen readers would guess the language`, `<html lang="en">`);
        }
        if (tag === "dialog" && !hidden(el)) {
          if (!["aria-label", "aria-labelledby"].some((n) => hasValue(el, n))) {
            fail("dialogs", "<dialog> has no name: a screen reader announces it when it opens", `aria-labelledby="its heading's id"`);
          }
          const closes = (n: Node): boolean => {
            if (!isElement(n)) return false;
            if (n.tagName === "form" && attr(n, "method")?.value.toLowerCase() === "dialog") return true;
            if (n.tagName === "button" && ["close", "request-close"].includes(attr(n, "command")?.value ?? "")) return true;
            if (n.tagName === "button" && attr(n, "formmethod")?.value.toLowerCase() === "dialog") return true;
            return ("childNodes" in n ? n.childNodes : []).some(closes);
          };
          if (!el.childNodes.some(closes)) {
            fail("dialogs", "<dialog> has no close button: Escape works, but touch and mouse users need one", `<form method="dialog"><button>Close</button></form>`, "warning");
          }
        }
        // Links have no disabled state: the attribute does nothing, and the link still works.
        if (tag === "a" && attr(el, "disabled")) {
          fail("links", "disabled does nothing on a link: it can still be clicked and followed", `aria-disabled="true" and no href, or a <button disabled>`);
        }
        // Without both, the browser can't reserve the image's space before it
        // loads, so the page jumps (layout shift, a Core Web Vital).
        if (tag === "img" && !attr(el, "hidden")) {
          const missing = ["width", "height"].filter((n) => !hasValue(el, n));
          if (missing.length) {
            fail("media", `<img> has no ${missing.join(" or ")}: the page jumps when it loads`, `width="…" height="…" (the file's size in px; s="ratio …" to show it in another shape)`);
          }
        }
        // headingoffset raises the level of the headings inside it, so an
        // embedded <h1> can be a level 3 (HTML, new in Firefox 162). Other
        // browsers don't apply it yet, and read the <h1> as a level 1.
        const offsetAttr = attr(el, "headingoffset") ?? attr(el, "headingreset");
        if (offsetAttr && !offsetSaid) {
          offsetSaid = true;
          fail("headings", `${offsetAttr.name} only changes heading levels in Firefox so far: Chrome and Safari read each heading at its own tag's level`, `the level you mean in the tag (<h3>, not <h1> inside headingoffset="2"), and s="…" for its size`, "warning");
        }
        const h = /^h([1-6])$/.exec(tag);
        if (h) {
          const offset = headingOffset(el);
          const n = Math.min(9, Number(h[1]) + (offset ?? 0));
          const name = (lvl: number) => (offsetSaid ? `level ${lvl}` : `<h${lvl}>`);
          const shown = offset ? `<${tag}> (level ${n} with headingoffset)` : `<${tag}>`;
          if (offset === undefined) {
            // Template code sets the offset: the level is unknown from here on.
            level = -1;
          } else {
            if (level >= 0 && n > level + 1) {
              const want = level + 1 - offset;
              fail("headings", level === 0 ? `the page starts at ${shown}, not ${name(1)}` : `${shown} after ${name(level)} skips a level`, `${want >= 1 ? `<h${want}>` : "a smaller headingoffset"}, and s="…" for its size`, "warning");
            }
            level = n;
          }
          // An empty heading is still announced as one, with nothing to say
          // (WCAG 1.3.1, 2.4.6). A warning: a script may fill it in later.
          if (!hidden(el) && !named(el)) {
            fail("headings", `<${tag}> is empty: a screen reader announces a heading with nothing in it`, `text in it, or no <${tag}> at all (s="…" sizes any text)`, "warning");
          }
        }
      }
      if (isElement(node) && opaque(node)) return;
      const kids = node.nodeName === "template" && "content" in node ? (node as DefaultTreeAdapterMap["template"]).content.childNodes : "childNodes" in node ? node.childNodes : [];
      // A label's field and a <details>' summary are meant to be inside them.
      const holder = isElement(node) && ["a", "button", "summary"].includes(node.tagName) && interactive(node) ? node : inside;
      kids.forEach((k) => walk(k, holder));
    };
    walk(root as Node);
  };

  /** Is the element hidden from sight, by hidden or a visually-hidden class? */
  const unseen = (el: Element) =>
    !!attr(el, "hidden") ||
    /(^|\s)visually-hidden(\s|$)/.test(attr(el, "s")?.value ?? "") ||
    /(^|\s)(k-visually-hidden|visually-hidden|sr-only|screen-reader-text)(\s|$)/.test(attr(el, "class")?.value ?? "");
  /** The words on screen in an element; undefined when code or a component could change them. */
  const visibleText = (el: Element): string | undefined => {
    const loc = el.sourceCodeLocation;
    if (loc && isCode(loc.startOffset, loc.endOffset)) return undefined;
    let out = "";
    const add = (n: Node): boolean => {
      if (n.nodeName === "#text") {
        out += (n as DefaultTreeAdapterMap["textNode"]).value;
        return true;
      }
      if (!isElement(n) || hidden(n) || unseen(n)) return true;
      if (opaque(n)) return false;
      out += " ";
      const ok = n.childNodes.every(add);
      out += " ";
      return ok;
    };
    return el.childNodes.every(add) ? out : undefined;
  };
  /** Lowercase words only, for comparing a label with the text on screen. */
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const CLICK = /^(onclick|@click|v-on:click|on:click|x-on:click|\(click\))(\.|$)/;

  /**
   * ARIA and keyboard problems the browser hides: a misspelled role or
   * aria-* attribute is ignored; a control inside aria-hidden is still
   * tabbed to; a <div> with a click handler can't be reached from the
   * keyboard. Also lists, landmarks, alt text, lang and meta refresh.
   */
  const checkAria = () => {
    const landmarks = new Map<string, Element[]>();
    const walk = (node: Node, hiddenBy?: Element, gone = false) => {
      const kids = node.nodeName === "template" && "content" in node ? (node as DefaultTreeAdapterMap["template"]).content.childNodes : "childNodes" in node ? node.childNodes : [];
      if (!isElement(node)) {
        kids.forEach((k) => walk(k, hiddenBy, gone));
        return;
      }
      if (opaque(node)) return;
      const el = node;
      const tag = el.tagName;
      const at = el.sourceCodeLocation?.startTag ?? el.sourceCodeLocation;
      // All new in 0.12.
      const fail = (rule: Diagnostic["rule"], message: string, suggestion: string, severity: Diagnostic["severity"] = "error") =>
        diagnostics.push(soon({ rule, severity, ...where(at), message, suggestion }));
      const known = (name: string) => {
        const a = attr(el, name);
        return a && !isCodeAttr(el, a) ? a.value : undefined;
      };
      const roleAttr = attr(el, "role");
      const role = known("role")?.trim().toLowerCase();
      const roles = role?.split(/\s+/).filter(Boolean) ?? [];
      const theRole = roles.find((r) => ROLES.has(r));
      const tabAttr = attr(el, "tabindex");
      const tabindex = tabAttr && !isCodeAttr(el, tabAttr) ? Number(tabAttr.value) : undefined;
      const native = interactive(el) && !attr(el, "disabled");
      const editable = !!attr(el, "contenteditable") && known("contenteditable") !== "false";
      const focusable = tabAttr ? (tabindex === undefined ? false : tabindex >= 0) : native || editable;
      const selfHidden = known("aria-hidden") === "true";
      gone ||= !!attr(el, "hidden") || !!attr(el, "inert");

      // A role the browser doesn't know is ignored: the element keeps its own.
      if (roles.length && !theRole) {
        const near = closest(roles[0]!, ROLES);
        fail("aria", `role="${roleAttr!.value}" isn't a role: the browser ignores it`, near ? `role="${near}"` : `a role from WAI-ARIA, or no role`);
      }
      for (const a of el.attrs) {
        const name = a.name.replace(/^(:|v-bind:)/, "");
        if (name.startsWith("aria-") && !ARIA_ATTRS.has(name)) {
          const near = closest(name, ARIA_ATTRS);
          fail("aria", `${name} isn't an ARIA attribute: the browser ignores it`, near ? near : `an attribute from WAI-ARIA`);
        }
      }

      // aria-hidden takes it away from screen readers, not from the keyboard.
      const hider = selfHidden ? el : hiddenBy;
      if (hider && focusable && !gone) {
        const what = tag === "a" ? "link" : `<${tag}>`;
        fail("aria", `${hider === el ? `aria-hidden="true" on a ${what} people can tab to` : `a ${what} inside aria-hidden="true"`}: keyboard users reach it, and a screen reader says nothing`, hider === el ? `no aria-hidden, or tabindex="-1" if it's a copy of a link that's also elsewhere` : `inert in place of aria-hidden on the <${hider.tagName}>, or tabindex="-1" on the ${what}`);
      }

      if (!selfHidden && !hiddenBy && !gone) {
        // Only a mouse can use a control the keyboard can't reach.
        if (!native && !editable && !roleAttr && !tabAttr && el.attrs.some((a) => CLICK.test(a.name)) && !["label", "body", "html", "form", "dialog", "details", "option"].includes(tag)) {
          // A click handler on a list or a box of buttons is often event delegation.
          const holdsControls = (n: Node): boolean => isElement(n) && (interactive(n) || opaque(n) || n.childNodes.some(holdsControls));
          if (!el.childNodes.some(holdsControls)) {
            fail("keyboard", `<${tag}> has a click handler, but a keyboard can't reach or press it`, `a <button type="button"> in place of the <${tag}> (s="…" styles it any way)`, "warning");
          }
        }
        if (theRole && WIDGET_ROLES.has(theRole) && !native && !editable && !tabAttr) {
          fail("keyboard", `role="${theRole}" on a <${tag}> the keyboard can't reach`, theRole === "button" || theRole === "link" ? `a real <${theRole === "button" ? 'button type="button"' : "a href"}> in place of the <${tag}>, or tabindex="0" and Enter${theRole === "button" ? " and Space" : ""} key handlers` : `tabindex="0", and key handlers for it`);
        }
        if (tabindex === 0 && !native && !editable && !roleAttr && !["pre", "dialog"].includes(tag)) {
          fail("keyboard", `tabindex="0" on a <${tag}> with no role: keyboard users land on it, and a screen reader can't say what it is`, `role="region" and aria-label="…" for a box that scrolls; a <button> for something to press; or no tabindex`, "warning");
        }
        // Generic elements can't be named: screen readers often skip the label.
        if (UNNAMED_ELEMENTS.has(tag) && !roleAttr && !tabRows.has(el) && ["aria-label", "aria-labelledby"].some((n) => hasValue(el, n))) {
          const which = attr(el, "aria-label") ? "aria-label" : "aria-labelledby";
          fail("aria", `${which} on a <${tag}> with no role: screen readers often skip it`, `text in it (s="visually-hidden" if it should only be heard), or a role that takes a name, like role="group" or role="img"`, "warning");
        }
        // Voice control users say the words they see (WCAG 2.5.3).
        const label = known("aria-label");
        if (label !== undefined && (["a", "button", "summary"].includes(tag) || ["button", "link", "checkbox", "switch", "tab", "menuitem", "option"].includes(theRole ?? ""))) {
          const seen = visibleText(el);
          const v = seen === undefined ? "" : words(seen);
          if (/\p{L}/u.test(v) && !` ${words(label)} `.includes(` ${v} `)) {
            fail("names", `aria-label="${label}" doesn't have the words on screen, "${seen!.replace(/\s+/g, " ").trim()}": voice control users say what they see, and it doesn't match`, `aria-label that starts with "${seen!.replace(/\s+/g, " ").trim()}", or no aria-label`);
          }
        }
        if (tag === "svg" && roles.includes("img") && !named(el)) {
          fail("names", `<svg role="img"> has no name: a screen reader says just "image"`, `aria-label="what it shows", or <title> as its first child`);
        }
        if (tag === "object" && !named(el)) {
          fail("names", "<object> has no text: a screen reader can't say what it shows", `text inside it, e.g. <a href="report.pdf">The report (PDF)</a>, for people who can't see it`);
        }
        if (tag === "area" && attr(el, "href") && !hasValue(el, "alt") && !hasValue(el, "aria-label")) {
          fail("names", "<area> has no alt: a screen reader reads out the link's address", `alt="where it goes"`);
        }
        const alt = tag === "img" ? known("alt")?.trim() : undefined;
        if (alt) {
          const prefix = /^(?:an? )?(image|picture|photo|photograph|graphic|icon) of\s+/i.exec(alt);
          if (/\.(jpe?g|png|gif|webp|avif|svg|bmp|tiff?|heic)$/i.test(alt) || /^(img|dsc|dscn|dcim|pxl|image|photo|screenshot|screen shot)[-_ ]?\d+$/i.test(alt)) {
            fail("names", `alt="${alt}" is a file name: a screen reader reads it out`, `alt="what the image shows", or alt="" if it's decoration`, "warning");
          } else if (/^(image|picture|photo|graphic|img|icon|spacer|placeholder)$/i.test(alt)) {
            fail("names", `alt="${alt}" doesn't say what it shows`, `alt="what the image shows", or alt="" if it's decoration`, "warning");
          } else if (prefix) {
            const rest = alt.slice(prefix[0].length);
            fail("names", `alt="${alt}" starts with "${prefix[0].trim()}": screen readers already say it's an image`, `alt="${rest[0]!.toUpperCase()}${rest.slice(1)}"`, "warning");
          }
        }
      }

      // On <style> and <script>, lang names the code's language (Vue, Svelte
      // and Astro: lang="scss", lang="ts"), not a spoken one.
      for (const name of tag === "style" || tag === "script" ? [] : ["lang", "xml:lang"]) {
        const v = known(name);
        const bad = v !== undefined ? badLang(v) : undefined;
        if (bad) fail("lang", `${name}="${v}" isn't a language code: screen readers can't pick the voice`, bad.fix ? `${name}="${bad.fix}"` : `a code like ${name}="en" or ${name}="es-ES"`);
      }
      if (tag === "meta" && known("http-equiv")?.toLowerCase() === "refresh") {
        const content = known("content") ?? "";
        const secs = Number(/^\s*(\d+)/.exec(content)?.[1] ?? 0);
        // WCAG 2.2.1 allows an instant redirect, or a limit over 20 hours.
        if (secs > 0 && secs < 72000) {
          const moves = /url\s*=/i.test(content);
          fail("timing", `the page ${moves ? "moves on" : "reloads"} after ${secs} second${secs === 1 ? "" : "s"}: people who read slowly, or with a screen reader, lose their place`, moves ? `a redirect from the server (301), or a link people choose to follow` : `no refresh, or a button that reloads what changed`);
        }
      }

      // Two navs with no names are both just "navigation" in a list of landmarks.
      const landmark = tag === "nav" || theRole === "navigation" ? "nav" : tag === "aside" || theRole === "complementary" ? "aside" : undefined;
      if (landmark && !gone) landmarks.set(landmark, [...(landmarks.get(landmark) ?? []), el]);

      // A screen reader counts a list's <li>s: anything else in it breaks the count.
      if (["ul", "ol", "menu"].includes(tag) && (!roleAttr || role === "list")) {
        for (const k of el.childNodes) {
          if (!isElement(k) || ["li", "script", "template"].includes(k.tagName) || opaque(k)) continue;
          const kr = attr(k, "role");
          if (kr && (kr.value === "listitem" || isCodeAttr(k, kr))) continue;
          diagnostics.push(soon({ rule: "lists", severity: "error", ...where(k.sourceCodeLocation?.startTag ?? k.sourceCodeLocation), message: `<${k.tagName}> directly in a <${tag}>: a screen reader counts only <li>s as items`, suggestion: `<li> around it` }));
        }
      }
      if (tag === "li" && !roleAttr) {
        const parent = el.parentNode as Node | null;
        if (parent && isElement(parent) && !["ul", "ol", "menu"].includes(parent.tagName) && !opaque(parent) && !attr(parent, "role")) {
          fail("lists", `<li> outside a list: a screen reader doesn't announce it as an item`, `<ul> or <ol> around it`);
        }
      }

      kids.forEach((k) => walk(k, hider, gone));
    };
    walk(root as Node);

    for (const [kind, els] of landmarks) {
      if (els.length < 2) continue;
      const word = kind === "nav" ? "navigation" : "complementary";
      for (const el of els) {
        if (["aria-label", "aria-labelledby", "title"].some((n) => hasValue(el, n))) continue;
        diagnostics.push({
          rule: "landmarks",
          severity: "warning",
          ...where(el.sourceCodeLocation?.startTag ?? el.sourceCodeLocation),
          message: `${els.length} <${kind}>s here, and this one has no name: a screen reader lists each as just "${word}"`,
          suggestion: kind === "nav" ? `aria-label="…", e.g. aria-label="Main" or aria-label="Breadcrumb"` : `aria-label="…", e.g. aria-label="Related posts"`,
        });
      }
    }
  };

  /**
   * ids are unique, and what points at one (label for, aria-labelledby,
   * popovertarget…) points at one that exists. In a whole page that's
   * certain; in a partial or component the id may be elsewhere, so a
   * missing one is a warning.
   */
  const checkIds = () => {
    const ids = new Map<string, Loc[]>();
    const refs: Array<{ name: string; id: string; at: Loc }> = [];
    let dynamic = false;
    let unknown = false;
    const REFS = ["for", "htmlfor", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-activedescendant", "aria-errormessage", "aria-details", "popovertarget", "commandfor", "list", "form"];
    const walk = (node: Node) => {
      if (!isElement(node)) {
        if ("childNodes" in node) node.childNodes.forEach(walk);
        return;
      }
      // A <template>'s ids are copied each time it's used.
      if (node.tagName === "template") return;
      if (opaque(node)) unknown = true;
      if (node.attrs.some((a) => a.name.startsWith("_"))) dynamic = true;
      const loc = node.sourceCodeLocation;
      const id = attr(node, "id");
      if (id) {
        if (isCodeAttr(node, id) || !id.value.trim()) dynamic = true;
        else {
          const at = loc?.attrs?.[id.name] ?? loc?.startTag ?? loc;
          ids.set(id.value, [...(ids.get(id.value) ?? []), at as Loc]);
        }
      }
      for (const name of REFS) {
        const a = attr(node, name);
        if (!a || isCodeAttr(node, a)) continue;
        // for and form on these mean something else.
        if (name === "for" && node.tagName !== "label" && node.tagName !== "output") continue;
        if (name === "form" && !["button", "input", "select", "textarea", "fieldset", "output", "object"].includes(node.tagName)) continue;
        if (name === "list" && node.tagName !== "input") continue;
        const at = (loc?.attrs?.[a.name] ?? loc?.startTag ?? loc) as Loc;
        for (const target of a.value.split(/\s+/).filter(Boolean)) refs.push({ name: a.name === "htmlfor" ? "htmlFor" : a.name, id: target, at });
      }
      node.childNodes.forEach(walk);
    };
    walk(root as Node);

    for (const [id, places] of ids) {
      if (places.length < 2) continue;
      const lines = [...new Set(places.map((p) => where(p).line).filter(Boolean))];
      diagnostics.push({
        rule: "ids",
        // In a template, the two may be in different branches of an if.
        severity: format === "html" ? "error" : "warning",
        ...where(places[1]!),
        message: `id="${id}" is used ${places.length} times${lines.length > 1 ? ` (lines ${lines.join(", ")})` : ""}: labels and aria find only the first`,
        suggestion: `a different id for each`,
      });
    }
    if (dynamic) return;
    for (const r of refs) {
      if (ids.has(r.id)) continue;
      const near = closest(r.id, ids.keys());
      diagnostics.push({
        rule: "ids",
        severity: isDocument && !unknown ? "error" : "warning",
        ...where(r.at),
        message: `${r.name}="${r.id}" — no element has id="${r.id}"${isDocument && !unknown ? "" : " in this file"}`,
        suggestion: near ? `${r.name}="${near}"` : `id="${r.id}" on the element it means`,
      });
    }
  };

  /**
   * What a whole page needs: a <title>, a <main> and an <h1>. Only for a
   * file that has the whole page, <head> to </body>: a WordPress header.php
   * has only its start. Where template code could add them (wp_head(), a
   * block, a component), Kerf can't know, and says nothing.
   */
  const checkPage = () => {
    if (!isDocument || !/<\/head>/i.test(text) || !/<\/body>/i.test(text)) return;
    const find = (n: Node, test: (e: Element) => boolean, out: Element[] = []): Element[] => {
      if (isElement(n) && test(n)) out.push(n);
      const kids = n.nodeName === "template" ? [] : "childNodes" in n ? n.childNodes : [];
      kids.forEach((k) => find(k, test, out));
      return out;
    };
    const [html] = find(root as Node, (e) => e.tagName === "html");
    const [head] = find(root as Node, (e) => e.tagName === "head");
    const [body] = find(root as Node, (e) => e.tagName === "body");
    if (!head?.sourceCodeLocation || !body?.sourceCodeLocation) return;
    // Code or a component anywhere inside could be what adds it.
    const unknown = (el: Element) => {
      const loc = el.sourceCodeLocation!;
      return isCode(loc.startOffset, loc.endOffset) || find(el, (e) => e !== el && opaque(e)).length > 0;
    };
    const page = (rule: Diagnostic["rule"], el: Element, message: string, suggestion: string, severity: Diagnostic["severity"]) =>
      diagnostics.push({ rule, severity, ...where(el.sourceCodeLocation!.startTag ?? el.sourceCodeLocation!), message, suggestion });

    if (!unknown(head) && !find(head, (e) => e.tagName === "title" && !!e.childNodes.some((t) => t.nodeName === "#text" && (t as DefaultTreeAdapterMap["textNode"]).value.trim())).length) {
      // New in 0.12.
      const at = html?.sourceCodeLocation ? html : head;
      diagnostics.push(soon({ rule: "names", severity: "error", ...where(at.sourceCodeLocation!.startTag ?? at.sourceCodeLocation!), message: "the page has no <title>: it's the first thing a screen reader says, and the name of the tab and the search result", suggestion: `<title>What this page is · Site name</title> in <head>` }));
    }
    if (!unknown(body)) {
      if (!find(body, (e) => e.tagName === "main" || attr(e, "role")?.value === "main").length) {
        page("landmarks", body, "the page has no <main>: screen reader users can't jump past the header to the content", `<main> around the page's own content, not its header and footer`, "warning");
      }
      // A page whose headings start lower already hears it from checkNames.
      if (!find(body, (e) => /^h[1-6]$/.test(e.tagName)).length) {
        page("headings", body, "the page has no <h1>: screen reader users often jump to it first, to hear what the page is", `<h1> with the page's title, and s="…" for its size`, "warning");
      }
    }
    // Tabbing back up the page, the browser scrolls the focused link to the
    // top, under a sticky header (WCAG 2.4.11). scroll-pad-t on <html> keeps
    // room for it.
    if (stickyHeaders.length && !/(^|\s)([a-z]+:)?scroll-pad-t\s/.test(`${attr(html!, "s")?.value ?? ""} `) && !/scroll-padding/.test(text)) {
      const h = stickyHeaders[0]!;
      diagnostics.push({
        rule: "focus",
        severity: "warning",
        ...where(h.sourceCodeLocation!.startTag ?? h.sourceCodeLocation!),
        message: "sticky header can cover the link or field that has keyboard focus when someone tabs back up the page",
        suggestion: `s="scroll-pad-t 64" on <html>, the header's height or a little more`,
      });
    }
  };

  /**
   * Buttons that open things without JavaScript: popovertarget opens a
   * popover, command and commandfor open and close dialogs and popovers.
   * A typo in either, or the wrong kind of target, and the button does nothing.
   */
  const checkCommands = () => {
    const byId = new Map<string, Element>();
    const buttons: Element[] = [];
    const walk = (n: Node) => {
      if (!isElement(n)) {
        if ("childNodes" in n) n.childNodes.forEach(walk);
        return;
      }
      if (n.tagName === "template") return;
      const id = attr(n, "id");
      if (id && !isCodeAttr(n, id) && !byId.has(id.value)) byId.set(id.value, n);
      if (!opaque(n) && (attr(n, "popovertarget") || attr(n, "command") || attr(n, "commandfor"))) buttons.push(n);
      n.childNodes.forEach(walk);
    };
    walk(root as Node);
    const DIALOG = ["show-modal", "close", "request-close"];
    const POPOVER = ["toggle-popover", "show-popover", "hide-popover"];
    const ACTIONS = ["toggle", "show", "hide"];
    const isPopover = (el: Element) => !!attr(el, "popover");
    const knowable = (el: Element | undefined) => !!el && !opaque(el) && !el.attrs.some((a) => a.name.startsWith("_"));

    for (const b of buttons) {
      const at = b.sourceCodeLocation?.startTag ?? b.sourceCodeLocation;
      const fail = (message: string, suggestion: string) => diagnostics.push({ rule: "commands", severity: "error", ...where(at), message, suggestion });
      const pt = attr(b, "popovertarget");
      if (pt && !isCodeAttr(b, pt)) {
        const target = byId.get(pt.value);
        if (knowable(target) && !isPopover(target!)) {
          fail(`popovertarget="${pt.value}" opens <${target!.tagName} id="${pt.value}">, which has no popover attribute: the button does nothing`, `popover on <${target!.tagName} id="${pt.value}">`);
        }
        const action = attr(b, "popovertargetaction");
        if (action && !isCodeAttr(b, action) && !ACTIONS.includes(action.value)) {
          fail(`popovertargetaction="${action.value}" isn't one: toggle, show or hide`, `popovertargetaction="${closest(action.value, ACTIONS) ?? "hide"}"`);
        }
      }
      const cmd = attr(b, "command");
      const cmdFor = attr(b, "commandfor");
      if ((cmd && isCodeAttr(b, cmd)) || (cmdFor && isCodeAttr(b, cmdFor))) continue;
      if (cmd && !cmdFor) {
        fail(`command="${cmd.value}" needs commandfor: the id of what it ${cmd.value.includes("popover") ? "opens or closes" : "acts on"}`, `commandfor="<its id>"`);
      }
      if (cmdFor && !cmd) fail(`commandfor="${cmdFor.value}" needs a command`, `command="show-modal" for a dialog, command="toggle-popover" for a popover`);
      if (!cmd || cmd.value.startsWith("--")) continue;
      if (![...DIALOG, ...POPOVER].includes(cmd.value)) {
        fail(`command="${cmd.value}" isn't one: show-modal, close or request-close (dialogs), toggle-popover, show-popover or hide-popover, or your own starting with --`, `command="${closest(cmd.value, [...DIALOG, ...POPOVER]) ?? "show-modal"}"`);
        continue;
      }
      const target = cmdFor && byId.get(cmdFor.value);
      if (!knowable(target || undefined)) continue;
      const t = target as Element;
      if (DIALOG.includes(cmd.value) && t.tagName !== "dialog") {
        fail(`command="${cmd.value}" works on a <dialog>, and #${cmdFor!.value} is a <${t.tagName}>`, isPopover(t) ? `command="${cmd.value === "show-modal" ? "show-popover" : "hide-popover"}"` : `<dialog id="${cmdFor!.value}">`);
      } else if (POPOVER.includes(cmd.value) && !isPopover(t)) {
        fail(`command="${cmd.value}" works on a popover, and <${t.tagName} id="${cmdFor!.value}"> has no popover attribute`, t.tagName === "dialog" ? `command="${cmd.value === "hide-popover" ? "close" : "show-modal"}"` : `popover on <${t.tagName} id="${cmdFor!.value}">`);
      }
    }
  };

  visit(root as Node, start);
  checkFields();
  checkNames();
  checkAria();
  checkMenus();
  checkIds();
  checkCommands();
  checkPage();

  // A strip that drifts for more than 5 seconds needs a pause anyone can
  // reach (WCAG 2.2.2): pointing at it or tabbing into it isn't open to
  // everyone (touch, screen readers), and less motion is a setting few know.
  if (driftAt && !driftPause) {
    diagnostics.push({
      rule: "timing",
      severity: "warning",
      ...where(driftAt),
      message: DRIFT_UNPAUSED,
      suggestion: `<label><input type="checkbox" s="drift-pause"> Pause the moving strip</label> near it`,
    });
  }

  // A whole page with tabs loads kerf.js, or its tabs never work. A module
  // script may import it (Vite, a bundler), so a page with one is left alone.
  if (usesTabs && isDocument && format === "html") {
    const scripts: Element[] = [];
    const find = (n: Node) => {
      if (isElement(n) && n.tagName === "script") scripts.push(n);
      if ("childNodes" in n) n.childNodes.forEach(find);
    };
    find(root as Node);
    const loads = scripts.some((s) => /(^|\/)kerf\.js(\?|#|$)/.test(attr(s, "src")?.value ?? "") || attr(s, "type")?.value === "module");
    if (!loads) {
      diagnostics.push({
        rule: "tabs",
        severity: "error",
        ...where(0),
        message: "this page has tabs but doesn't load kerf.js: without it the buttons stay hidden and every panel shows",
        suggestion: `<script src="/kerf.js" defer></script> in the <head>`,
      });
    }
  }

  // WordPress block markup keeps a block's settings in a comment, and the
  // classes of blocks without an element of their own (a post title, a
  // navigation) can only go there: <!-- wp:post-title {"className":"k-text-2xl"} /-->.
  const blockClasses: Array<[number, number]> = [];
  if (format !== "jsx") {
    for (const c of source.matchAll(/<!--\s*wp:[a-z0-9/-]+\s+(\{[\s\S]*?\})\s*\/?-->/g)) {
      for (const v of c[1]!.matchAll(/"className"\s*:\s*"([^"]*)"/g)) {
        const start = c.index! + c[0].indexOf(c[1]!) + v.index! + v[0].indexOf(v[1]!, v[0].indexOf(":"));
        blockClasses.push([start, start + v[1]!.length]);
      }
    }
  }
  // k- classes written in template code (a PHP variable, a JSX condition, a
  // Vue :class) or in a block's settings: checked and included in the CSS,
  // without the contrast check, since what they end up on is only known at
  // runtime.
  for (const [s, e] of [...masked.code, ...blockClasses]) {
    for (const m of source.slice(s, e).matchAll(CODE_CLASS)) {
      report(useClassName(m[0], sys, usage), s + m.index!);
    }
  }
  // A k- name put together at runtime ("k-text-" + status, `k-text-${s}`,
  // class="k-text-<?= $s ?>") is never seen whole, so its CSS isn't written.
  const codeStarts = new Set(masked.code.map(([s]) => s));
  const built = new Set<number>();
  for (const m of source.matchAll(BUILT_CLASS)) {
    const end = m.index! + m[0].length;
    const inCode = isCode(m.index!, end);
    if (inCode ? !BUILT_AFTER.test(source.slice(end, end + 4)) : !codeStarts.has(end)) continue;
    if (built.has(m.index!)) continue;
    built.add(m.index!);
    diagnostics.push({
      rule: "classes",
      severity: "warning",
      ...where(m.index!),
      message: `"${m[0]}…" is a class name made at runtime: Kerf only sees whole names, so the CSS for the ones it can become isn't written`,
      suggestion: `keep: ["${m[0]}…", …] in kerf.config.js, naming each class it can become`,
    });
  }

  for (const e of parseErrors) {
    const said = PARSE_ERRORS[e.code];
    // Only codes Kerf explains: the rest are rare or about characters, not markup.
    if (!said) continue;
    diagnostics.push({ rule: "html", severity: "warning", ...where(e.startOffset), message: said[0], suggestion: said[1] });
  }
  if (format === "html") diagnostics.push(...checkTags(root as Node, text, where));

  if (options.sourceAttrs && SOURCE_FORMATS.has(format)) {
    const tagSource = (n: Element) => {
      const t = n.sourceCodeLocation?.startTag;
      return t ? source.slice(t.startOffset, t.endOffset) : "";
    };
    const mark = (n: Node) => {
      if (isElement(n)) {
        // The head isn't on screen.
        if (["head", "script", "style", "template"].includes(n.tagName)) return;
        const tag = n.sourceCodeLocation?.startTag;
        const raw = tagSource(n);
        // Elements of the page as written: not components (<Card>), not
        // tags code writes, and not ones that already say where they're from.
        if (tag && n.tagName !== "html" && /^<[a-z]/.test(raw) && !isCode(tag.startOffset, tag.endOffset) && !attr(n, "data-kerf-src")) {
          const at = where(tag.startOffset);
          if (at.line) {
            const end = tag.startOffset + 1 + n.tagName.length;
            edits.push({ start: end, end, text: ` data-kerf-src="${escapeAttr(`${at.file}:${at.line}`)}"` });
          }
        }
      }
      // SVG's and MathML's insides are one picture or formula.
      if (isElement(n) && (n.tagName === "svg" || n.tagName === "math")) return;
      if ("childNodes" in n) (n as { childNodes: Node[] }).childNodes.forEach(mark);
    };
    mark(root as Node);
  }

  // kerf-ignore="contrast: reason": the checks it names are left out for the
  // element and what's in it, and kept on record instead.
  const ignores: Array<{ start: number; end: number; rules: Set<string>; entry: Ignored }> = [];
  const findIgnores = (n: Node) => {
    if (isElement(n)) {
      const a = attr(n, IGNORE_ATTR);
      const loc = n.sourceCodeLocation;
      const aLoc = loc?.attrs?.[IGNORE_ATTR];
      if (a && loc && aLoc && !isCodeAttr(n, a)) {
        const at = where(aLoc.startOffset);
        const parsed = parseIgnore(a.value);
        if ("problem" in parsed) {
          diagnostics.push({ rule: "syntax", severity: "warning", ...at, message: `kerf-ignore="${a.value}" ${parsed.problem}`, suggestion: IGNORE_EXAMPLE });
        } else {
          const entry: Ignored = { file: at.file, line: at.line, rules: parsed.rules, reason: parsed.reason, count: 0 };
          ignores.push({ start: loc.startOffset, end: loc.endOffset, rules: new Set(parsed.rules), entry });
        }
        // Studio reads it in the page; a normal build leaves it out.
        if (!options.sourceAttrs) {
          let s = aLoc.startOffset;
          while (s > 0 && /\s/.test(source[s - 1]!)) s--;
          edits.push({ start: s, end: aLoc.endOffset, text: "" });
        }
      }
    }
    const kids = n.nodeName === "template" && "content" in n ? (n as DefaultTreeAdapterMap["template"]).content.childNodes : "childNodes" in n ? n.childNodes : [];
    kids.forEach(findIgnores);
  };
  findIgnores(root as Node);

  let html = source;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    html = html.slice(0, e.start) + e.text + html.slice(e.end);
  }
  // Before 0.12, template code anywhere in a tag hid the element (and, from
  // the name and heading checks, what's in it). Errors Kerf finds there now
  // are new, so they're warnings until STRICT_FROM.
  const wasHidden: Array<[number, number, boolean]> = [];
  const findHidden = (n: Node) => {
    if (isElement(n)) {
      const loc = n.sourceCodeLocation;
      const tag = loc?.startTag;
      if (loc && tag && isCode(tag.startOffset, tag.endOffset) && !opaque(n)) {
        wasHidden.push([tag.startOffset, tag.endOffset, false], [loc.startOffset, loc.endOffset, true]);
      }
    }
    const kids = n.nodeName === "template" && "content" in n ? (n as DefaultTreeAdapterMap["template"]).content.childNodes : "childNodes" in n ? n.childNodes : [];
    kids.forEach(findHidden);
  };
  if (masked.code.length) findHidden(root as Node);

  // CSS in the page, <style> blocks and style="", is checked as a .css file
  // is (new in 0.16: anything that would be an error is a warning until 0.17).
  // JSX writes style={{…}}, an object: that's code, not CSS.
  const inlineCss = (css: string, at: number, attribute: boolean) => {
    const starts = [0];
    for (let i = 0; i < css.length; i++) if (css[i] === "\n") starts.push(i + 1);
    // An attribute's declarations go in a rule of their own ("x{" adds no line).
    for (const d of checkStylesheet(attribute ? `x{${css}}` : css, file, sys, sys.css)) {
      const offset = at + (starts[(d.line ?? 1) - 1] ?? 0);
      const placed = { ...d, ...where(offset) };
      diagnostics.push(placed.severity === "error" ? { ...placed, severity: "warning", becomesError: "0.17" } : placed);
    }
    cssVars(css).forEach((v) => usage.vars.add(v));
  };
  const findCss = (n: Node) => {
    if (!isElement(n)) {
      if ("childNodes" in n) n.childNodes.forEach(findCss);
      return;
    }
    const loc = n.sourceCodeLocation;
    if (n.tagName === "style" && loc?.startTag && loc.endTag) {
      const [s, e] = [loc.startTag.endOffset, loc.endTag.startOffset];
      if (!isCode(s, e)) inlineCss(text.slice(s, e), s, false);
    }
    const style = format === "jsx" ? undefined : attr(n, "style");
    const sLoc = loc?.attrs?.style;
    if (style && style.name === "style" && sLoc && !isCodeAttr(n, style) && style.value.trim()) {
      const open = text.indexOf(style.value, sLoc.startOffset);
      if (open >= 0) inlineCss(style.value, open, true);
    }
    const kids = n.tagName === "template" && "content" in n ? (n as DefaultTreeAdapterMap["template"]).content.childNodes : n.childNodes;
    kids.forEach(findCss);
  };
  findCss(root as Node);

  const INSIDE: ReadonlySet<Diagnostic["rule"]> = new Set(["names", "media", "links", "keyboard", "headings", "tables", "dialogs", "lang", "zoom"]);
  const kept: Array<Diagnostic & { offset?: number }> = [];
  for (const d of diagnostics as Array<Diagnostic & { offset?: number }>) {
    const by = d.offset === undefined ? undefined : ignores.find((i) => d.offset! >= i.start && d.offset! < i.end && i.rules.has(d.rule));
    if (by) by.entry.count++;
    else kept.push(d);
  }
  for (const i of ignores) {
    if (i.entry.count) continue;
    kept.push({
      rule: "syntax",
      severity: "warning",
      file: i.entry.file,
      line: i.entry.line,
      message: `kerf-ignore="${i.entry.rules.join(", ")}: …" ignores nothing here: no ${i.entry.rules.join(" or ")} problem is left to ignore`,
      suggestion: "remove the kerf-ignore",
    });
  }
  const out = kept.map(({ offset, ...d }) => {
    if (d.severity !== "error" || offset === undefined) return d;
    const hit = wasHidden.some(([s, e, whole]) => offset >= s && offset < e && (INSIDE.has(d.rule) || (!whole && d.rule === "tap-target")));
    return hit ? soon(d) : d;
  });
  return { html, diagnostics: out, ignored: ignores.map((i) => i.entry) };
}

/**
 * Add classes to an existing class attribute, as written in the source:
 *   class="a"            -> class="a k-x"            (template code inside is kept)
 *   class=a              -> class="a k-x"
 *   className={expr}     -> className={["k-x", expr].filter(Boolean).join(" ")}
 */
export function mergeClassAttr(raw: string, added: string[], format: Format): string | undefined {
  const eq = raw.indexOf("=");
  if (eq === -1) return `${raw}="${added.join(" ")}"`;
  const name = raw.slice(0, eq).trimEnd();
  const value = raw.slice(eq + 1).trim();
  const q = value[0];
  if ((q === '"' || q === "'") && value.endsWith(q)) {
    const inner = value.slice(1, -1);
    const sep = inner.trim() ? (/\s$/.test(inner) ? "" : " ") : "";
    return `${name}=${q}${inner.trim() ? inner : ""}${sep}${added.join(" ")}${q}`;
  }
  if (q === "{" && BRACE_ATTRS.has(format)) {
    const expr = value.slice(1, -1).trim();
    return `${name}={[${JSON.stringify(added.join(" "))}, ${expr}].filter(Boolean).join(" ")}`;
  }
  return `${name}="${value} ${added.join(" ")}"`;
}

/** Every bit of text inside an element, children included. */
function allText(n: Node): string {
  if (n.nodeName === "#text") return (n as { value?: string }).value ?? "";
  return "childNodes" in n ? (n as { childNodes: Node[] }).childNodes.map(allText).join("") : "";
}

/** Formats whose pages Studio audits in the browser: what --live adds its script to. */
const SOURCE_FORMATS: ReadonlySet<Format> = new Set(["html", "php", "blade", "edge", "twig", "erb", "handlebars"]);

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * parse5's error codes (the HTML standard's parse errors) that point at a
 * mistake in the markup, with what to write instead. The browser repairs
 * each one its own way, which may not be what you meant.
 */
const PARSE_ERRORS: Record<string, [message: string, suggestion: string]> = {
  "missing-doctype": ["the page has no <!doctype html>: browsers lay it out in quirks mode, the 1990s rules", "<!doctype html> as the first line"],
  "non-void-html-element-start-tag-with-trailing-solidus": ["\"/>\" doesn't close an HTML element: everything after it ends up inside", "an end tag (<div></div>), since only void elements like <img> and <br> stand alone"],
  "duplicate-attribute": ["the same attribute twice in one tag: the browser keeps the first and ignores the rest", "one of them, with the value you meant"],
  "missing-whitespace-between-attributes": ["two attributes with no space between them", "a space between them"],
  "unexpected-character-in-attribute-name": ["a quote or < in an attribute's name: usually a quote missing or one too many", "check the quotes in this tag"],
  "unexpected-equals-sign-before-attribute-name": ["an = where an attribute name should be", "the attribute's name before the ="],
  "unexpected-character-in-unquoted-attribute-value": ["a quote, = or < in an attribute value without quotes", "quotes around the value"],
  "missing-attribute-value": ["an attribute with = and no value", "a value after the =, or no ="],
  "end-tag-with-attributes": ["attributes on an end tag: the browser ignores them", "the attributes on the start tag"],
  "end-tag-with-trailing-solidus": ["\"/>\" on an end tag", "</tag> without the /"],
  "eof-in-tag": ["the file ends inside a tag", "a > to close the tag"],
  "eof-in-comment": ["a comment that never ends: everything after <!-- is hidden", "--> to end the comment"],
  "abrupt-closing-of-empty-comment": ["<!--> and <!---> end the comment at once", "<!-- text -->"],
  "nested-comment": ["<!-- inside a comment: the comment ends at the first -->", "one comment, or two after each other"],
  "misplaced-doctype": ["a <!doctype> that isn't at the start: the browser ignores it", "one <!doctype html>, as the first line"],
  "disallowed-content-in-noscript-in-head": ["something other than <link>, <meta> or <style> in a <noscript> in <head>", "only <link>, <meta> and <style>, or the <noscript> in <body>"],
  "nested-noscript-in-head": ["a <noscript> inside a <noscript>", "one <noscript>"],
  "eof-in-element-that-can-contain-only-text": ["the file ends inside a <script>, <style>, <textarea> or <title>", "its end tag"],
  "missing-semicolon-after-character-reference": ["a character reference without its ;", "the ; (&copy; not &copy)"],
  "unknown-named-character-reference": ["an &…; the browser doesn't know: it shows as written", "the character itself, or &amp; for an &"],
};

/** End tags HTML lets you leave out: the next tag or the parent's end closes them. */
const OPTIONAL_END = new Set(["html", "head", "body", "p", "li", "dt", "dd", "rt", "rp", "optgroup", "option", "colgroup", "caption", "thead", "tbody", "tfoot", "tr", "td", "th"]);
/** Elements whose content is text up to their own end tag. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"]);
const HTML_NS = "http://www.w3.org/1999/xhtml";

/**
 * End tags that don't match: parse5 builds the tree the browser would, but
 * reports few of the repairs. Its source locations show them: an element
 * with a start tag and no end tag was closed by something else, and an end
 * tag no element claims was dropped (or, for </p>, given an empty <p>).
 */
function checkTags(root: Node, text: string, where: (at: number) => { file: string; line?: number; offset?: number }): Diagnostic[] {
  const out: Diagnostic[] = [];
  const claimed = new Set<number>();
  const skip: Array<[number, number]> = [];
  const walk = (n: Node) => {
    if (n.nodeName === "#comment") {
      const loc = (n as { sourceCodeLocation?: { startOffset: number; endOffset: number } }).sourceCodeLocation;
      if (loc) skip.push([loc.startOffset, loc.endOffset]);
    }
    if (isElement(n)) {
      const loc = n.sourceCodeLocation;
      const foreign = n.namespaceURI !== HTML_NS;
      if (loc?.startTag) skip.push([loc.startTag.startOffset, loc.startTag.endOffset]);
      if (loc?.endTag) claimed.add(loc.endTag.startOffset);
      if (loc && RAW_TEXT.has(n.tagName) && loc.startTag) skip.push([loc.startTag.endOffset, loc.endTag?.startOffset ?? loc.endOffset]);
      if (!foreign && loc && !VOID.has(n.tagName)) {
        const raw = loc.startTag ? text.slice(loc.startTag.startOffset, loc.startTag.endOffset) : "";
        if (loc.startTag && !loc.endTag && !OPTIONAL_END.has(n.tagName) && !raw.endsWith("/>")) {
          out.push({
            rule: "html",
            severity: "warning",
            ...where(loc.startTag.startOffset),
            message: `<${n.tagName}> isn't closed: the browser closes it where it decides, which may not be where you meant`,
            suggestion: `</${n.tagName}> where it ends`,
          });
        }
      }
    }
    const kids = n.nodeName === "template" && "content" in n ? (n as DefaultTreeAdapterMap["template"]).content.childNodes : "childNodes" in n ? (n as { childNodes: Node[] }).childNodes : [];
    kids.forEach(walk);
  };
  walk(root);
  // End tags no element claims: the browser dropped them.
  for (const m of text.matchAll(/<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/g)) {
    const at = m.index!;
    if (claimed.has(at) || skip.some(([s, e]) => at >= s && at < e)) continue;
    const name = m[1]!.toLowerCase();
    if (name === "p") {
      out.push({
        rule: "html",
        severity: "warning",
        ...where(at),
        message: "</p> with no paragraph open (a <div>, list or heading inside a <p> closes it): the browser adds an empty one here",
        suggestion: "a <div> instead of the <p>, or the </p> removed",
      });
      continue;
    }
    // Other optional and void end tags (</li>, </br>): the browser copes.
    if (OPTIONAL_END.has(name) || VOID.has(name)) continue;
    out.push({
      rule: "html",
      severity: "warning",
      ...where(at),
      message: `</${name}> doesn't close anything open here: the browser ignores it, so the elements around it may not end where you meant`,
      suggestion: `remove it, or add the <${name}> it belongs to`,
    });
  }
  return out;
}
