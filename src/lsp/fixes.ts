import type { Diagnostic } from "../diagnostics.js";
import { sValuesIn, type SValue } from "./words.js";

/**
 * Diagnostics carry a line, not a column. On that line, find the words the
 * message is about, so the editor underlines them, and turn the suggestion
 * into edits where it says exactly what to write instead.
 */

export interface Fix {
  title: string;
  /** Columns in the line, and what goes there. */
  start: number;
  end: number;
  text: string;
}

export interface Located {
  /** Columns in the line to underline. */
  start: number;
  end: number;
  /** Best first. */
  fixes: Fix[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The s= words a message quotes: `unknown "pdd"`, `pad 13 — …`, `align "top" — …` (written "align top"). */
function quoted(message: string): { literal: string; prop?: string } | undefined {
  const unknown = /^unknown "([^"]+)"/.exec(message);
  if (unknown) return { literal: unknown[1]! };
  const dash = message.indexOf(" — ");
  if (dash === -1) return undefined;
  const head = message.slice(0, dash);
  const propValue = /^(\S+) "([^"]*)"$/.exec(head);
  if (propValue) return { literal: `${propValue[1]} ${propValue[2]}`, prop: propValue[1] };
  return { literal: head };
}

/** Is this an s= item (words, numbers, prefixes)? Not prose like "use a palette role". */
const isWords = (s: string) => /^[a-z0-9][a-z0-9:\-]*( [a-z0-9][a-z0-9:\-]*)?$/i.test(s) && !/\b(or|and|try|use)\b/.test(s);

function replacements(literal: string, prop: string | undefined, suggestion: string | undefined): string[] {
  if (!suggestion) return [];
  const options = suggestion.replace(/^nearest: /, "").split(" or ");
  return options.flatMap((o) => {
    // pad 13 → nearest 12 or 16: the number changes, the prop stays.
    if (/^\d+$/.test(o) && /\d+$/.test(literal)) return [literal.replace(/\d+$/, o)];
    // align "top" → start: the value changes.
    if (prop && /^[a-z-]+$/.test(o)) return [`${prop} ${o}`];
    return isWords(o) ? [o] : [];
  });
}

/** Find a whole item (`literal`, or any token matching `pattern`) in the line's s= values. */
function findIn(line: string, literal: string | RegExp): { start: number; end: number } | undefined {
  const re = typeof literal === "string" ? new RegExp(`(?<!\\S)${escape(literal)}(?!\\S)`) : literal;
  for (const s of sValuesIn(line)) {
    const m = re.exec(s.value);
    if (m) return { start: s.start + m.index, end: s.start + m.index + m[0].length };
  }
  return undefined;
}

/**
 * Fixes that are an attribute, not s= words:
 *   for="emial" — no element has id…   → for="email"
 *   tabindex="2" moves it ahead…        → tabindex="0"
 *   user-scalable=no stops…             → content="width=device-width, initial-scale=1"
 *   <input type="email"> has no autocomplete → add autocomplete="email" to the tag
 */
function attributeFix(line: string, d: Pick<Diagnostic, "message" | "suggestion">): Located | undefined {
  const to = d.suggestion && /^([a-zA-Z-]+)="([^"]*)"/.exec(d.suggestion);
  if (!to) return undefined;
  const name = to[1]!;
  const text = to[0];
  // The attribute is on the line already: change its value.
  const own = /^([a-zA-Z-]+)="([^"]*)"/.exec(d.message);
  const zoom = /^(user-scalable|maximum-scale)=/.test(d.message) && name === "content";
  if ((own && own[1]!.toLowerCase() === name.toLowerCase()) || zoom) {
    const re = own && !zoom ? new RegExp(`(?<![\\w-])${escape(own[1]!)}\\s*=\\s*"${escape(own[2]!)}"`, "i") : new RegExp(`(?<![\\w-])${escape(name)}\\s*=\\s*"[^"]*"`, "i");
    const m = re.exec(line);
    if (!m) return undefined;
    const at = { start: m.index, end: m.index + m[0].length };
    return { ...at, fixes: [{ title: `Change to ${text}`, ...at, text }] };
  }
  // A missing attribute: added after the tag's name.
  const tag = /^<([a-z][a-z0-9-]*)[ >]/.exec(d.message);
  if (tag && / has no autocomplete/.test(d.message)) {
    const m = new RegExp(`<${tag[1]}(?![\\w-])`, "i").exec(line);
    if (!m) return undefined;
    const close = line.indexOf(">", m.index);
    const end = m.index + m[0].length;
    return { start: m.index, end: close === -1 ? line.length : close + 1, fixes: [{ title: `Add ${text}`, start: end, end, text: ` ${text}` }] };
  }
  return undefined;
}

const change = (at: { start: number; end: number }, text: string): Fix => ({ title: `Change to ${text}`, ...at, text });
const add = (s: SValue, word: string): Fix => {
  const end = s.start + s.value.trimEnd().length;
  return { title: `Add ${word}`, start: end, end, text: s.value.trim() ? ` ${word}` : word };
};

export function locate(line: string, d: Pick<Diagnostic, "message" | "suggestion">): Located {
  const attrs = attributeFix(line, d);
  if (attrs) return attrs;
  const q = quoted(d.message);
  const at = q && findIn(line, q.literal);
  if (q && at) return { ...at, fixes: replacements(q.literal, q.prop, d.suggestion).map((r) => change(at, r)) };

  // gap 24 with stack 16 → stack 24: the gap goes, the stack takes its value.
  const gap = /^((?:\S+:)?gap \d+) with ((?:\S+:)?(?:stack|row) \d+) — /.exec(d.message);
  if (gap && d.suggestion && isWords(d.suggestion)) {
    const token = (w: string) => new RegExp(`(?<!\\S)${escape(w)}(?!\\S)`);
    for (const s of sValuesIn(line)) {
      const g = token(gap[1]!).exec(s.value);
      if (!g || !token(gap[2]!).test(s.value)) continue;
      const text = s.value.replace(token(gap[1]!), "").replace(token(gap[2]!), d.suggestion).replace(/\s+/g, " ").trim();
      const fix = { title: `Change to ${d.suggestion}`, start: s.start, end: s.start + s.value.length, text };
      return { start: s.start + g.index, end: s.start + g.index + g[0].length, fixes: [fix] };
    }
  }

  // unknown breakpoint "mdd" → md:row: the token with that prefix.
  const bp = /^unknown breakpoint "([^"]+)"/.exec(d.message);
  const token = bp && findIn(line, new RegExp(`(?<!\\S)${escape(bp[1]!)}:\\S*`));
  if (token) return { ...token, fixes: d.suggestion && isWords(d.suggestion) ? [change(token, d.suggestion)] : [] };

  // Contrast: "fg:text-muted on bg:accent …" → "on-accent". When the text
  // colour is written on this element, swap it; when it's inherited, add it.
  const state = /^(hover|current): /.exec(d.message)?.[1];
  const pair = /^(?:(?:hover|current): )?fg:(\S+) on bg:\S+/.exec(d.message);
  // A role, or (from Kerf before 0.7.2) the same with fg: in front.
  const to = d.suggestion && /^(?:hover:|current:|fg:)?(\S+)$/.exec(d.suggestion);
  if (pair && to) {
    const word = (role: string) => (state ? `${state}:${role}` : role);
    const own = findIn(line, word(pair[1]!));
    if (own) return { ...own, fixes: [change(own, word(to[1]!))] };
    const values = sValuesIn(line);
    if (values.length === 1) {
      const s = values[0]!;
      return { start: s.start, end: s.start + s.value.length, fixes: [add(s, word(to[1]!))] };
    }
  }

  // Otherwise the s= value, if the line has one, or the line's text.
  const s = sValuesIn(line)[0];
  if (s && s.value.trim()) return { start: s.start, end: s.start + s.value.length, fixes: [] };
  const start = line.search(/\S/);
  return start === -1 ? { start: 0, end: 0, fixes: [] } : { start, end: line.trimEnd().length, fixes: [] };
}
