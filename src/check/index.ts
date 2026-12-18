import { ColorRefError } from "../color/index.js";
import { applyTheme, type KerfConfig, type KerfUserConfig } from "../config/index.js";
import type { Diagnostic } from "../diagnostics.js";
import { resolveTheme, type Theme } from "../theme/index.js";
import { checkThemeContrast } from "./contrast.js";
import { checkRequires, checkTheme } from "./theme.js";

export * from "./contrast.js";
export * from "./tap-target.js";
export * from "./theme.js";

export interface ConfigCheck {
  theme?: Theme;
  diagnostics: Diagnostic[];
}

/**
 * Everything that can be checked from the config alone: colour references
 * resolve, and the pairs the roles imply pass contrast. Used by `kerf check`.
 */
export function checkConfig(userConfig: KerfUserConfig, file = "kerf.config.js"): ConfigCheck {
  const config: KerfConfig = applyTheme(userConfig);
  const themeDiagnostics = config.theme ? checkTheme(config.theme, file) : [];
  if (config.requires !== undefined) {
    const d = checkRequires(config.requires, file, file, undefined, "config");
    if (d) themeDiagnostics.unshift(d);
  }
  let theme: Theme;
  try {
    theme = resolveTheme(config);
  } catch (e) {
    if (!(e instanceof ColorRefError)) throw e;
    const message = e.suggestion ? e.message.replace(` → try ${e.suggestion}`, "") : e.message;
    return {
      diagnostics: [...themeDiagnostics, { rule: "color-ref", severity: "error", file, message, suggestion: e.suggestion }],
    };
  }
  const level = config.rules?.contrast ?? "AA";
  return { theme, diagnostics: [...themeDiagnostics, ...checkThemeContrast(theme, { level, file })] };
}
