/**
 * This Kerf's version, put in at build time (tsup and the standalone binary
 * define __KERF_VERSION__; the tests define it from package.json). Unknown
 * when running from source without that: version checks are skipped then.
 */
declare const __KERF_VERSION__: string | undefined;
export const KERF_VERSION: string | undefined = typeof __KERF_VERSION__ === "string" ? __KERF_VERSION__ : undefined;

type V = [number, number, number];

function parse(v: string): V | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

function cmp(a: V, b: V): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

type Test = (v: V) => boolean;

/** One comparator: "^0.17.0", "~1.2.0", ">=0.17.0", "<1.0.0", "0.17.x", "0.17", "*". */
function comparator(c: string): Test | undefined {
  if (c === "*" || c === "x") return () => true;
  const m = /^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/.exec(c);
  if (!m) return undefined;
  const op = m[1] ?? "";
  const wild = (p: string | undefined) => p === undefined || p === "x" || p === "*";
  const major = Number(m[2]);
  const minor = wild(m[3]) ? undefined : Number(m[3]);
  const patch = wild(m[4]) ? undefined : Number(m[4]);
  const low: V = [major, minor ?? 0, patch ?? 0];
  // The first version past a partial one: 0.17 → 0.18.0, 1 → 2.0.0.
  const next: V = minor === undefined ? [major + 1, 0, 0] : [major, minor + 1, 0];
  switch (op) {
    case "^": {
      // npm's caret: the left-most non-zero part stays the same.
      const high: V = major > 0 || minor === undefined ? [major + 1, 0, 0] : minor > 0 || patch === undefined ? [0, minor + 1, 0] : [0, 0, patch + 1];
      return (v) => cmp(v, low) >= 0 && cmp(v, high) < 0;
    }
    case "~":
      return (v) => cmp(v, low) >= 0 && cmp(v, next) < 0;
    case ">=":
      return (v) => cmp(v, low) >= 0;
    case ">":
      return patch === undefined ? (v) => cmp(v, next) >= 0 : (v) => cmp(v, low) > 0;
    case "<=":
      return patch === undefined ? (v) => cmp(v, next) < 0 : (v) => cmp(v, low) <= 0;
    case "<":
      return (v) => cmp(v, low) < 0;
    default:
      return patch === undefined ? (v) => cmp(v, low) >= 0 && cmp(v, next) < 0 : (v) => cmp(v, low) === 0;
  }
}

/**
 * Whether a version is in a range, npm style: comparators joined by spaces
 * must all hold, alternatives are joined by "||". Undefined when the range
 * can't be read.
 */
export function satisfies(version: string, range: string): boolean | undefined {
  const v = parse(version);
  if (!v || !range.trim()) return undefined;
  let any = false;
  for (const alt of range.split("||")) {
    // ">= 0.17.0" is read like ">=0.17.0".
    const parts = alt.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1").split(/\s+/).filter(Boolean);
    if (!parts.length) return undefined;
    const tests = parts.map(comparator);
    if (tests.some((t) => !t)) return undefined;
    if (tests.every((t) => t!(v))) any = true;
  }
  return any;
}
