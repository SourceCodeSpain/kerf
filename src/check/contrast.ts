import { STEPS, contrastRatio } from "../color/index.js";
import { formatRatio, type Diagnostic } from "../diagnostics.js";
import {
  MODES,
  isHex,
  mirrorRef,
  resolveColor,
  shiftRef,
  type Mode,
  type ResolvedColor,
  type Theme,
} from "../theme/index.js";

export type ContrastLevel = "AA" | "AAA";

export interface ContrastOptions {
  level?: ContrastLevel;
  /** Large text (≥24px, or ≥18.66px bold) has lower thresholds. */
  large?: boolean;
}

/** WCAG 2.x minimum ratio for text. */
export function requiredRatio({ level = "AA", large = false }: ContrastOptions = {}): number {
  if (level === "AAA") return large ? 4.5 : 7;
  return large ? 3 : 4.5;
}

export interface ContrastResult {
  mode: Mode;
  fg: ResolvedColor;
  bg: ResolvedColor;
  ratio: number;
  required: number;
  pass: boolean;
}

/** Contrast of one fg/bg role pair in both modes. */
export function checkContrast(
  fgRole: string,
  bgRole: string,
  theme: Theme,
  options: ContrastOptions = {},
): ContrastResult[] {
  const fg = theme.roles[fgRole];
  const bg = theme.roles[bgRole];
  if (!fg) throw new Error(`unknown colour role "${fgRole}"`);
  if (!bg) throw new Error(`unknown colour role "${bgRole}"`);
  const required = requiredRatio(options);
  return MODES.map((mode) => {
    const ratio = contrastRatio(fg[mode].oklch, bg[mode].oklch);
    return { mode, fg: fg[mode], bg: bg[mode], ratio, required, pass: ratio >= required };
  });
}

/**
 * A foreground role that passes on `bgRole` in every mode, for usage errors
 * ("try fg:on-accent"). Prefers `on-<bg>`, then text roles, then anything,
 * each in config order.
 */
export function suggestFgRole(
  bgRole: string,
  theme: Theme,
  options: ContrastOptions = {},
  exclude: string[] = [],
): string | undefined {
  const names = Object.keys(theme.roles).filter((n) => n !== bgRole && !exclude.includes(n));
  const rank = (n: string) => (n === `on-${bgRole}` ? 0 : n.startsWith("text") ? 1 : 2);
  return names
    .sort((a, b) => rank(a) - rank(b))
    .find((n) => checkContrast(n, bgRole, theme, options).every((r) => r.pass));
}

/**
 * Nearest palette step to `ref` (by step distance) for which `passes`
 * holds. Undefined for keywords or when no step passes.
 */
function nearestStep(ref: string, palettes: Theme["palettes"], passes: (ref: string) => boolean) {
  if (isHex(ref)) {
    // An exact colour: the nearest darker or lighter version that passes.
    for (let d = 1; d <= 12; d++) {
      for (const delta of [d, -d]) {
        const c = shiftRef(ref, delta * 0.5);
        if (c && passes(c)) return c;
      }
    }
    return undefined;
  }
  const m = /^(.+)\.(\d+)$/.exec(ref);
  if (!m) return undefined;
  const [, name, stepText] = m as unknown as [string, string, string];
  if (!palettes[name]) return undefined;
  const from = (STEPS as readonly number[]).indexOf(Number(stepText));
  let best: { ref: string; d: number } | undefined;
  STEPS.forEach((s, i) => {
    const candidate = `${name}.${s}`;
    const d = Math.abs(i - from);
    if ((!best || d < best.d) && passes(candidate)) best = { ref: candidate, d };
  });
  return best?.ref;
}

/**
 * A new config value for `role` that makes it reach `required` against
 * `against` in every mode. A single reference stays single (its mirror
 * must pass in dark too); a { light, dark } pair is fixed per mode.
 * Returns the value as it would be written in kerf.config.js.
 */
export function suggestRoleValue(
  role: string,
  against: Record<Mode, ResolvedColor>,
  theme: Theme,
  required: number,
): string | undefined {
  const value = theme.values[role];
  const ok = (ref: string, mode: Mode) =>
    contrastRatio(resolveColor(ref, theme.palettes).oklch, against[mode].oklch) >= required;

  if (typeof value === "string") {
    const ref = nearestStep(value.trim(), theme.palettes, (r) => ok(r, "light") && ok(mirrorRef(r), "dark"));
    return ref && `"${role}": "${ref}"`;
  }
  if (!value) return undefined;
  const fixed = { ...value };
  for (const mode of MODES) {
    if (ok(value[mode], mode)) continue;
    const ref = nearestStep(value[mode].trim(), theme.palettes, (r) => ok(r, mode));
    if (!ref) return undefined;
    fixed[mode] = ref;
  }
  return `"${role}": { light: "${fixed.light}", dark: "${fixed.dark}" }`;
}

/**
 * The pairs a theme implies on its own, checked by `kerf check` before any
 * markup exists: `on-X` on `X` (and `on-X-muted` on `X` when there's no
 * `X-muted`), and every `text*` role on every `surface*` role.
 */
export function impliedPairs(theme: Theme): Array<[fg: string, bg: string]> {
  const names = Object.keys(theme.roles);
  const pairs: Array<[string, string]> = [];
  for (const n of names) {
    if (!n.startsWith("on-")) continue;
    // on-deep pairs with deep; on-deep-muted too, when there's no deep-muted.
    let base = n.slice(3);
    while (!names.includes(base) && base.includes("-")) base = base.slice(0, base.lastIndexOf("-"));
    if (names.includes(base)) pairs.push([n, base]);
  }
  const surfaces = names.filter((n) => n.startsWith("surface"));
  for (const t of names.filter((n) => n.startsWith("text"))) {
    for (const s of surfaces) pairs.push([t, s]);
  }
  return pairs;
}

/**
 * Config-level contrast check: one diagnostic per failing pair, naming the
 * modes that fail. The fix changes the foreground role, or the background
 * when the foreground is a keyword like white.
 */
export function checkThemeContrast(
  theme: Theme,
  options: ContrastOptions & { file?: string } = {},
): Diagnostic[] {
  const out: Diagnostic[] = [];
  // Text pairs at the text level; border-* roles (field edges) at the 3:1
  // non-text level of WCAG 1.4.11, whatever the text level. So is the focus
  // role, which draws the focus ring.
  const surfaces = Object.keys(theme.roles).filter((n) => n.startsWith("surface"));
  const edges = Object.keys(theme.roles).filter((n) => n.startsWith("border-") || n === "focus");
  const pairs: Array<[string, string, ContrastOptions]> = [
    ...impliedPairs(theme).map(([f, b]): [string, string, ContrastOptions] => [f, b, options]),
    ...edges.flatMap((e) => surfaces.map((s): [string, string, ContrastOptions] => [e, s, { level: "AA", large: true }])),
  ];
  for (const [fgRole, bgRole, opts] of pairs) {
    const failing = checkContrast(fgRole, bgRole, theme, opts).filter((r) => !r.pass);
    if (!failing.length) continue;
    const required = failing[0]!.required;
    const detail = failing
      .map((r) => `${r.mode} ${formatRatio(r.ratio)} (${r.fg.ref} on ${r.bg.ref})`)
      .join(", ");
    const suggestion =
      suggestRoleValue(fgRole, theme.roles[bgRole]!, theme, required) ??
      suggestRoleValue(bgRole, theme.roles[fgRole]!, theme, required);
    out.push({
      rule: "contrast",
      severity: "error",
      file: options.file,
      message: `${fgRole} on ${bgRole} — contrast ${detail}, needs ${required}:1`,
      suggestion,
    });
  }
  return out;
}

/**
 * Usage-level check for one fg/bg pair found in markup. Reports the worst
 * failing mode and suggests a role that passes in all of them.
 */
export function checkPair(
  fgRole: string,
  bgRole: string,
  theme: Theme,
  options: ContrastOptions & { file?: string; line?: number } = {},
): Diagnostic | undefined {
  const results = checkContrast(fgRole, bgRole, theme, options);
  const failing = results.filter((r) => !r.pass);
  if (!failing.length) return undefined;
  const worst = failing.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  const modes = failing.length === MODES.length ? "" : ` (${worst.mode})`;
  const role = suggestFgRole(bgRole, theme, options, [fgRole]);
  return {
    rule: "contrast",
    severity: "error",
    file: options.file,
    line: options.line,
    message: `fg:${fgRole} on bg:${bgRole}${modes} — contrast ${formatRatio(worst.ratio)}, needs ${worst.required}:1`,
    // The word you write in s= for a text colour: the role itself.
    suggestion: role,
  };
}
