import type { Diagnostic } from "../diagnostics.js";

export const DEFAULT_TAP_TARGET = 44;
export const DEFAULT_SPACE = [0, 4, 8, 12, 16, 24, 32, 48, 64];

/** The parts of an interactive element that decide its height, in px. */
export interface BoxMetrics {
  fontSize: number;
  /** Unitless line height, e.g. 1.5. */
  lineHeight: number;
  /** Padding on top and on bottom (each). */
  padY: number;
  /** Border width on top and on bottom (each). */
  border?: number;
  /** An explicit min-height, if the component sets one. */
  minHeight?: number;
}

export function boxHeight({ fontSize, lineHeight, padY, border = 0, minHeight = 0 }: BoxMetrics): number {
  return Math.max(minHeight, fontSize * lineHeight + 2 * padY + 2 * border);
}

export interface TapTargetOptions {
  /** Minimum height in px (default 44). */
  min?: number;
  /** Allowed padding values (default Kerf's space scale). */
  space?: number[];
  /** Name used in the message, e.g. "button primary". */
  name?: string;
  file?: string;
  line?: number;
}

/**
 * Fail when an interactive element is shorter than the tap-target minimum.
 * Suggests the smallest padding on the space scale that fixes it.
 */
export function checkTapTarget(box: BoxMetrics, options: TapTargetOptions = {}): Diagnostic | undefined {
  const { min = DEFAULT_TAP_TARGET, space = DEFAULT_SPACE, name, file, line } = options;
  const height = boxHeight(box);
  // Sub-pixel rounding from line-height must not fail a 44.0000001 vs 44.
  if (height >= min - 1e-6) return undefined;

  const padY = [...space].sort((a, b) => a - b).find((p) => boxHeight({ ...box, padY: p }) >= min - 1e-6);
  const shown = Number(height.toFixed(1));
  return {
    rule: "tap-target",
    severity: "error",
    file,
    line,
    message: `${name ? `${name} — ` : ""}tap target ${shown}px tall, needs ${min}px`,
    suggestion: padY !== undefined ? `pad-y ${padY}` : `more pad-y: add a larger value to the space scale`,
  };
}
