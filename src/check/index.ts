import { ColorRefError } from "../color/index.js";
import type { KerfConfig } from "../config/index.js";
import type { Diagnostic } from "../diagnostics.js";
import { resolveTheme, type Theme } from "../theme/index.js";
import { checkThemeContrast } from "./contrast.js";

export * from "./contrast.js";
export * from "./tap-target.js";

export interface ConfigCheck {
  theme?: Theme;
  diagnostics: Diagnostic[];
}

/**
 * Everything that can be checked from the config alone: colour references
 * resolve, and the pairs the roles imply pass contrast. Used by `kerf check`.
 */
export function checkConfig(config: KerfConfig, file = "kerf.config.js"): ConfigCheck {
  let theme: Theme;
  try {
    theme = resolveTheme(config);
  } catch (e) {
    if (!(e instanceof ColorRefError)) throw e;
    const message = e.suggestion ? e.message.replace(` → try ${e.suggestion}`, "") : e.message;
    return {
      diagnostics: [{ rule: "color-ref", severity: "error", file, message, suggestion: e.suggestion }],
    };
  }
  const level = config.rules?.contrast ?? "AA";
  return { theme, diagnostics: checkThemeContrast(theme, { level, file }) };
}
